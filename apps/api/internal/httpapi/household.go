package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/mail"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
)

const (
	maxHouseholdsPerAccount = 10
	maxHouseholdMembers     = 12
	maxHouseholdInvites     = 20
	maxHouseholdCollections = 50
	maxHouseholdItems       = 200
)

var householdKinds = map[string]bool{
	"movie_night": true, "family_favorites": true, "weekend_watchlist": true, "anime_club": true, "custom": true,
}

func householdText(value string, max int) (string, bool) {
	value = strings.TrimSpace(value)
	if value == "" || !utf8.ValidString(value) || utf8.RuneCountInString(value) > max {
		return "", false
	}
	if strings.IndexFunc(value, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }) >= 0 {
		return "", false
	}
	return value, true
}

func optionalHouseholdText(value string, max int) (string, bool) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", true
	}
	return householdText(value, max)
}

func householdUUID(id string) bool { return notificationIDPattern.MatchString(id) }

type householdRole struct {
	Role        string
	DisplayName string
}

func householdMembership(ctx context.Context, tx pgx.Tx, householdID, account string, lock bool) (householdRole, error) {
	if !householdUUID(householdID) {
		return householdRole{}, missing
	}
	query := `SELECT role,display_name FROM household_members WHERE household_id::text=$1 AND account_id=$2`
	if lock {
		query += ` FOR UPDATE`
	}
	var member householdRole
	err := tx.QueryRow(ctx, query, householdID, account).Scan(&member.Role, &member.DisplayName)
	if errors.Is(err, pgx.ErrNoRows) {
		return householdRole{}, missing
	}
	return member, err
}

func requireHouseholdManager(member householdRole) error {
	if member.Role != "owner" && member.Role != "admin" {
		return failure{403, "role_required"}
	}
	return nil
}

func (a *api) listHouseholds(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	rows, err := a.pool.Query(ctx, `SELECT h.id::text,h.name,m.role,
 (SELECT count(*) FROM household_members x WHERE x.household_id=h.id)::int,
 (SELECT count(*) FROM household_collections c WHERE c.household_id=h.id)::int,
 h.created_at,h.updated_at
FROM household_members m JOIN households h ON h.id=m.household_id
WHERE m.account_id=$1 ORDER BY h.name,h.id LIMIT 50`, u.Account)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id, name, role string
		var members, collections int
		var created, updated time.Time
		if err = rows.Scan(&id, &name, &role, &members, &collections, &created, &updated); err != nil {
			return nil, err
		}
		items = append(items, map[string]any{
			"id": id, "name": name, "role": role, "memberCount": members,
			"collectionCount": collections, "createdAt": created, "updatedAt": updated,
		})
	}
	return map[string]any{"households": items}, rows.Err()
}

func (a *api) createHousehold(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct {
		Name        string `json:"name"`
		DisplayName string `json:"displayName,omitempty"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	name, ok := householdText(b.Name, 80)
	if !ok {
		return nil, bad
	}
	display, ok := optionalHouseholdText(b.DisplayName, 80)
	if !ok {
		return nil, bad
	}
	if display == "" {
		display = "Owner"
	}
	if !a.allow("household-create:"+u.Account, 20) {
		return nil, busy
	}
	ctx := r.Context()
	var id string
	var created time.Time
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM household_members WHERE account_id=$1`, u.Account).Scan(&count); err != nil {
			return err
		}
		if count >= maxHouseholdsPerAccount {
			return failure{409, "household_limit"}
		}
		if err := tx.QueryRow(ctx, `INSERT INTO households(name,owner_id) VALUES($1,$2) RETURNING id::text,created_at`, name, u.Account).Scan(&id, &created); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO household_members(household_id,account_id,role,display_name) VALUES($1,$2,'owner',$3)`, id, u.Account, display)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"id": id, "name": name, "role": "owner", "displayName": display, "createdAt": created}, nil
}

func (a *api) householdDetail(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("household")
	ctx := r.Context()
	var name string
	var created, updated time.Time
	var role householdRole
	members := []map[string]any{}
	invites := []map[string]any{}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var err error
		role, err = householdMembership(ctx, tx, id, u.Account, false)
		if err != nil {
			return err
		}
		if err = tx.QueryRow(ctx, `SELECT name,created_at,updated_at FROM households WHERE id::text=$1`, id).Scan(&name, &created, &updated); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT account_id::text,display_name,role,joined_at FROM household_members WHERE household_id::text=$1 ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,display_name,account_id LIMIT 100`, id)
		if err != nil {
			return err
		}
		for rows.Next() {
			var accountID, display, memberRole string
			var joined time.Time
			if err = rows.Scan(&accountID, &display, &memberRole, &joined); err != nil {
				rows.Close()
				return err
			}
			members = append(members, map[string]any{"accountId": accountID, "displayName": display, "role": memberRole, "joinedAt": joined})
		}
		if err = rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		if role.Role == "owner" || role.Role == "admin" {
			inviteRows, err := tx.Query(ctx, `SELECT id::text,role,
 CASE WHEN accepted_at IS NOT NULL THEN 'accepted' WHEN declined_at IS NOT NULL THEN 'declined' WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN expires_at<=now() THEN 'expired' ELSE 'pending' END,
 invited_account_id IS NOT NULL,expires_at,created_at
FROM household_invites WHERE household_id::text=$1 ORDER BY created_at DESC LIMIT 50`, id)
			if err != nil {
				return err
			}
			for inviteRows.Next() {
				var inviteID, inviteRole, status string
				var direct bool
				var expires, inviteCreated time.Time
				if err = inviteRows.Scan(&inviteID, &inviteRole, &status, &direct, &expires, &inviteCreated); err != nil {
					inviteRows.Close()
					return err
				}
				invites = append(invites, map[string]any{
					"id": inviteID, "role": inviteRole, "status": status, "direct": direct,
					"expiresAt": expires, "createdAt": inviteCreated,
				})
			}
			if err = inviteRows.Err(); err != nil {
				inviteRows.Close()
				return err
			}
			inviteRows.Close()
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"id": id, "name": name, "role": role.Role, "displayName": role.DisplayName,
		"memberCount": len(members), "members": members, "invites": invites,
		"createdAt": created, "updatedAt": updated,
	}, nil
}

