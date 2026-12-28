import { resume } from "./resume";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Brand, Details } from "@movirune/ui";
import { capabilities, samples } from "@movirune/player";
import { action, move } from "@movirune/tv-navigation";
import "./style.css";

const options = ["MP4", "HLS", "Diagnostics"] as const;
type Screen = (typeof options)[number];
export function Diagnostics({ onExit }: { onExit?: () => void }) {
  const [screen, setScreen] = useState<Screen | null>(null);
  const [status, setStatus] = useState("");
  const selected = useRef(0);
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (video.current && screen && screen !== "Diagnostics")
      return resume(video.current, screen);
  }, [screen]);
  function toggle() {
    const player = video.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    const request = player.play();
    if (request)
      request.catch(() => {
        if (video.current === player)
          setStatus("Playback failed. Check the test file and codec support.");
      });
  }
  useLayoutEffect(() => {
    // Bind before paint so rapid remote events cannot use the previous screen.
    const buttons = controls.current!.getElementsByTagName("button");
    buttons[screen ? 0 : selected.current].focus();
    function handle(event: KeyboardEvent) {
      const key = action(event.key, event.keyCode);
      if (key === "Back" && !screen) {
        if (onExit) {
          event.preventDefault();
          onExit();
        }
        return;
      } else if (key === "Back" && screen) {
        setScreen(null);
      } else if (key === "Enter") {
        if (!event.repeat) buttons[screen ? 0 : selected.current].click();
      } else if (key.indexOf("Arrow") === 0 && !screen) {
        selected.current = move(selected.current, key, buttons.length);
        buttons[selected.current].focus();
      } else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [screen, onExit]);
  return (
    <main>
      <Brand />
      <h1>{screen ?? "Playback test"}</h1>
      {!screen && (
        <p>
          Choose an authorized test file on this host. Use the arrows and Enter
          to select, Back to return.
        </p>
      )}
      {screen === "Diagnostics" && (
        <>
          <Details
            values={{
              Display: window.screen.width + " × " + window.screen.height,
              ...capabilities(document.createElement("video")),
            }}
          />
          <p>{navigator.userAgent}</p>
        </>
      )}
      {screen && screen !== "Diagnostics" && (
        <>
          <video
            ref={video}
            src={samples[screen]}
            autoPlay
            playsInline
            onPlaying={() => setStatus("Playing")}
            onPause={() => setStatus("Paused")}
            onEnded={() => setStatus("Finished")}
            onError={() =>
              setStatus(
                "Cannot load " +
                  samples[screen] +
                  ". Check the file and device support.",
              )
            }
          />
          <p role="status">{status}</p>
        </>
      )}
      <div ref={controls}>
        {!screen ? (
          options.map((name, i) => (
            <button
              key={name}
              onFocus={() => {
                selected.current = i;
              }}
              onClick={() => {
                selected.current = i;
                setStatus("Press Enter to play");
                setScreen(name);
              }}
            >
              {name}
            </button>
          ))
        ) : (
          <button
            onClick={screen === "Diagnostics" ? () => setScreen(null) : toggle}
          >
            {screen === "Diagnostics" ? "Back" : "Play / Pause"}
          </button>
        )}
      </div>
      {screen && screen !== "Diagnostics" && (
        <p>Press Back to exit the player.</p>
      )}
    </main>
  );
}
