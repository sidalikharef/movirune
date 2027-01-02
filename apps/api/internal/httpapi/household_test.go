package httpapi

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

func TestHouseholdValidation(t *testing.T) {
	if _, ok := householdText("  Family Night  ", 80); !ok {
		t.Fatal("valid name rejected")
	}
	for _, invalid := range []string{"", "   ", "bad\nname", "bad\x00name", strings.Repeat("a", 81)} {
		if _, ok := householdText(invalid, 80); ok {
			t.Fatalf("invalid household text accepted: %q", invalid)
		}
	}
	if value, ok := optionalHouseholdText("", 80); !ok || value != "" {
		t.Fatal("optional empty text rejected")
	}
	if householdUUID("not-a-uuid") || !householdUUID("12345678-1234-4234-8234-123456789abc") {
		t.Fatal("uuid validation")
	}
	for kind, valid := range householdKinds {
		if !valid {
			t.Fatalf("kind %s not enabled", kind)
		}
	}
}

type householdTestClient struct {
	t     *testing.T
	do    func(method, path, access, body string) (int, string, map[string]any, []any)
	post  func(path, access, body string, status int) map[string]any
	get   func(path, access string, status int) map[string]any
	list  func(path, access string, status int) []any
	del   func(path, access string, status int) map[string]any
	put   func(path, access, body string, status int) map[string]any
	email string
}

func TestHouseholdIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set TEST_DATABASE_URL to a disposable database")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err = db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	h := newHandler(pool, nil, nil)
	do := func(method, path, access, body string) (int, string, map[string]any, []any) {
		t.Helper()
		var reader *strings.Reader
		if body == "" {
			reader = strings.NewReader("")
		} else {
			reader = strings.NewReader(body)
		}
		req := httptest.NewRequest(method, path, reader)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if access != "" {
			req.Header.Set("Authorization", "Bearer "+access)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		raw := w.Body.String()
		trimmed := strings.TrimSpace(raw)
		var obj map[string]any
		var list []any
		if strings.HasPrefix(trimmed, "[") {
			_ = json.Unmarshal(w.Body.Bytes(), &list)
		} else if strings.HasPrefix(trimmed, "{") {
			_ = json.Unmarshal(w.Body.Bytes(), &obj)
		}
		return w.Code, raw, obj, list
	}
	expect := func(method, path, access, body string, status int) map[string]any {
		t.Helper()
		code, raw, obj, _ := do(method, path, access, body)
		if code != status {
			t.Fatalf("%s %s = %d want %d body=%s", method, path, code, status, raw)
		}
		return obj
	}
	expectList := func(method, path, access, body string, status int) []any {
		t.Helper()
		code, raw, _, list := do(method, path, access, body)
		if code != status {
			t.Fatalf("%s %s = %d want %d body=%s", method, path, code, status, raw)
		}
		return list
	}
	register := func(name string) (string, string, string) {
		t.Helper()
		email := strings.ToLower("house-" + token()[:10] + "@example.org")
		res := expect("POST", "/v1/register", "", `{"email":"`+email+`","password":"secret-long-local-password","device":"`+name+`","name":"`+name+`","acceptTerms":true}`, 200)
		access := res["access"].(string)
		me := expect("GET", "/v1/me", access, "", 200)
		return access, me["session"].(string), email
	}
	ownerAccess, _, ownerEmail := register("Owner")
	aliceAccess, _, aliceEmail := register("Alice")
	bobAccess, _, bobEmail := register("Bob")
	outAccess, _, outEmail := register("Outsider")

	// Create household, name validation and ownership.
	expect("POST", "/v1/households", ownerAccess, `{"name":"   "}`, 400)
	expect("POST", "/v1/households", ownerAccess, `{"name":"Family","extra":1}`, 400)
	created := expect("POST", "/v1/households", ownerAccess, `{"name":"Family Night","displayName":"Sam"}`, 200)
	householdID := created["id"].(string)
	if created["role"] != "owner" {
		t.Fatalf("creator not owner: %v", created)
	}
	if list := expect("GET", "/v1/households", ownerAccess, "", 200)["households"].([]any); len(list) != 1 || list[0].(map[string]any)["name"] != "Family Night" {
		t.Fatalf("household list: %v", list)
	}
	if list := expect("GET", "/v1/households", aliceAccess, "", 200)["households"].([]any); len(list) != 0 {
		t.Fatal("non-member saw household")
	}
	expect("GET", "/v1/households/"+householdID, aliceAccess, "", 404)
	expect("PUT", "/v1/households/"+householdID, aliceAccess, `{"name":"Hijack"}`, 404)
	expect("DELETE", "/v1/households/"+householdID, ownerAccess, "", 200) // delete/recreate tests lifecycle later? No: keep household for rest.
	// Recreate household for continued integration coverage.
	householdID = expect("POST", "/v1/households", ownerAccess, `{"name":"Family Night","displayName":"Sam"}`, 200)["id"].(string)
	householdPath := "/v1/households/" + householdID

	// Direct invitation, acceptance and invitation privacy.
	inv := expect("POST", householdPath+"/invites", ownerAccess, `{"email":"`+aliceEmail+`","role":"member"}`, 200)
	invID := inv["id"].(string)
	if code := inv["code"].(string); len(code) < 10 {
		t.Fatal("invite code missing")
	}
	if list := expect("GET", "/v1/invitations", aliceAccess, "", 200)["invitations"].([]any); len(list) != 1 || list[0].(map[string]any)["householdName"] != "Family Night" {
		t.Fatalf("invitation inbox: %v", list)
	}
	if list := expect("GET", "/v1/invitations", bobAccess, "", 200)["invitations"].([]any); len(list) != 0 {
		t.Fatal("unrelated account saw invitation")
	}
	expect("POST", "/v1/invitations/"+invID+"/accept", bobAccess, `{}`, 404)
	expect("POST", "/v1/invitations/"+invID+"/accept", aliceAccess, `{"displayName":"Alice"}`, 200)
	expect("POST", "/v1/invitations/"+invID+"/accept", aliceAccess, `{}`, 409)
	expectList("GET", "/v1/invitations", aliceAccess, "", 200)
	if list := expect("GET", "/v1/invitations", aliceAccess, "", 200)["invitations"].([]any); len(list) != 0 {
		t.Fatal("accepted invitation still pending")
	}
	detail := expect("GET", householdPath, ownerAccess, "", 200)
	rawDetail, _ := json.Marshal(detail)
	for _, secret := range []string{ownerEmail, aliceEmail, bobEmail, outEmail} {
		if strings.Contains(string(rawDetail), secret) {
			t.Fatalf("member email leaked: %s", secret)
		}
	}
	if len(detail["members"].([]any)) != 2 {
		t.Fatalf("members: %v", detail["members"])
	}
	// Join by code, replay and expiry.
	codeInvite := expect("POST", householdPath+"/invites", ownerAccess, `{"role":"member","expiresInHours":24}`, 200)
	joinCode := codeInvite["code"].(string)
	expect("POST", "/v1/households/join", bobAccess, `{"code":"`+joinCode+`","displayName":"Bob"}`, 200)
	expect("POST", "/v1/households/join", bobAccess, `{"code":"`+joinCode+`"}`, 409)
	expect("POST", "/v1/households/join", outAccess, `{"code":"bad"}`, 400)
	expect("POST", "/v1/households/join", outAccess, `{"code":"not-a-real-code-value"}`, 404)
	if len(expect("GET", householdPath, bobAccess, "", 200)["members"].([]any)) != 3 {
		t.Fatal("joined member missing")
	}
	// Revoke and expire invites.
	revoke := expect("POST", householdPath+"/invites", ownerAccess, `{"role":"member"}`, 200)
	expect("DELETE", householdPath+"/invites/"+revoke["id"].(string), ownerAccess, "", 200)
	expect("DELETE", householdPath+"/invites/"+revoke["id"].(string), ownerAccess, "", 404)
	expect("POST", "/v1/households/join", outAccess, `{"code":"`+revoke["code"].(string)+`"}`, 409)
	expired := expect("POST", householdPath+"/invites", ownerAccess, `{"role":"member"}`, 200)
	if _, err := pool.Exec(ctx, `UPDATE household_invites SET expires_at=now()-interval '1 second' WHERE id=$1`, expired["id"]); err != nil {
		t.Fatal(err)
	}
	expect("POST", "/v1/households/join", outAccess, `{"code":"`+expired["code"].(string)+`"}`, 410)
	// Declining a direct invitation.
	declineInvite := expect("POST", householdPath+"/invites", ownerAccess, `{"email":"`+outEmail+`","role":"member"}`, 200)
	declineID := declineInvite["id"].(string)
	expect("POST", "/v1/invitations/"+declineID+"/decline", outAccess, `{}`, 200)
	expect("POST", "/v1/invitations/"+declineID+"/decline", outAccess, `{}`, 409)
	expect("POST", "/v1/invitations/"+declineID+"/accept", outAccess, `{}`, 409)
	// Owner/admin role controls.
	expect("POST", householdPath+"/invites", aliceAccess, `{"role":"member"}`, 403)
	expect("PUT", householdPath, aliceAccess, `{"name":"No"}`, 403)
	expect("PUT", householdPath+"/members/"+createdAccountID(t, pool, aliceEmail), ownerAccess, `{"role":"owner"}`, 400)
	expect("PUT", householdPath+"/members/"+createdAccountID(t, pool, aliceEmail), ownerAccess, `{"role":"admin"}`, 200)
	expect("PUT", householdPath, aliceAccess, `{"name":"Family Cinema"}`, 200)
	expect("POST", householdPath+"/invites", aliceAccess, `{"role":"admin","expiresInHours":1}`, 200)
	ownerAccountID := createdAccountID(t, pool, ownerEmail)
	expect("DELETE", householdPath+"/members/"+ownerAccountID, aliceAccess, "", 409)
	expect("PUT", householdPath+"/members/"+createdAccountID(t, pool, bobEmail), aliceAccess, `{"role":"admin"}`, 403)
	expect("PUT", householdPath+"/members/"+createdAccountID(t, pool, aliceEmail), ownerAccess, `{"role":"member"}`, 200)
	expect("DELETE", householdPath, aliceAccess, "", 403)
	expect("PUT", householdPath+"/members/"+ownerAccountID, ownerAccess, `{"role":"member"}`, 409)

	// Shared collections, permissions, contributor notes, reorder and copy.
	expect("POST", householdPath+"/collections", ownerAccess, `{"name":"","kind":"movie_night"}`, 400)
	expect("POST", householdPath+"/collections", ownerAccess, `{"name":"Bad","kind":"unknown"}`, 400)
	movieNight := expect("POST", householdPath+"/collections", ownerAccess, `{"name":"Movie Night","kind":"movie_night","description":"Friday picks"}`, 200)
	collectionID := movieNight["id"].(string)
	collectionPath := householdPath + "/collections/" + collectionID
	bobColl := expect("POST", householdPath+"/collections", bobAccess, `{"name":"Bob's list","kind":"custom"}`, 200)
	bobCollPath := householdPath + "/collections/" + bobColl["id"].(string)
	expect("PUT", bobCollPath, aliceAccess, `{"name":"Hijack"}`, 403)
	expect("DELETE", bobCollPath, aliceAccess, "", 403)
	expect("PUT", bobCollPath, bobAccess, `{"name":"Bob's List","kind":"weekend_watchlist","description":"Weekend"}`, 200)
	expect("POST", collectionPath+"/items", ownerAccess, `{"item":"bad item"}`, 400)
	expect("POST", collectionPath+"/items", ownerAccess, `{"item":"tmdb:movie:10","note":"bad\x00note"}`, 400)
	item1 := expect("POST", collectionPath+"/items", ownerAccess, `{"item":"tmdb:movie:10","note":"Start here"}`, 200)
	expect("POST", collectionPath+"/items", ownerAccess, `{"item":"tmdb:movie:10"}`, 409)
	expect("POST", collectionPath+"/items", aliceAccess, `{"item":"tmdb:movie:20"}`, 200)
	expect("POST", collectionPath+"/items", bobAccess, `{"item":"tmdb:movie:30"}`, 200)
	if item1["revision"].(float64) < 1 {
		t.Fatal("collection revision did not advance")
	}
	collDetail := expect("GET", collectionPath, bobAccess, "", 200)
	if len(collDetail["items"].([]any)) != 3 {
		t.Fatalf("collection items: %v", collDetail)
	}
	firstItem := collDetail["items"].([]any)[0].(map[string]any)
	if firstItem["addedBy"].(map[string]any)["displayName"] != "Sam" {
		t.Fatalf("contributor info missing: %v", firstItem)
	}
	// Any member can add notes; contributor changes.
	expect("PUT", collectionPath+"/items/tmdb:movie:20", aliceAccess, `{"note":"Alice note"}`, 200)
	noteDetail := expect("GET", collectionPath, bobAccess, "", 200)
	for _, raw := range noteDetail["items"].([]any) {
		item := raw.(map[string]any)
		if item["item"] == "tmdb:movie:20" && (item["note"] != "Alice note" || item["noteBy"].(map[string]any)["displayName"] != "Alice") {
			t.Fatalf("note contributor missing: %v", item)
		}
	}
	// Reorder with optimistic revision validation.
	_ = expect("PUT", collectionPath+"/order", bobAccess, `{"items":["tmdb:movie:30","tmdb:movie:10","tmdb:movie:20"]}`, 200)
	expect("PUT", collectionPath+"/order", bobAccess, `{"items":["tmdb:movie:30","tmdb:movie:10"]}`, 409)
	expect("PUT", collectionPath+"/order", bobAccess, `{"items":["tmdb:movie:30","tmdb:movie:10","tmdb:movie:99"]}`, 409)
	expect("PUT", collectionPath+"/order", bobAccess, `{"items":["tmdb:movie:30","tmdb:movie:30","tmdb:movie:20"]}`, 400)
	expect("DELETE", collectionPath+"/items/tmdb:movie:10", aliceAccess, "", 200)
	expect("DELETE", collectionPath+"/items/tmdb:movie:10", aliceAccess, "", 404)
	afterDelete := expect("GET", collectionPath, bobAccess, "", 200)
	positions := []float64{}
	for _, raw := range afterDelete["items"].([]any) {
		positions = append(positions, raw.(map[string]any)["position"].(float64))
	}
	if len(positions) != 2 || positions[0] != 0 || positions[1] != 1 {
		t.Fatalf("positions not compact: %v", positions)
	}
	// Copy into personal library respects profile PIN and Kids restrictions.
	profiles := expectList("GET", "/v1/profiles", ownerAccess, "", 200)
	var adultProfile, kidsProfile string
	for _, raw := range profiles {
		p := raw.(map[string]any)
		if p["system_kind"] == "kids" {
			kidsProfile = p["id"].(string)
		} else if p["name"] == "Owner" {
			adultProfile = p["id"].(string)
		}
	}
	locked := expect("POST", "/v1/profiles", ownerAccess, `{"name":"Locked","avatar":"cat","maxAge":21,"pin":"7458"}`, 200)["id"].(string)
	expect("POST", collectionPath+"/copy", ownerAccess, `{"profile":"`+kidsProfile+`"}`, 403)
	expect("POST", collectionPath+"/copy", ownerAccess, `{"profile":"`+locked+`"}`, 403)
	expect("POST", "/v1/profiles/"+locked+"/unlock", ownerAccess, `{"pin":"7458"}`, 200)
	copied := expect("POST", collectionPath+"/copy", ownerAccess, `{"profile":"`+locked+`"}`, 200)
	if copied["itemCount"].(float64) != 2 || copied["item"] != "household:"+collectionID {
		t.Fatalf("copy response: %v", copied)
	}
	expect("POST", collectionPath+"/copy", aliceAccess, `{"profile":"`+locked+`"}`, 404)
	syncList := expect("GET", "/v1/profiles/"+locked+"/sync?after=0", ownerAccess, "", 200)
	foundCopied := false
	for _, raw := range syncList["entries"].([]any) {
		entry := raw.(map[string]any)
		if entry["kind"] == "collection" && entry["item"] == "household:"+collectionID {
			foundCopied = true
			value := entry["value"].(map[string]any)
			if value["name"] != "Movie Night" || len(value["items"].([]any)) != 2 {
				t.Fatalf("copied payload: %v", value)
			}
		}
	}
	if !foundCopied {
		t.Fatal("copied collection missing from personal library sync")
	}
	// Movie-night suggestions read only shared collections, never private history.
	privateItem := "tmdb:movie:999"
	expect("POST", "/v1/profiles/"+adultProfile+"/sync", ownerAccess, `{"changes":[{"key":"private-watch","kind":"watchlist","item":"`+privateItem+`","base":0}]}`, 200)
	night := expect("POST", householdPath+"/movie-night", bobAccess, `{"limit":8}`, 200)
	nightRaw, _ := json.Marshal(night)
	if strings.Contains(string(nightRaw), privateItem) {
		t.Fatal("private watchlist leaked into household suggestion")
	}
	if night["source"] != "shared_collections" || len(night["suggestions"].([]any)) == 0 {
		t.Fatalf("movie night suggestions: %v", night)
	}
	for _, raw := range night["suggestions"].([]any) {
		entry := raw.(map[string]any)
		if entry["collectionName"] == nil || entry["reason"] == nil {
			t.Fatalf("missing suggestion context: %v", entry)
		}
	}
	expect("POST", householdPath+"/movie-night", bobAccess, `{"limit":9}`, 400)
	expect("POST", householdPath+"/movie-night", bobAccess, `{"collectionIds":["bad"]}`, 400)
	expect("POST", householdPath+"/movie-night", outAccess, `{}`, 404)

	// Leave rules and owner deletion.
	expect("POST", householdPath+"/leave", ownerAccess, "", 409)
	expect("POST", householdPath+"/leave", bobAccess, "", 200)
	expect("GET", householdPath, bobAccess, "", 404)
	expect("DELETE", householdPath, ownerAccess, "", 200)
	if list := expect("GET", "/v1/households", ownerAccess, "", 200)["households"].([]any); len(list) != 0 {
		t.Fatal("deleted household still listed")
	}
	expect("DELETE", householdPath, ownerAccess, "", 404)
	_ = ownerEmail
	_ = aliceEmail
	_ = bobEmail
	_ = outEmail
	_ = ctx
	_ = pool
	_ = sync.Mutex{}
}