func (a *api) updateHousehold(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("household")
	var b struct {
		Name string `json:"name"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	name, ok := householdText(b.Name, 80)
	if !ok {
		return nil, bad
	}
	if !a.allow("household-update:"+u.Account, 60) {
		return nil, busy
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		member, err := householdMembership(ctx, tx, id, u.Account, true)
		if err != nil {
			return err
		}
		if err = requireHouseholdManager(member); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE households SET name=$2,updated_at=now() WHERE id::text=$1`, id, name)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"id": id, "name": name}, nil
}

func (a *api) deleteHousehold(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("household")
	if !householdUUID(id) {
		return nil, missing
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var role string
		err := tx.QueryRow(ctx, `SELECT m.role FROM household_members m WHERE m.household_id::text=$1 AND m.account_id=$2 FOR UPDATE`, id, u.Account).Scan(&role)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if role != "owner" {
			return failure{403, "role_required"}
		}
		_, err = tx.Exec(ctx, `DELETE FROM households WHERE id::text=$1 AND owner_id=$2`, id, u.Account)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

func (a *api) updateHouseholdMember(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("household")
	memberID := r.PathValue("member")
	if !householdUUID(memberID) {
		return nil, bad
	}
	var b struct {
		Role string `json:"role"`
	}
	if decode(r, &b) != nil || (b.Role != "admin" && b.Role != "member") {
		return nil, bad
	}
	if !a.allow("household-member:"+u.Account, 60) {
		return nil, busy
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		member, err := householdMembership(ctx, tx, id, u.Account, true)
		if err != nil {
			return err
		}
		if member.Role != "owner" {
			return failure{403, "role_required"}
		}
		var current string
		err = tx.QueryRow(ctx, `SELECT role FROM household_members WHERE household_id::text=$1 AND account_id=$2 FOR UPDATE`, id, memberID).Scan(&current)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if current == "owner" {
			return failure{409, "owner_role"}
		}
		_, err = tx.Exec(ctx, `UPDATE household_members SET role=$3 WHERE household_id::text=$1 AND account_id=$2`, id, memberID, b.Role)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "accountId": memberID, "role": b.Role}, nil
}

func (a *api) removeHouseholdMember(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("household")
	memberID := r.PathValue("member")
	if !householdUUID(memberID) {
		return nil, bad
	}
	if !a.allow("household-member:"+u.Account, 60) {
		return nil, busy
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		actor, err := householdMembership(ctx, tx, id, u.Account, true)
		if err != nil {
			return err
		}
		if err = requireHouseholdManager(actor); err != nil {
			return err
		}
		var targetRole string
		err = tx.QueryRow(ctx, `SELECT role FROM household_members WHERE household_id::text=$1 AND account_id=$2 FOR UPDATE`, id, memberID).Scan(&targetRole)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if targetRole == "owner" {
			return failure{409, "owner_role"}
		}
		if actor.Role == "admin" && targetRole != "member" {
			return failure{403, "role_required"}
		}
		_, err = tx.Exec(ctx, `DELETE FROM household_members WHERE household_id::text=$1 AND account_id=$2`, id, memberID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

func (a *api) leaveHousehold(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("household")
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		member, err := householdMembership(ctx, tx, id, u.Account, true)
		if err != nil {
			return err
		}
		if member.Role == "owner" {
			return failure{409, "owner_cannot_leave"}
		}
		_, err = tx.Exec(ctx, `DELETE FROM household_members WHERE household_id::text=$1 AND account_id=$2`, id, u.Account)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

func (a *api) createHouseholdInvite(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("household")
	var b struct {
		Email          string `json:"email,omitempty"`
		Role           string `json:"role,omitempty"`
		ExpiresInHours *int   `json:"expiresInHours,omitempty"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	role := b.Role
	if role == "" {
		role = "member"
	}
	if role != "admin" && role != "member" {
		return nil, bad
	}
	hours := 24
	if b.ExpiresInHours != nil {
		if *b.ExpiresInHours < 1 || *b.ExpiresInHours > 168 {
			return nil, bad
		}
		hours = *b.ExpiresInHours
	}
	email := strings.ToLower(strings.TrimSpace(b.Email))
	invitedAccount := ""
	if email != "" {
		addr, err := mail.ParseAddress(email)
		if err != nil || addr.Address != email || len(email) > 254 {
			return nil, bad
		}
	}
	if !a.allow("household-invite:"+u.Account, 40) {
		return nil, busy
	}
	code := token()
	ctx := r.Context()
	var inviteID string
	var expires time.Time
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		member, err := householdMembership(ctx, tx, id, u.Account, true)
		if err != nil {
			return err
		}
		if err = requireHouseholdManager(member); err != nil {
			return err
		}
		var pending int
		if err = tx.QueryRow(ctx, `SELECT count(*) FROM household_invites WHERE household_id::text=$1 AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL AND expires_at>now()`, id).Scan(&pending); err != nil {
			return err
		}
		if pending >= maxHouseholdInvites {
			return failure{409, "invite_limit"}
		}
		if email != "" {
			err = tx.QueryRow(ctx, `SELECT id::text FROM accounts WHERE email=$1`, email).Scan(&invitedAccount)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			if errors.Is(err, pgx.ErrNoRows) {
				invitedAccount = ""
			}
		}
		var invited any
		if invitedAccount != "" {
			invited = invitedAccount
		}
		err = tx.QueryRow(ctx, `INSERT INTO household_invites(household_id,code_hash,invited_account_id,role,created_by,expires_at)
VALUES($1::uuid,$2,$3::uuid,$4,$5,now()+make_interval(hours=>$6))
RETURNING id::text,expires_at`, id, hash(code), invited, role, u.Account, hours).Scan(&inviteID, &expires)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"id": inviteID, "code": code, "role": role, "expiresAt": expires}, nil
}

func (a *api) revokeHouseholdInvite(r *http.Request, u db.AuthenticateRow) (any, error) {
	id := r.PathValue("household")
	invite := r.PathValue("invite")
	if !householdUUID(invite) {
		return nil, missing
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		member, err := householdMembership(ctx, tx, id, u.Account, true)
		if err != nil {
			return err
		}
		if err = requireHouseholdManager(member); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE household_invites SET revoked_at=now()
WHERE id::text=$1 AND household_id::text=$2 AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL AND expires_at>now()`, invite, id)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return missing
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

func (a *api) listHouseholdInvitations(r *http.Request, u db.AuthenticateRow) (any, error) {
	ctx := r.Context()
	rows, err := a.pool.Query(ctx, `SELECT i.id::text,i.household_id::text,h.name,i.role,i.expires_at,i.created_at
FROM household_invites i JOIN households h ON h.id=i.household_id
WHERE i.invited_account_id=$1 AND i.accepted_at IS NULL AND i.declined_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
AND NOT EXISTS(SELECT 1 FROM household_members m WHERE m.household_id=i.household_id AND m.account_id=$1)
ORDER BY i.expires_at ASC LIMIT 50`, u.Account)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id, householdID, householdName, role string
		var expires, created time.Time
		if err = rows.Scan(&id, &householdID, &householdName, &role, &expires, &created); err != nil {
			return nil, err
		}
		items = append(items, map[string]any{"id": id, "householdId": householdID, "householdName": householdName, "role": role, "expiresAt": expires, "createdAt": created})
	}
	return map[string]any{"invitations": items}, rows.Err()
}

func (a *api) acceptHouseholdInvitation(r *http.Request, u db.AuthenticateRow) (any, error) {
	inviteID := r.PathValue("invite")
	if !householdUUID(inviteID) {
		return nil, missing
	}
	var b struct {
		DisplayName string `json:"displayName,omitempty"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	display, ok := optionalHouseholdText(b.DisplayName, 80)
	if !ok {
		return nil, bad
	}
	if display == "" {
		display = "Member"
	}
	if !a.allow("household-accept:"+u.Account, 40) {
		return nil, busy
	}
	ctx := r.Context()
	var householdID, role string
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `SELECT household_id::text,role FROM household_invites
WHERE id::text=$1 AND invited_account_id=$2 AND revoked_at IS NULL FOR UPDATE`, inviteID, u.Account).Scan(&householdID, &role)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		var accepted, declined, expired bool
		if err = tx.QueryRow(ctx, `SELECT accepted_at IS NOT NULL,declined_at IS NOT NULL,expires_at<=now() FROM household_invites WHERE id::text=$1`, inviteID).Scan(&accepted, &declined, &expired); err != nil {
			return err
		}
		if accepted || declined {
			return conflict
		}
		if expired {
			return failure{410, "invite_expired"}
		}
		var already bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM household_members WHERE household_id::text=$1 AND account_id=$2)`, householdID, u.Account).Scan(&already); err != nil {
			return err
		}
		if already {
			return failure{409, "already_member"}
		}
		var count int
		if err = tx.QueryRow(ctx, `SELECT count(*) FROM household_members WHERE household_id::text=$1`, householdID).Scan(&count); err != nil {
			return err
		}
		if count >= maxHouseholdMembers {
			return failure{409, "member_limit"}
		}
		if _, err = tx.Exec(ctx, `INSERT INTO household_members(household_id,account_id,role,display_name) VALUES($1::uuid,$2,$3,$4)`, householdID, u.Account, role, display); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE household_invites SET accepted_at=now() WHERE id::text=$1`, inviteID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "householdId": householdID, "role": role}, nil
}

func (a *api) declineHouseholdInvitation(r *http.Request, u db.AuthenticateRow) (any, error) {
	inviteID := r.PathValue("invite")
	if !householdUUID(inviteID) {
		return nil, missing
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var accepted, declined, revoked, expired bool
		err := tx.QueryRow(ctx, `SELECT accepted_at IS NOT NULL,declined_at IS NOT NULL,revoked_at IS NOT NULL,expires_at<=now()
FROM household_invites WHERE id::text=$1 AND invited_account_id=$2 FOR UPDATE`, inviteID, u.Account).Scan(&accepted, &declined, &revoked, &expired)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if accepted || declined || revoked {
			return conflict
		}
		if expired {
			return failure{410, "invite_expired"}
		}
		_, err = tx.Exec(ctx, `UPDATE household_invites SET declined_at=now() WHERE id::text=$1`, inviteID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

func (a *api) joinHousehold(r *http.Request, u db.AuthenticateRow) (any, error) {
	var b struct {
		Code        string `json:"code"`
		DisplayName string `json:"displayName,omitempty"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	code := strings.TrimSpace(b.Code)
	if len(code) < 10 || len(code) > 128 || strings.IndexFunc(code, unicode.IsControl) >= 0 {
		return nil, bad
	}
	display, ok := optionalHouseholdText(b.DisplayName, 80)
	if !ok {
		return nil, bad
	}
	if display == "" {
		display = "Member"
	}
	if !a.allow("household-join:"+u.Account, 30) {
		return nil, busy
	}
	ctx := r.Context()
	var householdID, role, householdName string
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var invitedAccount string
		var accepted, declined, revoked, expired bool
		err := tx.QueryRow(ctx, `SELECT i.household_id::text,h.name,i.role,coalesce(i.invited_account_id::text,''),
 i.accepted_at IS NOT NULL,i.declined_at IS NOT NULL,i.revoked_at IS NOT NULL,i.expires_at<=now()
FROM household_invites i JOIN households h ON h.id=i.household_id
WHERE i.code_hash=$1 FOR UPDATE OF i`, hash(code)).Scan(&householdID, &householdName, &role, &invitedAccount, &accepted, &declined, &revoked, &expired)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if invitedAccount != "" && invitedAccount != u.Account {
			return missing
		}
		if accepted || declined || revoked {
			return conflict
		}
		if expired {
			return failure{410, "invite_expired"}
		}
		var already bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM household_members WHERE household_id::text=$1 AND account_id=$2)`, householdID, u.Account).Scan(&already); err != nil {
			return err
		}
		if already {
			return failure{409, "already_member"}
		}
		var count int
		if err = tx.QueryRow(ctx, `SELECT count(*) FROM household_members WHERE household_id::text=$1`, householdID).Scan(&count); err != nil {
			return err
		}
		if count >= maxHouseholdMembers {
			return failure{409, "member_limit"}
		}
		if _, err = tx.Exec(ctx, `INSERT INTO household_members(household_id,account_id,role,display_name) VALUES($1::uuid,$2,$3,$4)`, householdID, u.Account, role, display); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE household_invites SET accepted_at=now() WHERE code_hash=$1`, hash(code))
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "householdId": householdID, "householdName": householdName, "role": role}, nil
}

type householdCollection struct {
	ID          string
	HouseholdID string
	Name        string
	Kind        string
	Description string
	Creator     string
	Revision    int64
}

func loadHouseholdCollection(ctx context.Context, tx pgx.Tx, householdID, collectionID string, lock bool) (householdCollection, error) {
	if !householdUUID(collectionID) {
		return householdCollection{}, missing
	}
	query := `SELECT id::text,household_id::text,name,kind,description,created_by::text,revision FROM household_collections WHERE id::text=$1 AND household_id::text=$2`
	if lock {
		query += ` FOR UPDATE`
	}
	var c householdCollection
	err := tx.QueryRow(ctx, query, collectionID, householdID).Scan(&c.ID, &c.HouseholdID, &c.Name, &c.Kind, &c.Description, &c.Creator, &c.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return householdCollection{}, missing
	}
	return c, err
}

func requireCollectionEditor(member householdRole, account, creator string) error {
	if member.Role == "owner" || member.Role == "admin" || account == creator {
		return nil
	}
	return failure{403, "role_required"}
}

func (a *api) listHouseholdCollections(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	ctx := r.Context()
	var items []map[string]any
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, false); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT c.id::text,c.name,c.kind,c.description,c.created_by::text,coalesce(m.display_name,'Former member'),
 (SELECT count(*) FROM household_collection_items i WHERE i.collection_id=c.id)::int,c.revision,c.updated_at
FROM household_collections c LEFT JOIN household_members m ON m.household_id=c.household_id AND m.account_id=c.created_by
WHERE c.household_id::text=$1 ORDER BY c.updated_at DESC,c.name LIMIT 100`, householdID)
		if err != nil {
			return err
		}
		defer rows.Close()
		items = []map[string]any{}
		for rows.Next() {
			var id, name, kind, description, creatorID, creatorName string
			var count int
			var revision int64
			var updated time.Time
			if err = rows.Scan(&id, &name, &kind, &description, &creatorID, &creatorName, &count, &revision, &updated); err != nil {
				return err
			}
			items = append(items, map[string]any{
				"id": id, "name": name, "kind": kind, "description": description,
				"createdBy": map[string]any{"accountId": creatorID, "displayName": creatorName},
				"itemCount": count, "revision": revision, "updatedAt": updated,
			})
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"collections": items}, nil
}

func (a *api) createHouseholdCollection(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	var b struct {
		Name        string `json:"name"`
		Kind        string `json:"kind,omitempty"`
		Description string `json:"description,omitempty"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	name, ok := householdText(b.Name, 80)
	if !ok {
		return nil, bad
	}
	kind := b.Kind
	if kind == "" {
		kind = "custom"
	}
	if !householdKinds[kind] {
		return nil, bad
	}
	description, ok := optionalHouseholdText(b.Description, 500)
	if !ok {
		return nil, bad
	}
	if !a.allow("household-collection:"+u.Account, 60) {
		return nil, busy
	}
	ctx := r.Context()
	var id string
	var revision int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, true); err != nil {
			return err
		}
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM household_collections WHERE household_id::text=$1`, householdID).Scan(&count); err != nil {
			return err
		}
		if count >= maxHouseholdCollections {
			return failure{409, "collection_limit"}
		}
		return tx.QueryRow(ctx, `INSERT INTO household_collections(household_id,name,kind,description,created_by)
VALUES($1::uuid,$2,$3,$4,$5) RETURNING id::text,revision`, householdID, name, kind, description, u.Account).Scan(&id, &revision)
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"id": id, "name": name, "kind": kind, "description": description, "revision": revision}, nil
}

func (a *api) householdCollectionDetail(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	collectionID := r.PathValue("collection")
	ctx := r.Context()
	var c householdCollection
	var creatorName string
	items := []map[string]any{}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, false); err != nil {
			return err
		}
		var err error
		c, err = loadHouseholdCollection(ctx, tx, householdID, collectionID, false)
		if err != nil {
			return err
		}
		if err = tx.QueryRow(ctx, `SELECT coalesce(m.display_name,'Former member') FROM household_collections c
LEFT JOIN household_members m ON m.household_id=c.household_id AND m.account_id=c.created_by
WHERE c.id::text=$1`, collectionID).Scan(&creatorName); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT i.item,i.position,i.note,i.added_by::text,coalesce(am.display_name,'Former member'),
 i.note_by::text,coalesce(nm.display_name,'Former member'),i.added_at,i.updated_at
FROM household_collection_items i
LEFT JOIN household_members am ON am.household_id=$2::uuid AND am.account_id=i.added_by
LEFT JOIN household_members nm ON nm.household_id=$2::uuid AND nm.account_id=i.note_by
WHERE i.collection_id::text=$1 ORDER BY i.position,i.item LIMIT 201`, collectionID, householdID)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var item, note, addedBy, addedName string
			var position int
			var noteBy, noteName *string
			var addedAt, updated time.Time
			if err = rows.Scan(&item, &position, &note, &addedBy, &addedName, &noteBy, &noteName, &addedAt, &updated); err != nil {
				return err
			}
			entry := map[string]any{
				"item": item, "position": position, "note": note,
				"addedBy": map[string]any{"accountId": addedBy, "displayName": addedName},
				"addedAt": addedAt, "updatedAt": updated,
			}
			if noteBy != nil && *noteBy != "" && noteName != nil {
				entry["noteBy"] = map[string]any{"accountId": *noteBy, "displayName": *noteName}
			}
			items = append(items, entry)
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"id": c.ID, "name": c.Name, "kind": c.Kind, "description": c.Description,
		"revision": c.Revision, "createdBy": map[string]any{"accountId": c.Creator, "displayName": creatorName},
		"items": items, "itemCount": len(items),
	}, nil
}

