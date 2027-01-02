import React, { useEffect, useState } from "react";
import {
  AccountError,
  type Accounts,
  type HouseholdCollectionDetail,
  type HouseholdCollectionKind,
  type HouseholdCollectionSummary,
  type HouseholdDetail,
  type HouseholdInvitation,
  type HouseholdNightSuggestion,
  type HouseholdSummary,
  type Profile,
} from "@movirune/api-client";

const kinds: Array<[HouseholdCollectionKind, string]> = [
  ["movie_night", "Movie night"],
  ["family_favorites", "Family favorites"],
  ["weekend_watchlist", "Weekend watchlist"],
  ["anime_club", "Anime club"],
  ["custom", "Custom"],
];

function friendly(error: unknown): string {
  if (error instanceof AccountError) {
    const map: Record<string, string> = {
      role_required: "Your household role does not allow that action.",
      invite_expired: "That invitation expired. Ask for a new code.",
      invite_limit: "Too many pending invitations.",
      member_limit: "This household has reached its member limit.",
      household_limit: "You have reached the household limit.",
      collection_limit: "This household has reached its collection limit.",
      item_limit: "This collection is full.",
      owner_role: "The household owner role cannot be changed here.",
      owner_cannot_leave: "Owners must delete the household instead of leaving.",
      already_member: "You already belong to that household.",
      collection_changed: "The collection changed elsewhere. Refresh and try again.",
      profile_restricted: "Kids and restricted profiles cannot copy shared collections.",
      pin_required: "Unlock this profile in Settings or on the profile screen first.",
      not_found: "That item is no longer available.",
      conflict: "That item already exists or changed.",
      rate_limited: "Too many requests. Try again shortly.",
    };
    return map[error.code ?? ""] ?? (error.status === 404 ? "Not found." : error.status === 403 ? "This action is not allowed." : error.status === 429 ? "Too many requests. Try again shortly." : "The household request could not be completed.");
  }
  return error instanceof Error && error.message ? error.message : "The household request could not be completed.";
}

