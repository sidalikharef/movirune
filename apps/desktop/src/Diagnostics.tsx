import React, { useState, useEffect } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Details } from "@movirune/ui";
import { capabilities } from "@movirune/player";
export function Diagnostics() {
  const [system, setSystem] = useState<Record<string, string>>({
    Runtime: "Browser preview",
  });
  useEffect(() => {
    if (isTauri())
      invoke<{ version: string; os: string; arch: string }>("diagnostics")
        .then(({ version, os, arch }) =>
          setSystem({
            Version: version,
            "Operating system": os,
            Architecture: arch,
          }),
        )
        .catch(() => setSystem({ Runtime: "Diagnostics unavailable" }));
  }, []);
  return (
    <>
      <Details
        values={{ ...system, ...capabilities(document.createElement("video")) }}
      />
      <p>WebView codec hints only. Embedded playback is pending.</p>
    </>
  );
}

export function Library() {
  const [linux, available] = useState(false);
  const [busy, playing] = useState(false);
  const [status, say] = useState("");
  useEffect(() => {
    if (isTauri())
      void invoke<{ os: string }>("diagnostics")
        .then((d) => available(d.os === "linux"))
        .catch(() => say("System information unavailable."));
  }, []);
  async function pick() {
    playing(true);
    say("Close the picker or player to return.");
    try {
      say(
        (await invoke<boolean>("local_mp4"))
          ? "Player closed."
          : "Selection cancelled.",
      );
    } catch {
      say(
        "Unable to play. Check that mpv and Zenity are installed and choose a valid local MP4.",
      );
    } finally {
      playing(false);
    }
  }
  return (
    <>
      <h2>Local playback</h2>
      <p>
        Open an authorized MP4 in a separate mpv window on Linux. Playback stays
        on this computer and does not update account history.
      </p>
      {linux ? (
        <button disabled={busy} onClick={() => void pick()}>
          Open local MP4
        </button>
      ) : (
        <p>Requires the Linux desktop app.</p>
      )}
      <p role="status">{status}</p>
    </>
  );
}