func (a *api) updateHouseholdCollection(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	collectionID := r.PathValue("collection")
	var b struct {
		Name        string `json:"name"`
		Kind        string `json:"kind,omitempty"`
		Description string `json:"description,omitempty"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	name, ok := householdText(b.Name, 80)
	if !ok {
		return nil, bad
	}
	description, ok := optionalHouseholdText(b.Description, 500)
	if !ok {
		return nil, bad
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		member, err := householdMembership(ctx, tx, householdID, u.Account, true)
		if err != nil {
			return err
		}
		c, err := loadHouseholdCollection(ctx, tx, householdID, collectionID, true)
		if err != nil {
			return err
		}
		if err = requireCollectionEditor(member, u.Account, c.Creator); err != nil {
			return err
		}
		kind := b.Kind
		if kind == "" {
			kind = c.Kind
		}
		if !householdKinds[kind] {
			return bad
		}
		_, err = tx.Exec(ctx, `UPDATE household_collections SET name=$2,kind=$3,description=$4,revision=revision+1,updated_at=now() WHERE id::text=$1`, collectionID, name, kind, description)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "id": collectionID, "name": name}, nil
}

func (a *api) deleteHouseholdCollection(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	collectionID := r.PathValue("collection")
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		member, err := householdMembership(ctx, tx, householdID, u.Account, true)
		if err != nil {
			return err
		}
		c, err := loadHouseholdCollection(ctx, tx, householdID, collectionID, true)
		if err != nil {
			return err
		}
		if err = requireCollectionEditor(member, u.Account, c.Creator); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `DELETE FROM household_collections WHERE id::text=$1`, collectionID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

func (a *api) addHouseholdCollectionItem(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	collectionID := r.PathValue("collection")
	var b struct {
		Item string `json:"item"`
		Note string `json:"note,omitempty"`
	}
	if decode(r, &b) != nil || !collectionItem.MatchString(b.Item) {
		return nil, bad
	}
	note, ok := optionalHouseholdText(b.Note, 300)
	if !ok {
		return nil, bad
	}
	if !a.allow("household-item:"+u.Account, 120) {
		return nil, busy
	}
	ctx := r.Context()
	var position int
	var revision int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, true); err != nil {
			return err
		}
		c, err := loadHouseholdCollection(ctx, tx, householdID, collectionID, true)
		if err != nil {
			return err
		}
		var count int
		if err = tx.QueryRow(ctx, `SELECT count(*) FROM household_collection_items WHERE collection_id::text=$1`, collectionID).Scan(&count); err != nil {
			return err
		}
		if count >= maxHouseholdItems {
			return failure{409, "item_limit"}
		}
		var exists bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM household_collection_items WHERE collection_id::text=$1 AND item=$2)`, collectionID, b.Item).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return conflict
		}
		if err = tx.QueryRow(ctx, `SELECT coalesce(max(position)+1,0) FROM household_collection_items WHERE collection_id::text=$1`, collectionID).Scan(&position); err != nil {
			return err
		}
		if position > 10000 {
			return failure{409, "item_limit"}
		}
		var noteBy any
		if note != "" {
			noteBy = u.Account
		}
		if _, err = tx.Exec(ctx, `INSERT INTO household_collection_items(collection_id,item,position,note,added_by,note_by)
VALUES($1::uuid,$2,$3,$4,$5,$6)`, collectionID, b.Item, position, note, u.Account, noteBy); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE household_collections SET revision=revision+1,updated_at=now() WHERE id::text=$1`, collectionID)
		revision = c.Revision + 1
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "item": b.Item, "position": position, "note": note, "revision": revision}, nil
}

func (a *api) updateHouseholdCollectionItem(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	collectionID := r.PathValue("collection")
	item := r.PathValue("item")
	if !collectionItem.MatchString(item) {
		return nil, bad
	}
	var b struct {
		Note string `json:"note"`
	}
	if decode(r, &b) != nil {
		return nil, bad
	}
	note, ok := optionalHouseholdText(b.Note, 300)
	if !ok {
		return nil, bad
	}
	ctx := r.Context()
	var revision int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, true); err != nil {
			return err
		}
		if _, err := loadHouseholdCollection(ctx, tx, householdID, collectionID, true); err != nil {
			return err
		}
		var noteBy any
		if note != "" {
			noteBy = u.Account
		}
		tag, err := tx.Exec(ctx, `UPDATE household_collection_items SET note=$4,note_by=$5,updated_at=now()
