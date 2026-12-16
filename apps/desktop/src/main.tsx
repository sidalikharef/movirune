import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Brand, Details } from "@movirune/ui";
import { capabilities } from "@movirune/player";
import "./style.css";

const sections = {
  Home: "M3 10L12 3l9 7v11h-6v-7H9v7H3z",
  Library: "M4 4v16M9 4v16M14 4l6 16",
  "Add-ons": "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
  Settings: "M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zM13 14h4v6h-4z",
  Diagnostics: "M2 12h5l3-9 4 18 3-9h5",
};
type Section = keyof typeof sections;
function Diagnostics() {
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
      <p>WebView codec hints only. Native playback is unavailable.</p>
    </>
  );
}
function App() {
  const [section, show] = useState<Section>("Home");
  return (
    <>
      <aside>
        <Brand />
        <nav>
          {(Object.keys(sections) as Section[]).map((name) => (
            <button
              key={name}
              aria-current={name === section ? "page" : undefined}
              onClick={() => show(name)}
            >
              <svg
                width="21"
                height="21"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
                strokeLinecap="round"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d={sections[name]} />
              </svg>
              {name}
            </button>
          ))}
        </nav>
      </aside>
      <main>
        <small>Desktop</small>
        <h1>{section}</h1>
        {section === "Home" && (
          <>
            <article>
              <small>Welcome to Movirune</small>
              <h2>
                Your media.
                <br />
                Every screen.
              </h2>
              <button onClick={() => show("Diagnostics")}>
                Check device support →
              </button>
            </article>
            <h3>Your library</h3>
            <p>
              No media yet. Library imports are planned for a future version.
            </p>
          </>
        )}
        {section === "Library" && (
          <p>No media yet. Library imports are unavailable in this build.</p>
        )}
        {section === "Add-ons" && (
          <p>
            No add-ons installed. Provider installation is unavailable in this
            build.
          </p>
        )}
        {section === "Settings" && (
          <>
            <h3>Privacy</h3>
            <p>
              Movirune collects no analytics. Preferences are not yet
              configurable.
            </p>
          </>
        )}
        {section === "Diagnostics" && <Diagnostics />}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
