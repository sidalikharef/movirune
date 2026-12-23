import { Community } from "./Community";
import React, { useEffect, useState } from "react";
import type { Accounts, Installation, ProviderRegistry, ProviderState, SeriesInfo } from "@movirune/api-client";

const categoryLabels: Record<string, string> = {
  movies: "Movies",
  tv: "Television shows",
  anime: "Anime",
  sports: "Sports",
  documentaries: "Documentaries",
  kids: "Kids and family",
  international: "International entertainment",
  personal: "Personal media",
};

export function Addons({
  api,
  id,
  name,
}: {
  api: Accounts;
  id: string;
  name?: string;
}) {
  const [registry, setRegistry] = useState<ProviderRegistry>();
  const [state, set] = useState<Installation>();
  const [rows, show] = useState<SeriesInfo[]>();
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  async function run(work: () => Promise<void>) {
    wait(true);
    say("");
    try {
      await work();
    } catch {
      say("Request failed. Check your connection or unlock the profile and try again.");
    } finally {
      wait(false);
    }
  }
  const load = () =>
    run(async () => {
      const [r, tv] = await Promise.all([api.providerRegistry(id), api.installation(id)]);
      setRegistry(r);
      set(tv);
    });
  useEffect(() => {
    void load();
  }, [api, id]);
  async function setProvider(provider: ProviderState, patch: { enabled?: boolean; removed?: boolean }) {
    await run(async () => {
      await api.setProvider(id, provider.id, patch);
      await load();
    });
  }
  function change(value: boolean | null) {
    void run(async () => {
      await api.configure(id, value);
      await load();
    });
  }
  const providers = registry?.providers ?? [];
  const grouped = (registry?.categories ?? Object.keys(categoryLabels).map((id) => ({ id, label: categoryLabels[id] })))
    .map((c) => ({
      ...c,
      items: providers.filter((p) => p.category === c.id || p.categories?.includes(c.id)),
    }))
    .filter((c) => c.items.length > 0 || ["movies", "tv", "anime", "sports", "documentaries", "kids", "international", "personal"].includes(c.id));

  return (
    <section className="provider">
      <small>Providers · {name}</small>
      <h2>Entertainment providers</h2>
      <p>
        Default providers are installed automatically for every profile. You can disable or remove built-in providers without affecting other profiles.
        Community manifests remain explicit, reviewed, and disabled by default.
      </p>
      <fieldset disabled={busy}>
        <button onClick={() => void load()}>Reload providers</button>
        {!registry ? <p role="status">Loading providers…</p> : grouped.map((group) => (
          <section key={group.id} className="provider-group">
            <h3>{group.label}</h3>
            {group.items.length === 0 ? <p className="muted">No provider installed for this category yet.</p> : group.items.map((p) => (
              <article key={p.id} className="provider-row">
                <div>
                  <strong>{p.name}</strong>
                  <p>{p.description}</p>
                  <small>{p.builtin ? "Built-in" : "Community"} · v{p.version} · {p.installed ? (p.enabled ? "Enabled" : "Disabled") : "Removed"}{p.kind === "metadata" ? " · metadata" : p.kind === "library" ? " · local library" : ""}</small>
                </div>
                <div className="actions">
                  {p.installed ? (
                    <>
                      <button onClick={() => void setProvider(p, { enabled: !p.enabled })}>{p.enabled ? "Disable" : "Enable"}</button>
                      <button onClick={() => { if (confirm(`Remove ${p.name} from this profile?`)) void setProvider(p, { removed: true }); }}>Remove</button>
                    </>
                  ) : (
                    <button onClick={() => void setProvider(p, { removed: false, enabled: true })}>Restore</button>
                  )}
                </div>
              </article>
            ))}
          </section>
        ))}
      </fieldset>

      <h2>TVmaze series search</h2>
      <p>
        TVmaze connector v1 · Sends submitted search terms through your account server to TVmaze. No automatic requests for artwork or streams.
        Results are unfiltered.
      </p>
      <fieldset disabled={busy}>
        {!state ? (
          <button onClick={() => void load()}>Reload add-ons</button>
        ) : !state.installed ? (
          <button onClick={() => change(true)}>Install and enable TVmaze</button>
        ) : (
          <div className="actions">
            <button onClick={() => change(!state.enabled)}>{state.enabled ? "Disable" : "Enable"}</button>
            <button onClick={() => { if (confirm("Remove TVmaze from this profile?")) change(null); }}>Uninstall</button>
          </div>
        )}
        {state?.enabled && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const q = String(new FormData(e.currentTarget).get("q")).trim();
              show(undefined);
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
      <p role="status">{busy ? "Connecting…" : message || (rows?.length === 0 ? "No series found." : "")}</p>
      <p>
        Series data from <a href="https://www.tvmaze.com/" target="_blank" rel="noreferrer">TVmaze</a> ·{" "}
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA</a>. Metadata only.
      </p>
      {rows?.map((row) => (
        <article key={row.id}>
          <h3>{row.name}</h3>
          <p>{[row.premiered, row.language, ...row.genres].filter(Boolean).join(" · ")}</p>
        </article>
      ))}
      <Community api={api} id={id} key={id} />
    </section>
  );
}