WHERE collection_id::text=$1 AND item=$2 AND EXISTS(SELECT 1 FROM household_collections c WHERE c.id::text=$1 AND c.household_id::text=$3)`, collectionID, item, householdID, note, noteBy)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return missing
		}
		return tx.QueryRow(ctx, `UPDATE household_collections SET revision=revision+1,updated_at=now() WHERE id::text=$1 RETURNING revision`, collectionID).Scan(&revision)
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "item": item, "note": note, "revision": revision}, nil
}

func (a *api) removeHouseholdCollectionItem(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	collectionID := r.PathValue("collection")
	item := r.PathValue("item")
	if !collectionItem.MatchString(item) {
		return nil, bad
	}
	ctx := r.Context()
	var revision int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, true); err != nil {
			return err
		}
		if _, err := loadHouseholdCollection(ctx, tx, householdID, collectionID, true); err != nil {
			return err
		}
		var position int
		err := tx.QueryRow(ctx, `DELETE FROM household_collection_items WHERE collection_id::text=$1 AND item=$2 RETURNING position`, collectionID, item).Scan(&position)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, `UPDATE household_collection_items SET position=position-1 WHERE collection_id::text=$1 AND position>$2`, collectionID, position); err != nil {
			return err
		}
		return tx.QueryRow(ctx, `UPDATE household_collections SET revision=revision+1,updated_at=now() WHERE id::text=$1 RETURNING revision`, collectionID).Scan(&revision)
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "item": item, "revision": revision}, nil
}

func (a *api) reorderHouseholdCollection(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	collectionID := r.PathValue("collection")
	var b struct {
		Items    []string `json:"items"`
		Revision *int64   `json:"revision,omitempty"`
	}
	if decode(r, &b) != nil || len(b.Items) > maxHouseholdItems {
		return nil, bad
	}
	seen := map[string]bool{}
	for _, item := range b.Items {
		if !collectionItem.MatchString(item) || seen[item] {
			return nil, bad
		}
		seen[item] = true
	}
	ctx := r.Context()
	var revision int64
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, true); err != nil {
			return err
		}
		c, err := loadHouseholdCollection(ctx, tx, householdID, collectionID, true)
		if err != nil {
			return err
		}
		if b.Revision != nil && *b.Revision != c.Revision {
			return failure{409, "collection_changed"}
		}
		rows, err := tx.Query(ctx, `SELECT item FROM household_collection_items WHERE collection_id::text=$1`, collectionID)
		if err != nil {
			return err
		}
		current := map[string]bool{}
		for rows.Next() {
			var item string
			if err = rows.Scan(&item); err != nil {
				rows.Close()
				return err
			}
			current[item] = true
		}
		if err = rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		if len(current) != len(b.Items) {
			return failure{409, "collection_changed"}
		}
		for _, item := range b.Items {
			if !current[item] {
				return failure{409, "collection_changed"}
			}
		}
		for position, item := range b.Items {
			if _, err = tx.Exec(ctx, `UPDATE household_collection_items SET position=$3,updated_at=now() WHERE collection_id::text=$1 AND item=$2`, collectionID, item, position); err != nil {
				return err
			}
		}
		return tx.QueryRow(ctx, `UPDATE household_collections SET revision=revision+1,updated_at=now() WHERE id::text=$1 RETURNING revision`, collectionID).Scan(&revision)
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "revision": revision}, nil
}

func (a *api) copyHouseholdCollection(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	collectionID := r.PathValue("collection")
	var b struct {
		Profile string `json:"profile"`
	}
	if decode(r, &b) != nil || !householdUUID(b.Profile) {
		return nil, bad
	}
	if !a.allow("household-copy:"+u.Account, 40) {
		return nil, busy
	}
	ctx := r.Context()
	var itemKey string
	var revision int64
	var name string
	var count int
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, true); err != nil {
			return err
		}
		c, err := loadHouseholdCollection(ctx, tx, householdID, collectionID, true)
		if err != nil {
			return err
		}
		if err = authorize(ctx, tx, u, b.Profile); err != nil {
			return err
		}
		var kind string
		var maxAge int
		if err = tx.QueryRow(ctx, `SELECT system_kind,max_age FROM profiles WHERE id::text=$1 AND account_id=$2`, b.Profile, u.Account).Scan(&kind, &maxAge); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return missing
			}
			return err
		}
		if kind == "kids" || maxAge <= 12 {
			return failure{403, "profile_restricted"}
		}
		rows, err := tx.Query(ctx, `SELECT item FROM household_collection_items WHERE collection_id::text=$1 ORDER BY position,item`, collectionID)
		if err != nil {
			return err
		}
		items := []string{}
		for rows.Next() {
			var item string
			if err = rows.Scan(&item); err != nil {
				rows.Close()
				return err
			}
			items = append(items, item)
		}
		if err = rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		name = c.Name
		count = len(items)
		itemKey = "household:" + collectionID
		var base int64
		err = tx.QueryRow(ctx, `SELECT revision FROM entries WHERE profile_id=$1 AND kind='collection' AND item=$2`, b.Profile, itemKey).Scan(&base)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if errors.Is(err, pgx.ErrNoRows) {
			base = 0
		}
		m := mutation{
			Key:  "household-copy:" + collectionID + ":" + strconv.FormatInt(c.Revision, 10),
			Kind: "collection", Item: itemKey, Base: base,
			Collection: &collectionPayload{Name: c.Name, Items: items},
		}
		revision, err = apply(ctx, tx, b.Profile, m)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "profile": b.Profile, "item": itemKey, "name": name, "itemCount": count, "revision": revision}, nil
}

func (a *api) householdMovieNight(r *http.Request, u db.AuthenticateRow) (any, error) {
	householdID := r.PathValue("household")
	var b struct {
		CollectionIDs []string `json:"collectionIds,omitempty"`
		Limit         int      `json:"limit,omitempty"`
	}
	if decode(r, &b) != nil || len(b.CollectionIDs) > 20 {
		return nil, bad
	}
	limit := b.Limit
	if limit == 0 {
		limit = 4
	}
	if limit < 1 || limit > 8 {
		return nil, bad
	}
	for _, id := range b.CollectionIDs {
		if !householdUUID(id) {
			return nil, bad
		}
	}
	ctx := r.Context()
	suggestions := []map[string]any{}
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if _, err := householdMembership(ctx, tx, householdID, u.Account, false); err != nil {
			return err
		}
		query := `SELECT i.item,c.id::text,c.name,i.note,coalesce(m.display_name,'Former member')
FROM household_collection_items i JOIN household_collections c ON c.id=i.collection_id
LEFT JOIN household_members m ON m.household_id=c.household_id AND m.account_id=i.added_by
WHERE c.household_id::text=$1`
		args := []any{householdID}
		if len(b.CollectionIDs) > 0 {
			query += ` AND c.id::text = ANY($2)`
			args = append(args, b.CollectionIDs)
		}
		query += ` ORDER BY md5(i.item || to_char(now(),'YYYY-MM-DD')), c.id, i.position LIMIT $` + strconv.Itoa(len(args)+1)
		args = append(args, limit)
		rows, err := tx.Query(ctx, query, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var item, collectionID, collectionName, note, addedBy string
			if err = rows.Scan(&item, &collectionID, &collectionName, &note, &addedBy); err != nil {
				return err
			}
			suggestions = append(suggestions, map[string]any{
				"item": item, "collectionId": collectionID, "collectionName": collectionName,
				"note": note, "addedBy": addedBy, "reason": "Shared household collection · " + collectionName,
			})
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"suggestions": suggestions, "source": "shared_collections", "generatedAt": time.Now().UTC()}, nil
}
