import React, { useState } from "react";
import {
  Accounts,
  AccountError,
  type Profile,
  type DeviceSession,
} from "@movirune/api-client";
import { isTauri } from "@tauri-apps/api/core";
import { ProfileStore } from "./local";

const endpoint =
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
  const [devices, list] = useState<DeviceSession[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, say] = useState("");
  if (isTauri() || !endpoint)
    return (
      <p>
        Guest mode. Optional sign-in is available on the configured browser
        client. Native secure sign-in is pending.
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
  async function authenticate(
    form: HTMLFormElement,
    action: "login" | "register",
  ) {
    const data = new FormData(form);
    const api = new Accounts(endpoint);
    await api.signIn(
      action,
      String(data.get("email")),
      String(data.get("password")),
    );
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
            activity. Browser sessions last until reload or sign-out.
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
            <button
              onClick={() =>
                void perform(async () => {
                  try {
                    await session.api.logout();
                  } finally {
                    list([]);
                    select({});
                  }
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
