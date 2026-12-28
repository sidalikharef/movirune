import React, { useEffect, useState } from "react";
import type {
  Accounts,
  CommunityEntry,
  ManifestInfo,
} from "@movirune/api-client";

function Details({ info: m }: { info: ManifestInfo }) {
  return (
    <>
      <h3>
        {m.name} · {m.version}
      </h3>
      <p>{m.description}</p>
      <small>
        {m.author ? m.author + " · " : ""}
        Manifest v{m.manifestVersion ?? 1}
      </small>
      {m.homepage ? (
        <p>
          <a href={m.homepage} target="_blank" rel="noreferrer">
            Provider homepage
          </a>
        </p>
      ) : null}
      <p>
        {m.types.join(", ")} · {m.resources.join(", ")}
      </p>
      {m.permissions?.length ? (
        <p>Permissions declared: {m.permissions.join(", ")}</p>
      ) : null}
      {m.platforms?.length ? (
        <p>Platforms: {m.platforms.join(", ")}</p>
      ) : null}
      {m.configSchema?.length ? (
        <details>
          <summary>Configuration fields · {m.configSchema.length}</summary>
          {m.configSchema.map((field) => (
            <p key={field.key}>
              <b>{field.label}</b> · {field.type}
              {field.required ? " · required" : ""}
              {field.secret ? " · secret" : ""}
              {field.options?.length ? " · " + field.options.join(", ") : ""}
              {field.description ? " — " + field.description : ""}
            </p>
          ))}
        </details>
      ) : null}
      {m.catalogs?.map((c) => (
        <p key={c.type + c.id}>
          {c.type} · {c.name || c.id}
        </p>
      ))}
      {m.needsConfig && (
        <p>Requires configuration. Private settings are unavailable.</p>
      )}
    </>
  );
}
export function Community({ api, id }: { api: Accounts; id: string }) {
  const [titles, display] = useState<{ id: string; name: string }[]>();
  const [url, setURL] = useState("");
  const [preview, show] = useState<ManifestInfo>();
  const [entries, list] = useState<CommunityEntry[]>([]);
  // Disable input from first render so the initial list request cannot interrupt typing.
  const [busy, wait] = useState(true);
  const [message, say] = useState("");
  async function run(
    action:
      | "list"
      | "catalog"
      | "preview"
      | "install"
      | "enable"
      | "disable"
      | "remove"
      | "refresh",
    key?: string,
    shelf?: { id: string; type: string },
  ) {
    wait(true);
    say("");
    show(undefined);
    display(undefined);
    try {
      if (action === "catalog") {
        display(
          await api.community<{ id: string; name: string }[]>(id, {
            action,
            id: key,
            catalog: shelf?.id,
            type: shelf?.type,
          }),
        );
        return;
      }
      if (action === "preview") {
        show(await api.community<ManifestInfo>(id, { action, url }));
        return;
      }
      if (action !== "list")
        await api.community(id, {
          action,
          id: key,
          url: action === "install" ? url : undefined,
        });
      list(await api.community<CommunityEntry[]>(id, { action: "list" }));
    } catch {
      say(
        "Request failed. Check server approval, profile access and manifest availability.",
      );
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void run("list");
  }, [id, api]);
  return (
    <fieldset disabled={busy}>
      <legend>Community manifests</legend>
      <p>
        Use a public, server-approved HTTPS manifest only. Never enter
        credentials. Enable to browse declared catalogues. No streams or scripts
        run.
      </p>
      <label>
        Manifest URL{" "}
        <input
          type="url"
          value={url}
          onInput={(e) => {
            show(undefined);
            setURL(e.currentTarget.value);
          }}
        />
      </label>
      <button disabled={!url} onClick={() => void run("preview")}>
        Review manifest
      </button>
      {preview && (
        <article>
          <Details info={preview} />
          <button onClick={() => void run("install", preview.id)}>
            Install disabled
          </button>
        </article>
      )}
      <p role="status">{busy ? "Checking…" : message}</p>
      <button onClick={() => void run("list")}>Reload installations</button>
      {titles &&
        (titles.length ? (
          <ul>
            {titles.map((t) => (
              <li key={t.id}>{t.name}</li>
            ))}
          </ul>
        ) : (
          <p>Empty catalogue.</p>
        ))}
      {entries.map((e) => (
        <article key={e.origin}>
          <Details info={e.manifest} />
          {e.enabled &&
            e.manifest.catalogs?.map((c) => (
              <button
                key={c.type + c.id}
                onClick={() => void run("catalog", e.manifest.id, c)}
              >
                Browse {c.name || c.id} · {c.type}
              </button>
            ))}
          <p>
            {e.origin} · {e.enabled ? "Enabled" : "Disabled"} · Last checked{" "}
            {new Date(e.checked).toLocaleString()}
          </p>
          <button
            disabled={e.manifest.needsConfig && !e.enabled}
            onClick={() =>
              void run(e.enabled ? "disable" : "enable", e.manifest.id)
            }
          >
            {e.enabled ? "Disable" : "Enable"}
          </button>
          <button onClick={() => void run("refresh", e.manifest.id)}>
            Refresh and disable
          </button>
          <button onClick={() => void run("remove", e.manifest.id)}>
            Uninstall
          </button>
        </article>
      ))}
    </fieldset>
  );
}
