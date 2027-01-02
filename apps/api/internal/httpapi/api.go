// Package httpapi owns the JSON transport and session boundaries.
package httpapi

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

type api struct {
	pool        *pgxpool.Pool
	tmdb        *catalogue
	community   *community
	mu          sync.Mutex
	window      int64
	hits        map[string]int
	slots       chan struct{}
	proxyHeader string
	homeCache   *homeCache
	recWeights  recommendationWeights
	mailer      passwordRecoveryMailer
}
type failure struct {
	status int
	code   string
}

func (e failure) Error() string { return e.code }

var bad = failure{400, "invalid_input"}
var denied = failure{401, "unauthorized"}
var missing = failure{404, "not_found"}
var busy = failure{429, "rate_limited"}
var conflict = failure{409, "conflict"}

func token() string        { return base64.RawURLEncoding.EncodeToString(random(32)) }
func random(n int) []byte  { b := make([]byte, n); rand.Read(b); return b }
func hash(s string) []byte { d := sha256.Sum256([]byte(s)); return d[:] }
func decode(r *http.Request, v any) error {
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		return bad
	}
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if d.Decode(v) != nil || d.Decode(new(any)) != io.EOF {
		return bad
	}
	return nil
}
func (a *api) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if a.proxyHeader != "" {
		if source, err := netip.ParseAddr(host); err == nil && source.IsLoopback() {
			if value := strings.TrimSpace(r.Header.Get(a.proxyHeader)); value != "" && !strings.Contains(value, ",") {
				if client, err := netip.ParseAddr(value); err == nil && client.IsValid() && !client.IsUnspecified() && !client.IsMulticast() && !client.IsLinkLocalUnicast() {
					return client.String()
				}
			}
		}
	}
	if ip, err := netip.ParseAddr(host); err == nil {
		return ip.String()
	}
	return host
}
func (a *api) allow(key string, limit int) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if m := time.Now().Unix() / 60; m != a.window {
		a.window = m
		a.hits = make(map[string]int)
	}
	if a.hits[key] == 0 && len(a.hits) >= 4096 {
		return false
	}
	a.hits[key]++
	return a.hits[key] <= limit
}

type endpoint func(*http.Request, db.AuthenticateRow) (any, error)

func New(pool *pgxpool.Pool, origins []string) http.Handler {
	return newHandler(pool, origins, newCommunity(strings.Fields(os.Getenv("COMMUNITY_MANIFESTS"))))
}
func newHandler(pool *pgxpool.Pool, origins []string, client *community) http.Handler {
	return newHandlerWithMailer(pool, origins, client, newRecoveryMailerFromEnv())
}