func createdAccountID(t *testing.T, pool *pgxpool.Pool, email string) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(context.Background(), "SELECT id::text FROM accounts WHERE email=$1", email).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestHouseholdConcurrentJoin(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set TEST_DATABASE_URL to a disposable database")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err = db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	h := newHandler(pool, nil, nil)
	do := func(method, path, access, body string) (int, map[string]any) {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if access != "" {
			req.Header.Set("Authorization", "Bearer "+access)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		out := map[string]any{}
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out
	}
	register := func() string {
		email := strings.ToLower("race-" + token()[:10] + "@example.org")
		code, res := do("POST", "/v1/register", "", `{"email":"`+email+`","password":"secret-long-local-password","device":"test","name":"Racer","acceptTerms":true}`)
		if code != 200 {
			t.Fatalf("register failed: %d %v", code, res)
		}
		return res["access"].(string)
	}
	owner := register()
	one := register()
	two := register()
	code, created := do("POST", "/v1/households", owner, `{"name":"Race"}`)
	if code != 200 {
		t.Fatalf("create failed: %d %v", code, created)
	}
	householdID := created["id"].(string)
	code, invite := do("POST", "/v1/households/"+householdID+"/invites", owner, `{"role":"member"}`)
	if code != 200 {
		t.Fatalf("invite failed: %d %v", code, invite)
	}
	joinBody := `{"code":"` + invite["code"].(string) + `"}`
	var wg sync.WaitGroup
	results := make(chan int, 2)
	for _, access := range []string{one, two} {
		wg.Add(1)
		go func(access string) {
			defer wg.Done()
			status, _ := do("POST", "/v1/households/join", access, joinBody)
			results <- status
		}(access)
	}
	wg.Wait()
	close(results)
	successes := 0
	conflicts := 0
	for status := range results {
		switch status {
		case 200:
			successes++
		case 409:
			conflicts++
		default:
			t.Fatalf("unexpected concurrent join status %d", status)
		}
	}
	if successes != 1 || conflicts != 1 {
		t.Fatalf("single-use invite race: successes=%d conflicts=%d", successes, conflicts)
	}
}
