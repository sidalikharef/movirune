// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { requireNativeViewManager } from "expo-modules-core";
import * as Crypto from "expo-crypto";
import { openPlayback, stopPlayback, playbackAvailable } from "./nativePeer";
import type { PlaybackTarget, Progress } from "./contracts";
import type { Transport } from "./sources";
import { LoadingState } from "./AuthScreens";

type Event = {
  error?: string;
  confirmed?: boolean;
  loading: boolean;
  position: number;
  duration: number;
  ended: boolean;
};
const NativeView = playbackAvailable
  ? requireNativeViewManager<{
      style: ViewStyle;
      source: string;
      resumeAt: number;
      paused: boolean;
      onPlayback: (e: { nativeEvent: Event }) => void;
    }>("MoviruneTransport")
  : null;
function failure(code: string) {
  if (Platform.OS === "ios")
    return "The verified iOS MP4 player could not open or decode this source.";
  if (code.includes("DECOD") || code.includes("FORMAT"))
    return "Android could not decode this video or audio format.";
  if (code.includes("PARSING"))
    return "Media3 could not read this container or playlist.";
  if (code.includes("DRM")) return "This source requires a DRM license.";
  return "Playback stopped while reading media. Retry or choose a different source.";
}
type Props = {
  target: PlaybackTarget;
  play: Transport;
  save: (progress: Progress, key: string, base: number) => Promise<unknown>;
  changeSource: (progress?: Progress) => void;
  close: () => void;
};
export function NativePlayback({
  target,
  play,
  save,
  changeSource,
  close,
}: Props) {
  const [uri, setUri] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [buffering, setBuffering] = useState(true),
    [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<Progress | undefined>();
  const latest = useRef<Progress | undefined>(undefined);
  const pending = useRef<{ progress: Progress; key: string } | null>(null),
    lock = useRef(false);
  const resume = useRef(
    target.progress?.completed ? 0 : (target.progress?.position ?? 0),
  );
  useEffect(() => {
    let live = true;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background" && live) {
        live = false;
        stopPlayback();
        setUri("");
        setError("Playback paused in the background. Reopen to continue.");
      }
    });
    void openPlayback(play)
      .then((url) => {
        if (live) setUri(url);
      })
      .catch((e) => {
        if (live)
          setError(
            e instanceof Error && !("code" in e)
              ? e.message
              : "The native player could not start.",
          );
      });
    return () => {
      live = false;
      sub.remove();
      stopPlayback();
    };
  }, [play, attempt]);
  function report(event: Event) {
    if (event.error) {
      setError(failure(event.error));
      setUri("");
      stopPlayback();
      return;
    }
    setBuffering(event.loading);
    if (
      Number.isFinite(event.duration) &&
      Number.isFinite(event.position) &&
      event.duration > 0 &&
      event.position >= 0 &&
      (Platform.OS !== "ios" || event.confirmed === true)
    ) {
      const value = {
        position: Math.min(event.position, event.duration),
        duration: event.duration,
        completed: event.ended || event.position >= event.duration - 2,
        ...(target.series ? { series: target.series } : {}),
      };
      latest.current = value;
      setProgress(value);
    }
  }
  async function saveClose() {
    if (lock.current || target.base === undefined || !latest.current) return;
    lock.current = true;
    setBusy(true);
    pending.current ??= { progress: latest.current, key: Crypto.randomUUID() };
    try {
      await save(pending.current.progress, pending.current.key, target.base);
      close();
    } catch {
      setError(
        "Progress was not confirmed. Retry saving or reopen the title to refresh its history.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function retry() {
    resume.current = latest.current?.position ?? resume.current;
    setError("");
    setUri("");
    setBuffering(true);
    setAttempt((n) => n + 1);
  }
  const action = (title: string, fn: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={busy || disabled}
      onPress={fn}
      style={{
        padding: 16,
        borderRadius: 14,
        backgroundColor: "#262335",
        opacity: busy || disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: "white", textAlign: "center", fontWeight: "700" }}>
        {title}
      </Text>
    </Pressable>
  );
  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 14 }}>
      <Text style={{ color: "white", fontWeight: "800", fontSize: 24 }}>
        {target.title}
      </Text>
      {!!uri && NativeView && (
        <View
          style={{
            backgroundColor: "black",
            width: "100%",
            aspectRatio: 16 / 9,
          }}
        >
          <NativeView
            style={{ width: "100%", height: "100%" }}
            source={uri}
            resumeAt={resume.current}
            paused={busy || !!pending.current}
            onPlayback={(e) => report(e.nativeEvent)}
          />
        </View>
      )}
      {!error && buffering && (
        <LoadingState
          message={
            uri
              ? "Buffering…"
              : play.kind === "torrent"
                ? "Finding peers and verifying media…"
                : "Opening secure stream…"
          }
        />
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: "#fda4af" }}>
          {error}
        </Text>
      )}
      {!!error && !pending.current && action("Retry playback", retry)}
      {target.base === undefined ? (
        <Text style={{ color: "#a8a6b8" }}>Watch history is unavailable.</Text>
      ) : (
        action(
          busy ? "Saving…" : "Save progress & close",
          () => void saveClose(),
          !progress,
        )
      )}
      {action("Change source", () => changeSource(latest.current))}
      {action("Close without saving", close)}
    </ScrollView>
  );
}