export function HouseholdSection({ api, profile, onToast }: { api?: Accounts; profile?: Profile; onToast: (message: string) => void }) {
  const [households, setHouseholds] = useState<HouseholdSummary[]>([]);
  const [invitations, setInvitations] = useState<HouseholdInvitation[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<HouseholdDetail | null>(null);
  const [collections, setCollections] = useState<HouseholdCollectionSummary[]>([]);
  const [collection, setCollection] = useState<HouseholdCollectionDetail | null>(null);
  const [suggestions, setSuggestions] = useState<HouseholdNightSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newName, setNewName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [inviteCode, setInviteCode] = useState("");
  const [collectionName, setCollectionName] = useState("");
  const [collectionKind, setCollectionKind] = useState<HouseholdCollectionKind>("movie_night");
  const [collectionDescription, setCollectionDescription] = useState("");
  const [newItem, setNewItem] = useState("");
  const [newNote, setNewNote] = useState("");
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const kids = profile?.system_kind === "kids" || ((profile?.max_age ?? 21) > 0 && (profile?.max_age ?? 21) <= 12);
  const displayName = profile?.name ?? "Member";

  async function guarded<T>(task: () => Promise<T>, success?: string): Promise<T | undefined> {
    if (busy) return undefined;
    setBusy(true); setError(""); setNotice("");
    try {
      const value = await task();
      if (success) { setNotice(success); onToast(success); }
      return value;
    } catch (failure) {
      setError(friendly(failure));
      return undefined;
    } finally { setBusy(false); }
  }

  async function reload(select = selectedId) {
    if (!api || kids) return;
    setLoading(true); setError("");
    try {
      const [list, inbox] = await Promise.all([api.households(), api.householdInvitations()]);
      setHouseholds(Array.isArray(list.households) ? list.households : []);
      setInvitations(Array.isArray(inbox.invitations) ? inbox.invitations : []);
      const next = select && (Array.isArray(list.households) ? list.households : []).some((item) => item.id === select)
        ? select
        : (Array.isArray(list.households) && list.households[0] ? list.households[0].id : "");
      setSelectedId(next);
      if (next) await openHousehold(next);
      else { setDetail(null); setCollections([]); setCollection(null); }
    } catch (failure) { setError(friendly(failure)); }
    finally { setLoading(false); }
  }

  async function openHousehold(id: string) {
    if (!api) return;
    setSelectedId(id); setCollection(null); setSuggestions([]); setInviteCode("");
    const [nextDetail, list] = await Promise.all([api.household(id), api.householdCollections(id)]);
    setDetail(nextDetail);
    setCollections(Array.isArray(list.collections) ? list.collections : []);
  }

  async function openCollection(id: string) {
    if (!api || !selectedId) return;
    const value = await guarded(() => api.householdCollection(selectedId, id));
    if (value) {
      setCollection(value);
      const drafts: Record<string, string> = {};
      for (const item of value.items ?? []) drafts[item.item] = item.note ?? "";
      setNoteDrafts(drafts);
    }
  }

  useEffect(() => { void reload(); }, [api, kids]);

  if (!api) return <section className="mv-settings-section"><h2>Household</h2><p className="mv-muted">Sign in to create or join a household, invite members and share collections.</p></section>;
  if (kids) return <section className="mv-settings-section"><h2>Household</h2><p className="mv-muted">Household features are unavailable in Kids mode. Switch to an adult profile to use them.</p></section>;

  const canManage = detail?.role === "owner" || detail?.role === "admin";
  const isOwner = detail?.role === "owner";

  return (
    <section className="mv-settings-section">
      <h2>Household</h2>
      <p className="mv-muted">Share chosen collections with people you invite. Households never expose member emails, private viewing history, statistics, private watchlist or provider credentials.</p>
      {error && <div className="mv-inline-error" role="alert">{error}</div>}
      {notice && <p className="mv-muted" role="status">{notice}</p>}

      {invitations.length > 0 && (
        <div className="mv-desktop-settings">
          <h3>Invitations for you</h3>
          {invitations.map((invitation) => (
            <article className="mv-card mv-device-card" key={invitation.id}>
              <div className="mv-device-copy">
                <b>{invitation.householdName}</b>
                <small>Role: {invitation.role} · expires {new Date(invitation.expiresAt).toLocaleString()}</small>
              </div>
              <div className="mv-actions">
                <button type="button" className="mv-btn compact primary" disabled={busy} onClick={() => void guarded(async () => {
                  await api.acceptHouseholdInvitation(invitation.id, displayName);
                  await reload(invitation.householdId);
                }, "Invitation accepted.")}>Accept</button>
                <button type="button" className="mv-btn compact ghost" disabled={busy} onClick={() => void guarded(async () => {
                  await api.declineHouseholdInvitation(invitation.id);
                  await reload();
                }, "Invitation declined.")}>Decline</button>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="mv-desktop-settings">
        <h3>Your households</h3>
        <div className="mv-actions">
          <button type="button" className="mv-btn" disabled={busy || loading} onClick={() => void reload()}>Refresh</button>
          {households.map((household) => (
            <button type="button" key={household.id} className={"mv-btn compact" + (selectedId === household.id ? " primary" : "")} onClick={() => void guarded(() => openHousehold(household.id))}>
              {household.name} · {household.role}
            </button>
          ))}
        </div>
        {!loading && households.length === 0 && <p className="mv-muted">No households yet. Create one or join with an invitation code.</p>}
        <form className="mv-form mv-password-form" onSubmit={(event) => { event.preventDefault(); void guarded(async () => {
          const created = await api.createHousehold(newName.trim(), displayName);
          setNewName("");
          await reload(created.id);
        }, "Household created."); }}>
          <label className="mv-field">New household name<input value={newName} maxLength={80} onChange={(event) => setNewName(event.currentTarget.value)} placeholder="Family movie nights" /></label>
          <div className="mv-actions"><button className="mv-btn primary" disabled={busy || !newName.trim()}>Create household</button></div>
        </form>
        <form className="mv-form mv-password-form" onSubmit={(event) => { event.preventDefault(); void guarded(async () => {
          const joined = await api.joinHousehold(joinCode.trim(), displayName);
          setJoinCode("");
          await reload(joined.householdId);
        }, "Joined household."); }}>
          <label className="mv-field">Invitation code<input value={joinCode} onChange={(event) => setJoinCode(event.currentTarget.value.trim())} placeholder="Paste an invitation code" maxLength={128} /></label>
          <div className="mv-actions"><button className="mv-btn" disabled={busy || joinCode.trim().length < 10}>Join household</button></div>
        </form>
      </div>

      {detail && (
        <>
          <div className="mv-desktop-settings">
            <h3>{detail.name}</h3>
            <p className="mv-muted">You are {detail.role === "owner" ? "the owner" : detail.role === "admin" ? "an admin" : "a member"} · {detail.memberCount} member{detail.memberCount === 1 ? "" : "s"}</p>
            {canManage && (
              <form className="mv-form mv-password-form" onSubmit={(event) => { event.preventDefault(); const input = event.currentTarget.elements.namedItem("household-name") as HTMLInputElement | null; if (!input || !input.value.trim()) return; void guarded(async () => {
                await api.updateHousehold(detail.id, input.value.trim());
                await reload(detail.id);
              }, "Household renamed."); }}>
                <label className="mv-field">Rename household<input name="household-name" defaultValue={detail.name} maxLength={80} key={detail.name} /></label>
                <div className="mv-actions"><button className="mv-btn primary" disabled={busy}>Save name</button></div>
              </form>
            )}
            <div className="mv-household-members">
              {detail.members.map((member) => (
                <article className="mv-card mv-device-card" key={member.accountId}>
                  <div className="mv-device-copy">
                    <b>{member.displayName}</b>
                    <small>{member.role} · joined {new Date(member.joinedAt).toLocaleDateString()}</small>
                  </div>
                  <div className="mv-actions">
                    {isOwner && member.role !== "owner" && (
                      <button type="button" className="mv-btn compact" disabled={busy} onClick={() => void guarded(async () => {
                        await api.setHouseholdMemberRole(detail.id, member.accountId, member.role === "admin" ? "member" : "admin");
                        await reload(detail.id);
                      }, "Member role updated.")}>{member.role === "admin" ? "Demote to member" : "Promote to admin"}</button>
                    )}
                    {canManage && member.role !== "owner" && (isOwner || member.role === "member") && (
                      <button type="button" className="mv-btn compact danger" disabled={busy} onClick={() => void guarded(async () => {
                        await api.removeHouseholdMember(detail.id, member.accountId);
                        await reload(detail.id);
                      }, "Member removed.")}>Remove</button>
                    )}
                  </div>
                </article>
              ))}
            </div>
            {canManage && (
              <form className="mv-form mv-password-form" onSubmit={(event) => { event.preventDefault(); void guarded(async () => {
                const created = await api.createHouseholdInvite(detail.id, { ...(inviteEmail.trim() ? { email: inviteEmail.trim() } : {}), role: inviteRole, expiresInHours: 24 });
                setInviteEmail(""); setInviteCode(created.code);
                await reload(detail.id);
              }, "Invitation created."); }}>
                <label className="mv-field">Invite email (optional)<input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.currentTarget.value)} placeholder="friend@example.org" /></label>
                <label className="mv-field">Role<select value={inviteRole} onChange={(event) => setInviteRole(event.currentTarget.value as "member" | "admin")}><option value="member">Member</option><option value="admin">Admin</option></select></label>
                <div className="mv-actions"><button className="mv-btn primary" disabled={busy}>Create invitation code</button></div>
              </form>
            )}
            {inviteCode && <div className="mv-card"><small>Single-use code (expires in 24 hours; shown once)</small><p><code>{inviteCode}</code></p><button type="button" className="mv-btn compact" onClick={() => void navigator.clipboard?.writeText(inviteCode).then(() => onToast("Invitation code copied."), () => onToast("Unable to copy code."))}>Copy code</button></div>}
            {detail.invites.length > 0 && <details className="mv-about-build"><summary>Recent invitations</summary><ul className="mv-muted">{detail.invites.slice(0, 12).map((invite) => <li key={invite.id}>{invite.role} · {invite.status} · expires {new Date(invite.expiresAt).toLocaleString()}</li>)}</ul></details>}
            <div className="mv-actions">
              {!isOwner && <button type="button" className="mv-btn" disabled={busy} onClick={() => void guarded(async () => { await api.leaveHousehold(detail.id); await reload(""); }, "Left household.")}>Leave household</button>}
              {isOwner && <button type="button" className="mv-btn danger" disabled={busy} onClick={() => { if (typeof window !== "undefined" && !window.confirm("Delete this household and all shared collections?")) return; void guarded(async () => { await api.deleteHousehold(detail.id); await reload(""); }, "Household deleted."); }}>Delete household</button>}
            </div>
          </div>

          <div className="mv-desktop-settings">
            <h3>Shared collections</h3>
            <div className="mv-actions">
              {collections.map((item) => <button type="button" key={item.id} className={"mv-btn compact" + (collection?.id === item.id ? " primary" : "")} disabled={busy} onClick={() => void openCollection(item.id)}>{item.name} · {item.itemCount}</button>)}
            </div>
            {collections.length === 0 && <p className="mv-muted">No shared collections yet.</p>}
            <form className="mv-form mv-password-form" onSubmit={(event) => { event.preventDefault(); void guarded(async () => {
              await api.createHouseholdCollection(detail.id, { name: collectionName.trim(), kind: collectionKind, description: collectionDescription.trim() });
              setCollectionName(""); setCollectionDescription("");
              await openHousehold(detail.id);
            }, "Shared collection created."); }}>
              <label className="mv-field">Collection name<input value={collectionName} maxLength={80} onChange={(event) => setCollectionName(event.currentTarget.value)} placeholder="Friday movie night" /></label>
              <label className="mv-field">Type<select value={collectionKind} onChange={(event) => setCollectionKind(event.currentTarget.value as HouseholdCollectionKind)}>{kinds.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="mv-field">Description (optional)<input value={collectionDescription} maxLength={500} onChange={(event) => setCollectionDescription(event.currentTarget.value)} /></label>
              <div className="mv-actions"><button className="mv-btn primary" disabled={busy || !collectionName.trim()}>Create collection</button></div>
            </form>
            <div className="mv-actions">
              <button type="button" className="mv-btn" disabled={busy || collections.length === 0} onClick={() => void guarded(async () => {
                const result = await api.householdMovieNight(detail.id, undefined, 4);
                setSuggestions(Array.isArray(result.suggestions) ? result.suggestions : []);
                onToast("Household movie-night suggestions refreshed.");
              })}>Suggest from shared collections</button>
            </div>
            {suggestions.length > 0 && <div className="mv-card"><h3>Movie-night suggestions</h3><ul>{suggestions.map((suggestion) => <li key={suggestion.collectionId + ":" + suggestion.item}><b>{suggestion.item}</b> · {suggestion.reason}{suggestion.note ? " · " + suggestion.note : ""}</li>)}</ul><p className="mv-muted">Generated only from explicitly shared collections, never private history.</p></div>}
          </div>

          {collection && (
            <div className="mv-desktop-settings">
              <h3>{collection.name}</h3>
              <p className="mv-muted">{collection.description || "Shared collection"} · revision {collection.revision} · created by {collection.createdBy.displayName}</p>
              {profile?.id && <div className="mv-actions"><button type="button" className="mv-btn" disabled={busy} onClick={() => void guarded(async () => {
                await api.copyHouseholdCollection(detail.id, collection.id, profile.id);
                onToast("Copied shared collection into " + profile.name + "'s library.");
              }, "Copied into your personal library.")}>Copy to my library</button></div>}
              <div className="mv-household-collection">
                {collection.items.map((item, index) => (
                  <article className="mv-card mv-device-card" key={item.item}>
                    <div className="mv-device-copy">
                      <b>{item.item}</b>
                      <small>Added by {item.addedBy.displayName}{item.noteBy ? " · note by " + item.noteBy.displayName : ""}</small>
                      <input className="mv-input compact" aria-label={"Note for " + item.item} value={noteDrafts[item.item] ?? item.note} maxLength={300} onChange={(event) => setNoteDrafts((current) => ({ ...current, [item.item]: event.currentTarget.value }))} />
                    </div>
                    <div className="mv-actions">
                      <button type="button" className="mv-btn compact" disabled={busy} onClick={() => void guarded(async () => {
                        await api.updateHouseholdCollectionItem(detail.id, collection.id, item.item, noteDrafts[item.item] ?? item.note);
                        await openCollection(collection.id);
                      }, "Note saved.")}>Save note</button>
                      <button type="button" className="mv-btn compact" disabled={busy || index === 0} onClick={() => void guarded(async () => {
                        const items = collection.items.map((entry) => entry.item);
                        const swap = [...items]; const previous = swap[index - 1]; swap[index - 1] = swap[index]; swap[index] = previous;
                        await api.reorderHouseholdCollection(detail.id, collection.id, swap, collection.revision);
                        await openCollection(collection.id);
                      }, "Collection reordered.")}>Up</button>
                      <button type="button" className="mv-btn compact" disabled={busy || index === collection.items.length - 1} onClick={() => void guarded(async () => {
                        const items = collection.items.map((entry) => entry.item);
                        const swap = [...items]; const next = swap[index + 1]; swap[index + 1] = swap[index]; swap[index] = next;
                        await api.reorderHouseholdCollection(detail.id, collection.id, swap, collection.revision);
                        await openCollection(collection.id);
                      }, "Collection reordered.")}>Down</button>
                      <button type="button" className="mv-btn compact danger" disabled={busy} onClick={() => void guarded(async () => {
                        await api.removeHouseholdCollectionItem(detail.id, collection.id, item.item);
                        await openCollection(collection.id);
                      }, "Title removed from shared collection.")}>Remove</button>
                    </div>
                  </article>
                ))}
              </div>
              <form className="mv-form mv-password-form" onSubmit={(event) => { event.preventDefault(); void guarded(async () => {
                await api.addHouseholdCollectionItem(detail.id, collection.id, newItem.trim(), newNote.trim());
                setNewItem(""); setNewNote("");
                await openCollection(collection.id);
              }, "Title added to shared collection."); }}>
                <label className="mv-field">Add title ID<input value={newItem} maxLength={90} onChange={(event) => setNewItem(event.currentTarget.value.trim())} placeholder="tmdb:movie:550" /></label>
                <label className="mv-field">Note (optional)<input value={newNote} maxLength={300} onChange={(event) => setNewNote(event.currentTarget.value)} /></label>
                <div className="mv-actions"><button className="mv-btn primary" disabled={busy || !newItem.trim()}>Add to collection</button></div>
              </form>
            </div>
          )}
        </>
      )}
    </section>
  );
}
