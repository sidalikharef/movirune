import { Community } from "./Community";
import React, { useEffect, useState } from "react";
import type { Accounts, Installation, SeriesInfo } from "@movirune/api-client";

export function Addons({
  api,
  id,
  name,
}: {
  api: Accounts;
  id: string;
  name?: string;
}) {
  const [state, set] = useState<Installation>();
  const [rows, show] = useState<SeriesInfo[]>();
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  async function run(work: () => Promise<void>) {
    wait(true);
    say("");
    show(undefined);
    try {
      await work();
    } catch {
      say(
        "Request failed. Check your connection or unlock the profile and try again.",
      );
    } finally {
      wait(false);
    }
  }
  const load = () => run(async () => set(await api.installation(id)));
  useEffect(() => {
    void load();
  }, [api, id]);
  function change(value: boolean | null) {
    void run(async () => set(await api.configure(id, value)));
  }
  return (
    <section className="provider">
      <small>Metadata · {name}</small>
      <h2>TVmaze series search</h2>
      <p>
        Movirune connector v1 · Sends submitted search terms through your
        account server to TVmaze. No automatic requests for artwork or streams.
        Results are unfiltered.
      </p>
      <fieldset disabled={busy}>
        {!state ? (
          <button onClick={() => void load()}>Reload add-ons</button>
        ) : !state.installed ? (
          <button onClick={() => change(true)}>
            Install and enable TVmaze
          </button>
        ) : (
          <div className="actions">
            <button onClick={() => change(!state.enabled)}>
              {state.enabled ? "Disable" : "Enable"}
            </button>
            <button
              onClick={() => {
                if (confirm("Remove TVmaze from this profile?")) change(null);
              }}
            >
              Uninstall
            </button>
          </div>
        )}
        {state?.enabled && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const q = String(new FormData(e.currentTarget).get("q")).trim();
              if (q) void run(async () => show(await api.findSeries(id, q)));
            }}
          >
            <label>
              Series title
              <input required maxLength={100} name="q" type="search" />
            </label>
            <button>Search TVmaze</button>
          </form>
        )}
      </fieldset>
      <p role="status">
        {busy
          ? "Connecting…"
          : message || (rows?.length === 0 ? "No series found." : "")}
      </p>
      <p>
        Series data from{" "}
        <a href="https://www.tvmaze.com/" target="_blank" rel="noreferrer">
          TVmaze
        </a>{" "}
        ·{" "}
        <a
          href="https://creativecommons.org/licenses/by-sa/4.0/"
          target="_blank"
          rel="noreferrer"
        >
          CC BY-SA
        </a>
        . Metadata only.
      </p>
      {rows?.map((row) => (
        <article key={row.id}>
          <h3>{row.name}</h3>
          <p>
            {[row.premiered, row.language, ...row.genres]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </article>
      ))}
      <Community api={api} id={id} key={id} />
    </section>
  );
}
