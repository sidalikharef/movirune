# Household and shared collections

Status: backend, migration, OpenAPI, route contracts, Rust native allowlist,
TypeScript API client and desktop Settings → Household UI implemented and
validated. Dedicated phone/TV household screens are not yet included.

## Data model (`013_household.sql`)

- `households` and `household_members` with `owner`, `admin` and `member`
  roles. Member display names are explicit labels; account emails are never
  returned in household responses.
- `household_invites` stores only SHA-256 digests of single-use expiring codes,
  optional direct recipient account binding, role, creator and terminal
  timestamps. Raw invite codes are returned once when created.
- `household_collections` supports `movie_night`, `family_favorites`,
  `weekend_watchlist`, `anime_club` and `custom` with bounded descriptions and
  optimistic revisions.
- `household_collection_items` stores validated media keys, order, bounded
  notes and `added_by` / `note_by` contributors.

No member viewing history, statistics, watchlist, feature feedback, profile
preferences or provider credentials are referenced by any household query.
Sharing is explicit through shared collections.

## Permissions

- Any authenticated account can create up to 10 memberships, owners create a
  household and are the only role that can delete it or change roles.
- Owners and admins generate/revoke invites and remove members; admins can
  remove only regular members. Owners cannot leave or be removed without
  deleting the household.
- Invitation acceptance checks expiry, single-use state, direct-recipient
  binding, existing membership and the 12-member limit. Codes can be revoked.
- Any member can create a collection, add/remove/reorder items and edit notes.
  Only the collection creator, owner or admin can edit/delete collection
  metadata. Shared collection copying requires the target personal profile to
  be unlocked and not Kids/restricted.
- Household detail only exposes member display names and opaque account ids to
  members. Invite lists are visible only to owners/admins and never include raw
  codes or emails.

## API

- Household lifecycle, membership, role controls and leave:
  `GET/POST /v1/households`, `GET/PUT/DELETE /v1/households/{household}`,
  `POST /v1/households/{household}/leave`,
  `PUT/DELETE /v1/households/{household}/members/{member}`
- Invitations: `POST /v1/households/{household}/invites`,
  `DELETE /v1/households/{household}/invites/{invite}`,
  `GET /v1/invitations`,
  `POST /v1/invitations/{invite}/accept|decline`,
  `POST /v1/households/join`
- Collections: `GET/POST /v1/households/{household}/collections`,
  `GET/PUT/DELETE /v1/households/{household}/collections/{collection}`,
  `POST .../items`, `PUT/DELETE .../items/{item}`, `PUT .../order`,
  `POST .../copy`, `POST /v1/households/{household}/movie-night`

`copy` writes through the existing profile sync collection mutation with an
optimistic base revision, so it remains compatible with Watchlist/Favorites
and existing clients. `movie-night` returns up to 8 deterministic suggestions
drawn only from explicitly shared household collections, with collection and
contributor context and no private member history.

## Desktop UI

Settings → Household (hidden for Kids/restricted profiles) supports creating
or joining households, accepting/declining direct invitations, renaming and
deleting, member role changes/removal, leaving, generating single-use
invitation codes, creating shared collections, adding/removing/reordering
titles, editing notes, copying a collection into the current adult profile,
and displaying shared-collection-only movie-night suggestions.

## Validation

- `go test -race ./...` with disposable PostgreSQL: household integration and
  concurrent single-use invitation redemption passed, covering roles, invite
  expiry/revocation/replay/decline, denied cross-household access, malformed
  items/notes, optimistic reorder conflicts, Kids/PIN copy protection,
  personal-library copy verification and privacy assertions for emails and
  private watchlist data.
- OpenAPI, `contracts/api-routes.json`, Go route table and Rust native allowlist
  contract tests passed.
- `pnpm typecheck` and `pnpm lint` passed.