func newHandlerWithMailer(pool *pgxpool.Pool, origins []string, client *community, mailer passwordRecoveryMailer) http.Handler {
	proxyHeader := strings.TrimSpace(os.Getenv("TRUSTED_PROXY_IP_HEADER"))
	if proxyHeader != "" {
		proxyHeader = http.CanonicalHeaderKey(proxyHeader)
	}
	weights := defaultRecommendationWeights
	if parsed, ok := parseRecommendationWeights(os.Getenv("RECOMMENDATION_WEIGHTS")); ok {
		weights = parsed
	}
	a := &api{community: client, tmdb: &catalogue{token: os.Getenv("TMDB_READ_TOKEN"), client: provider}, pool: pool, slots: make(chan struct{}, 2), proxyHeader: proxyHeader, homeCache: newHomeCache(), recWeights: weights, mailer: mailer}
	mux := http.NewServeMux()
	send := func(w http.ResponseWriter, status int, value any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(value)
	}
	fail := func(w http.ResponseWriter, err error) {
		var e failure
		if !errors.As(err, &e) {
			e = failure{500, "internal_error"}
		}
		send(w, e.status, map[string]string{"error": e.code, "requestId": w.Header().Get("X-Request-ID")})
	}
	route := func(pattern string, private bool, fn endpoint) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			var user db.AuthenticateRow
			if private {
				auth := r.Header.Get("Authorization")
				if !strings.HasPrefix(auth, "Bearer ") || len(auth) != 50 {
					fail(w, denied)
					return
				}
				var err error
				user, err = db.New(pool).Authenticate(r.Context(), hash(auth[7:]))
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						err = denied
					}
					fail(w, err)
					return
				}
			}
			value, err := fn(r, user)
			if err != nil {
				fail(w, err)
				return
			}
			if value == nil {
				value = map[string]bool{"ok": true}
			}
			send(w, 200, value)
		})
	}
	route("GET /healthz", false, func(*http.Request, db.AuthenticateRow) (any, error) { return nil, nil })
	route("GET /readyz", false, func(r *http.Request, _ db.AuthenticateRow) (any, error) {
		ctx, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()
		if pool.Ping(ctx) != nil {
			return nil, failure{503, "unavailable"}
		}
		return nil, nil
	})
	route("POST /v1/public/discovery", false, a.publicDiscovery)
	route("POST /v1/public/person-search", false, a.publicPersonSearch)
	route("GET /v1/public/person/{id}", false, a.publicPerson)
	route("GET /v1/public/franchise/{id}", false, a.publicFranchise)
	route("POST /v1/register", false, a.credentials)
	route("POST /v1/login", false, a.credentials)
	route("POST /v1/refresh", false, a.refresh)
	route("POST /v1/recovery/start", false, a.startPasswordRecovery)
	route("POST /v1/recovery/complete", false, a.completePasswordRecovery)
	route("POST /v1/device/start", false, a.startDevice)
	route("POST /v1/device/poll", false, a.pollDevice)
	route("POST /v1/device/cancel", false, a.cancelDevice)
	mux.HandleFunc("GET /device", a.phoneDevice)
	mux.HandleFunc("POST /device", a.phoneDevice)
	route("GET /v1/me", true, func(_ *http.Request, u db.AuthenticateRow) (any, error) { return u, nil })
	route("POST /v1/logout", true, a.revoke)
	route("PUT /v1/password", true, a.changePassword)
	route("DELETE /v1/account", true, a.deleteAccount)
	route("GET /v1/sessions", true, func(r *http.Request, u db.AuthenticateRow) (any, error) {
		return db.New(pool).Sessions(r.Context(), u.Account)
	})
	route("DELETE /v1/sessions/{id}", true, a.revoke)
	route("PUT /v1/sessions/{id}", true, a.renameSession)
	route("GET /v1/connect/devices", true, a.connectDevices)
	route("POST /v1/connect/handoffs", true, a.createHandoff)
	route("POST /v1/connect/handoffs/poll", true, a.pollHandoffs)
	route("GET /v1/connect/handoffs/{id}", true, a.handoffStatus)
	route("POST /v1/connect/handoffs/{id}/accept", true, a.acceptHandoff)
	route("POST /v1/connect/handoffs/{id}/reject", true, a.rejectHandoff)
	route("POST /v1/connect/handoffs/{id}/started", true, a.startHandoff)
	route("POST /v1/connect/handoffs/{id}/failed", true, a.failHandoff)
	route("POST /v1/connect/handoffs/{id}/cancel", true, a.cancelHandoff)
	route("PUT /v1/connect/settings", true, a.connectSettings)
	route("PUT /v1/connect/presence", true, a.connectPresence)
	route("POST /v1/connect/poll", true, a.connectPoll)
	route("POST /v1/connect/commands/{id}/ack", true, a.connectAck)
	route("POST /v1/connect/devices/{id}/attach", true, a.connectAttach)
	route("DELETE /v1/connect/devices/{id}/attach", true, a.connectDetach)
	route("POST /v1/connect/devices/{id}/commands", true, a.connectCommand)
	route("GET /v1/connect/devices/{id}/commands/{command}", true, a.connectCommandStatus)
	route("GET /v1/households", true, a.listHouseholds)
	route("POST /v1/households", true, a.createHousehold)
	route("POST /v1/households/join", true, a.joinHousehold)
	route("GET /v1/households/{household}", true, a.householdDetail)
	route("PUT /v1/households/{household}", true, a.updateHousehold)
	route("DELETE /v1/households/{household}", true, a.deleteHousehold)
	route("POST /v1/households/{household}/leave", true, a.leaveHousehold)
	route("PUT /v1/households/{household}/members/{member}", true, a.updateHouseholdMember)
	route("DELETE /v1/households/{household}/members/{member}", true, a.removeHouseholdMember)
	route("POST /v1/households/{household}/invites", true, a.createHouseholdInvite)
	route("DELETE /v1/households/{household}/invites/{invite}", true, a.revokeHouseholdInvite)
	route("GET /v1/invitations", true, a.listHouseholdInvitations)
	route("POST /v1/invitations/{invite}/accept", true, a.acceptHouseholdInvitation)
	route("POST /v1/invitations/{invite}/decline", true, a.declineHouseholdInvitation)
	route("GET /v1/households/{household}/collections", true, a.listHouseholdCollections)
	route("POST /v1/households/{household}/collections", true, a.createHouseholdCollection)
	route("GET /v1/households/{household}/collections/{collection}", true, a.householdCollectionDetail)
	route("PUT /v1/households/{household}/collections/{collection}", true, a.updateHouseholdCollection)
	route("DELETE /v1/households/{household}/collections/{collection}", true, a.deleteHouseholdCollection)
	route("POST /v1/households/{household}/collections/{collection}/items", true, a.addHouseholdCollectionItem)
	route("PUT /v1/households/{household}/collections/{collection}/items/{item}", true, a.updateHouseholdCollectionItem)
	route("DELETE /v1/households/{household}/collections/{collection}/items/{item}", true, a.removeHouseholdCollectionItem)
	route("PUT /v1/households/{household}/collections/{collection}/order", true, a.reorderHouseholdCollection)
	route("POST /v1/households/{household}/collections/{collection}/copy", true, a.copyHouseholdCollection)
	route("POST /v1/households/{household}/movie-night", true, a.householdMovieNight)
	route("GET /v1/profiles", true, func(r *http.Request, u db.AuthenticateRow) (any, error) {
		return db.New(pool).Profiles(r.Context(), u.Account)
	})
	route("POST /v1/profiles", true, a.profile)
	route("PUT /v1/profiles/{profile}", true, a.profile)
	route("DELETE /v1/profiles/{profile}", true, a.profile)
	route("POST /v1/profiles/{profile}/unlock", true, a.unlock)
	route("POST /v1/profiles/{profile}/parental", true, a.parental)
	for _, method := range []string{"GET", "PUT", "DELETE"} {
		route(method+" /v1/profiles/{profile}/addons/tvmaze", true, a.tvmaze)
	}
	route("POST /v1/profiles/{profile}/addons/tvmaze/search", true, a.tvmaze)
	route("GET /v1/profiles/{profile}/providers", true, a.providers)
	route("POST /v1/profiles/{profile}/providers", true, a.providers)
	route("POST /v1/profiles/{profile}/discovery", true, a.discovery)
	route("GET /v1/profiles/{profile}/person/{id}", true, a.person)
	route("GET /v1/profiles/{profile}/franchise/{id}", true, a.franchise)
	route("POST /v1/profiles/{profile}/nights", true, a.nights)
	route("GET /v1/profiles/{profile}/calendar", true, a.calendar)
	route("POST /v1/profiles/{profile}/activity", true, a.recordActivity)
	route("GET /v1/profiles/{profile}/activity/summary", true, a.activitySummary)
	route("GET /v1/profiles/{profile}/activity/preferences", true, a.activityPreferences)
	route("PUT /v1/profiles/{profile}/activity/preferences", true, a.activityPreferences)
	route("DELETE /v1/profiles/{profile}/activity", true, a.clearActivity)
	route("GET /v1/profiles/{profile}/notifications", true, a.notifications)
	route("GET /v1/profiles/{profile}/notifications/preferences", true, a.notificationPreferences)
	route("PUT /v1/profiles/{profile}/notifications/preferences", true, a.notificationPreferences)
	route("POST /v1/profiles/{profile}/notifications/read-all", true, a.notificationReadAll)
	route("POST /v1/profiles/{profile}/notifications/{id}", true, a.notificationAction)
	route("GET /v1/profiles/{profile}/home", true, a.home)
	route("GET /v1/profiles/{profile}/recommendations", true, a.recommendations)
	route("GET /v1/profiles/{profile}/recommendations/feedback", true, a.recommendationFeedback)
	route("POST /v1/profiles/{profile}/recommendations/feedback", true, a.recommendationFeedback)
	route("GET /v1/profiles/{profile}/discover/collections", true, a.discoverCollections)
	route("GET /v1/profiles/{profile}/upcoming", true, a.upcoming)
	route("POST /v1/profiles/{profile}/people", true, a.profilePeople)
	route("POST /v1/profiles/{profile}/community", true, a.communityAction)
	route("GET /v1/profiles/{profile}/{collection}", true, a.list)
	route("POST /v1/profiles/{profile}/sync", true, a.sync)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		id := token()[:16]
		h.Set("X-Request-ID", id)
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		h.Set("Referrer-Policy", "no-referrer")
		start := time.Now()
		defer func() {
			if recover() != nil {
				fail(w, errors.New("panic"))
			}
			slog.Info("request", "id", id, "route", r.Pattern, "ms", time.Since(start).Milliseconds())
		}()
		if origin := r.Header.Get("Origin"); origin != "" {
			h.Add("Vary", "Origin")
			if origin == "null" || origin == "*" || (!slices.Contains(origins, origin) && !(r.URL.Path == "/device" && origin == deviceOrigin)) {
				fail(w, failure{403, "origin_denied"})
				return
			}
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
			h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE")
			if r.Method == "OPTIONS" {
				w.WriteHeader(204)
				return
			}
		}
		client := a.clientIP(r)
		if strings.HasPrefix(r.URL.Path, "/v1/") && !a.allow(client, 600) {
			fail(w, busy)
			return
		}
		if _, pattern := mux.Handler(r); pattern == "" || !strings.Contains(pattern, " ") {
			fail(w, missing)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		r = r.WithContext(ctx)
		bodyLimit := int64(65536)
		if r.Method == "POST" && strings.HasSuffix(r.URL.Path, "/community") {
			bodyLimit = 320 << 10
		}
		r.Body = http.MaxBytesReader(w, r.Body, bodyLimit)
		mux.ServeHTTP(w, r)
	})
}
