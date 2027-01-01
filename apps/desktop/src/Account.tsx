import React, { useEffect, useState } from "react";
import {
  Accounts,
  AccountError,
  type Profile,
  type DeviceSession,
} from "@movirune/api-client";
import { nativeAccount } from "./nativeAccount";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { ProfileStore, purgeAccount, loadGuest } from "./local";

const browserEndpoint =
  import.meta.env.VITE_MOVIRUNE_API ||
  (location.hostname === "127.0.0.1" ? "http://127.0.0.1:18181" : "");
type Session = {
  api: Accounts;
  account: string;
  current: string;
  profiles: Profile[];
};
export type Identity = {
  session?: Session;
  store?: ProfileStore;
  name?: string;
};
export function Account({
  identity,
  select,
}: {
  identity: Identity;
  select: (identity: Identity) => void;
}) {
  const { session, store } = identity;
  const active = session?.profiles.find((p) => p.id === store?.profile);
  const [devices, list] = useState<DeviceSession[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, say] = useState("");
  const native = isTauri();
  const [endpoint, configure] = useState(native ? "" : browserEndpoint);
  const [remember, persist] = useState(false);
  const [environment, setEnvironment] = useState(native ? "" : "browser");
  useEffect(() => {
    if (native) {
      void invoke<string>("account_origin")
        .then(configure)
        .catch(() => configure(""));
      void invoke<string>("account_environment_command")
        .then(setEnvironment)
        .catch(() => setEnvironment("custom"));
    }
  }, [native]);
  if (!endpoint)
    return (
      <p>
        Guest mode.{" "}
        {native
          ? environment === "guest"
            ? "Guest-only mode is configured for this launch."
            : "Linux sign-in requires a trusted MOVIRUNE_ACCOUNT_ORIGIN at launch or an alpha build configured with an account service."
          : "No account service configured."}
      </p>
    );
  async function perform(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    say("");
    try {
      await task();
    } catch (e) {
      say(
        e instanceof AccountError
          ? ((
              {
                401: "Check your credentials or PIN.",
                503: "Service or saved session unavailable. Guest mode is still available.",
                507: "Secure storage failed. Check your system keyring or sign in for this session only.",
                403: "Unlock this profile first.",
                409: "Account already exists.",
                429: "Too many attempts. Try again later.",
              } as Record<number, string>
            )[e.status] ?? "Check the form and try again.")
          : "Service unavailable. Guest mode is still available.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function clearSession(current: Session, message: string) {
    store?.stop();
    list([]);
    select({});
    try {
      await purgeAccount(current.api, current.account);
      say(message);
    } catch {
      say(
        "Local cleanup failed. Clear this site's data before sharing the device.",
      );
    }
  }
  async function authenticate(
    form: HTMLFormElement,
    action: "login" | "register",
  ) {
    const data = new FormData(form);
    const api = native
      ? nativeAccount(endpoint, remember).api
      : new Accounts(endpoint);
    const password = form.elements.namedItem("password");
    if (password instanceof HTMLInputElement) password.value = "";
    await api.signIn(
      action,
      String(data.get("email")),
      String(data.get("password")),
      action === "register"
        ? { name: String(data.get("name") ?? ""), acceptTerms: data.get("acceptTerms") === "on" }
        : undefined,
    );
    await enter(api);
  }
  async function enter(api: Accounts) {
    const me = await api.me();
    select({
      session: {
        api,
        account: me.account,
        current: me.session,
        profiles: await api.profiles(),
      },
    });
  }
  return (
    <fieldset aria-busy={busy}>
      {!session ? (
        <>
          <p>
            Local guest mode is always available. Signing in never imports guest
            activity.{" "}
            {native
              ? "Account service · " + (environment ? environment + " · " : "") + endpoint
              : "Browser sessions last until reload or sign-out."}
          </p>
          <form
            key="authentication"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const action =
                (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                  "value",
                ) === "register"
                  ? "register"
                  : "login";
              void perform(() => authenticate(form, action));
            }}
          >
            <label>
              Display name{" "}
              <input
                name="name"
                type="text"
                autoComplete="name"
                maxLength={80}
              />
            </label>
            <label>
              Email{" "}
              <input
                required
                name="email"
                type="email"
                autoComplete="username"
              />
            </label>
            <label>
              Password{" "}
              <input
                required
                name="password"
                minLength={12}
                type="password"
                autoComplete="current-password"
              />
            </label>
            {native && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => persist(e.currentTarget.checked)}
                  />{" "}
                  Remember me using Linux Secret Service
                </label>
                <p>
                  {remember
                    ? "A working system keyring is required."
                    : "Session only. Credentials are discarded when you close the app."}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      const client = nativeAccount(endpoint, true);
                      await client.restore();
                      await enter(client.api);
                    })
                  }
                >
                  Restore saved session
                </button>
              </>
            )}
            <label>
              <input name="acceptTerms" type="checkbox" /> Accept the{" "}
              <a href="https://movirune.sidalikharef.cc/terms" target="_blank" rel="noreferrer">Terms of Service</a> and{" "}
              <a href="https://movirune.sidalikharef.cc/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>
            </label>
            <div className="actions">
              <button disabled={busy} value="login">
                Sign in
              </button>
              <button disabled={busy} value="register">
                Register
              </button>
            </div>
          </form>
        </>
      ) : (
        <>
          <p>
            {store
              ? "Syncing " + identity.name
              : "Choose a profile to enable sync. Guest data stays separate."}
          </p>
          {session.profiles.map((profile) => (
            <form
              key={profile.id}
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                void perform(async () => {
                  if (profile.locked)
                    await session.api.unlock(
                      profile.id,
                      String(new FormData(form).get("pin")),
                    );
                  const next = new ProfileStore(
                    session.api,
                    session.account,
                    profile.id,
                  );
                  await next.start();
                  form.reset();
                  select({ session, store: next, name: profile.name });
                });
              }}
            >
              <div className="actions">
                <button disabled={busy || profile.id === store?.profile}>
                  Use {profile.name}
                </button>
                {profile.locked && (
                  <input
                    name="pin"
                    aria-label={"PIN for " + profile.name}
                    type="password"
                    inputMode="numeric"
                    required
                    pattern="[0-9]{4,10}"
                    placeholder="PIN"
                  />
                )}
              </div>
            </form>
          ))}
          {store && active && (
            <details key={active.id}>
              <summary>Manage {active.name}</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  const name = String(data.get("display")).trim();
                  const next = String(data.get("newPin"));
                  const remove = data.has("clear");
                  if (!name || (remove && next)) {
                    say("Enter a name and choose only one PIN action.");
                    return;
                  }
                  if (remove && !confirm("Remove the PIN from this profile?"))
                    return;
                  void perform(async () => {
                    const pin = remove ? "" : next || undefined;
                    await session.api.edit(active, name, pin);
                    const profiles = session.profiles.map((p) =>
                      p === active
                        ? {
                            ...p,
                            name,
                            locked: pin === undefined ? p.locked : !!pin,
                          }
                        : p,
                    );
                    select({ session: { ...session, profiles } });
                    say("Profile saved. Select it again to continue.");
                  });
                }}
              >
                <label>
                  Display name
                  <input
                    name="display"
                    defaultValue={active.name}
                    maxLength={60}
                    required
                  />
                </label>
                <label>
                  New profile PIN
                  <input
                    type="password"
                    name="newPin"
                    autoComplete="off"
                    inputMode="numeric"
                    pattern="[0-9]{4,10}"
                  />
                </label>
                <p>Use 4–10 digits. Leave blank to keep the current setting.</p>
                {active.locked && (
                  <label>
                    <input type="checkbox" name="clear" />
                    Remove PIN
                  </label>
                )}
                <button disabled={busy}>Save profile</button>
              </form>
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    !confirm(
                      "Permanently delete " +
                        active.name +
                        " and its watchlist, history, pending changes and add-ons?",
                    )
                  )
                    return;
                  void perform(async () => {
                    await session.api.remove(active.id);
                    select({
                      session: {
                        ...session,
                        profiles: session.profiles.filter((p) => p !== active),
                      },
                    });
                    try {
                      await store.forget();
                      say("Profile deleted.");
                    } catch {
                      say(
                        "Profile deleted. Clear browser site data to remove its local cache.",
                      );
                    }
                  });
                }}
              >
                Delete profile
              </button>
            </details>
          )}
          <details key="security">
            <summary>Account security</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const data = new FormData(form);
                const password = String(data.get("next"));
                if (password !== data.get("repeat")) {
                  say("New passwords must match.");
                  return;
                }
                if (
                  !confirm(
                    "Change your password and sign out on all devices? This removes cached profiles and unsent edits for this account on this device.",
                  )
                )
                  return;
                form.reset();
                void perform(async () => {
                  await session.api.password(
                    String(data.get("current")),
                    password,
                  );
                  await clearSession(
                    session,
                    "Password changed. Sign in again.",
                  );
                });
              }}
            >
              <label>
                Current password
                <input
                  required
                  type="password"
                  name="current"
                  autoComplete="current-password"
                />
              </label>
              <label>
                New password
                <input
                  required
                  minLength={12}
                  type="password"
                  name="next"
                  autoComplete="new-password"
                />
              </label>
              <label>
                Confirm password
                <input
                  required
                  minLength={12}
                  type="password"
                  name="repeat"
                  autoComplete="new-password"
                />
              </label>
              <button disabled={busy}>Change password</button>
            </form>
          </details>
          <h2>Device sessions</h2>
          <button
            disabled={busy}
            onClick={() =>
              void perform(async () => list(await session.api.sessions()))
            }
          >
            Show sessions
          </button>
          {devices.map((device) => (
            <p key={device.id}>
              {device.device} · expires{" "}
              {new Date(device.expires_at).toLocaleString()}{" "}
              {session.current === device.id ? (
                " · This device"
              ) : (
                <button
                  disabled={busy}
                  onClick={() => {
                    if (confirm("Revoke this session?"))
                      void perform(async () => {
                        await session.api.revoke(device.id);
                        list(await session.api.sessions());
                      });
                  }}
                >
                  Revoke session
                </button>
              )}
            </p>
          ))}
          <h2>Create a profile</h2>
          <form
            key="new-profile"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              void perform(async () => {
                const data = new FormData(form);
                await session.api.create(
                  String(data.get("name")),
                  String(data.get("pin")),
                );
                const profiles = await session.api.profiles();
                form.reset();
                select({ ...identity, session: { ...session, profiles } });
              });
            }}
          >
            <label>
              Profile name
              <input name="name" required maxLength={60} />
            </label>
            <label>
              Optional PIN
              <input
                name="pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]{4,10}"
              />
            </label>
            <button disabled={busy}>Create profile</button>
          </form>
          <div className="actions">
            {store && (
              <button onClick={() => select({ session })}>
                Switch to guest
              </button>
            )}
            {store && (
              <button
                onClick={() =>
                  void perform(async () => {
                    if (!confirm("Import guest watchlist and progress IDs into this profile? Files and paths stay on this device.")) return;
                    const guest = await loadGuest();
                    if (guest.error) throw Error("Guest storage unavailable");
                    await store.importGuest(guest);
                    select({ ...identity });
                    say("Guest data imported.");
                  })
                }
              >
                Import guest data
              </button>
            )}
            <button
              onClick={() =>
                void perform(async () => {
                  if (
                    !confirm(
                      "Sign out and clear cached profiles and unsent edits for this account on this device?",
                    )
                  )
                    return;
                  let message = "Signed out.";
                  try {
                    await session.api.logout();
                  } catch {
                    message =
                      "Signed out locally. Server revocation could not be confirmed.";
                  }
                  await clearSession(session, message);
                })
              }
            >
              Sign out
            </button>
          </div>
        </>
      )}
      <p role="status">{busy ? "Connecting…" : message}</p>
    </fieldset>
  );
}
