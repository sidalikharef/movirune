import React, { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Details } from "@movirune/ui";
import { capabilities } from "@movirune/player";

export { Library } from "./Library";

const capabilityLabels: Record<string, string> = {
  local_media: "Local media",
  progressive_https: "Progressive HTTPS",
  hls: "HLS",
  dash: "DASH",
  seeking: "Seeking",
  audio_tracks: "Audio tracks",
  subtitle_tracks: "Subtitle tracks",
  external_subtitles: "External subtitles",
  speed: "Playback speed",
  aspect_ratio: "Aspect ratio",
  hwdec_auto_safe: "Hardware decoding (auto-safe)",
  hwdec_software: "Software decoding",
  fullscreen: "Fullscreen",
  chapters: "Chapter navigation",
  picture_in_picture: "Picture-in-picture",
  hdr_metadata: "HDR metadata reporting",
  wayland_embedded: "Native Wayland embedding",
};

export function Diagnostics() {
  const [system, setSystem] = useState<Record<string, string>>({
    Runtime: "Browser preview",
  });
  const [engine, setEngine] = useState<Record<string, string>>();
  useEffect(() => {
    if (!isTauri()) return;
    invoke<{
      version?: string;
      os?: string;
      arch?: string;
      session?: string;
      renderer?: string;
      graphics_compat?: string;
    }>("diagnostics")
      .then(({ version, os, arch, session, renderer, graphics_compat }) =>
        setSystem((current) => ({
          ...current,
          ...(version ? { Version: version } : {}),
          ...(os ? { "Operating system": os } : { Runtime: "Diagnostics unavailable" }),
          ...(arch ? { Architecture: arch } : {}),
          ...(session ? { "Desktop session": session } : {}),
          ...(renderer ? { "Rendering adapter": renderer } : {}),
          ...(graphics_compat ? { "Graphics compatibility": graphics_compat } : {}),
        })),
      )
      .catch(() => setSystem({ Runtime: "Diagnostics unavailable" }));
    invoke<string>("account_environment_command")
      .then((environment) =>
        invoke<string>("account_origin")
          .then((origin) =>
            setSystem((current) => ({
              ...current,
              "Account environment": environment,
              "Account service": origin,
            })),
          )
          .catch(() =>
            setSystem((current) => ({
              ...current,
              "Account environment": environment,
              "Account service": "Not configured",
            })),
          ),
      )
      .catch(() => undefined);
    invoke<Record<string, boolean>>("playback_capabilities")
      .then((caps) =>
        setEngine(
          Object.keys(caps).reduce<Record<string, string>>((result, key) => {
            result[capabilityLabels[key] ?? key] = caps[key] ? "Available" : "Unavailable";
            return result;
          }, {}),
        ),
      )
      .catch(() => setEngine({ "Engine capabilities": "Unavailable" }));
  }, []);
  useEffect(() => {
    if (isTauri()) return;
    const configured = import.meta.env.VITE_MOVIRUNE_API;
    if (configured)
      setSystem((current) => ({
        ...current,
        "Account environment": "browser",
        "Account service": configured,
      }));
  }, []);
  return (
    <>
      <Details
        values={{ ...system, ...capabilities(document.createElement("video")) }}
      />
      <p>WebView codec hints only. Linux Library reports the active mpv backend.</p>
      {engine ? (
        <>
          <h2>Playback engine</h2>
          <Details values={engine} />
        </>
      ) : null}
    </>
  );
}
