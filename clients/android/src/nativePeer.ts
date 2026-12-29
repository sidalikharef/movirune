// SPDX-License-Identifier: GPL-3.0-or-later
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { peerCapability, playbackCapability } from "./peerCapability";
type NativePeer = {
  playbackCapability?: () => string;
  startPlayback?: (
    kind: string,
    target: string,
    index: number,
  ) => Promise<string>;
  stopPlayback?: () => void;
  fetchProvider?: (url: string) => Promise<string>;
  startDiagnostic?: () => Promise<string>;
  stopDiagnostic?: () => Promise<void>;
};
const native = requireOptionalNativeModule<NativePeer>("MoviruneTransport");
export const peerAvailable = !!native?.startDiagnostic && !!native.stopDiagnostic;
let sequence: Promise<void> = Promise.resolve();
// Serialize lifecycle calls so a previous screen cannot cancel a new session.
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = sequence.then(fn, fn);
  sequence = next.then(
    () => {},
    () => {},
  );
  return next;
}
export function openPeerDiagnostic() {
  let closed = false;
  const ready = enqueue(async () => {
    if (!native?.startDiagnostic || !native.stopDiagnostic)
      throw new Error(
        "Native peer test requires the supported standalone Android build.",
      );
    if (closed) throw new Error("Peer test canceled.");
    try {
      const url = peerCapability(await native.startDiagnostic());
      if (closed) throw new Error("Peer test canceled.");
      return url;
    } catch (e) {
      await native.stopDiagnostic().catch(() => {});
      throw e;
    }
  });
  return {
    ready,
    close: () => {
      if (closed) return;
      closed = true;
      void enqueue(async () => {
        await native?.stopDiagnostic?.().catch(() => {});
      });
    },
  };
}

import type { Transport } from "./sources";
function hasNativePlayback() {
  if (!native?.startPlayback || !native.fetchProvider || !native.stopPlayback)
    return false;
  if (Platform.OS === "android") return true;
  if (Platform.OS !== "ios") return false;
  try {
    return native.playbackCapability?.() === "ios-https-mp4-v1";
  } catch {
    return false;
  }
}
export const playbackAvailable = hasNativePlayback();

export async function fetchStreams(url: string) {
  const body = await native?.fetchProvider?.(url);
  if (!body) throw Error("Provider unavailable");
  return JSON.parse(body).streams as unknown;
}
const errors: Record<string, string> = {
  storage: "The torrent exceeds available private storage or the 8 GiB limit.",
  index: "This torrent needs a valid video file index for this episode.",
  metadata: "Torrent metadata is unavailable, private or invalid.",
  discovery: "No reachable public IPv4 peers found through DHT.",
  buffer: "No verified media arrived from peers.",
  container: "Unsupported media container.",
  cancelled: "Opening the source was canceled.",
  session: "The native playback session is unavailable.",
  https:
    Platform.OS === "ios"
      ? "Cannot verify this MP4. Check authorized access, link expiry, TLS, byte ranges, and supported self-contained H.264 format."
      : "Cannot verify this stream. Check access, link expiry, TLS and server range support.",
  "Peer media startup timed out":
    "Timed out waiting for verified media from peers.",
};
export async function openPlayback(play: Transport) {
  if (!playbackAvailable || (Platform.OS === "ios" && play.kind !== "https"))
    throw Error("This runtime does not support this source transport.");
  const result = await native?.startPlayback?.(
    play.kind,
    play.target,
    play.kind === "torrent" ? play.index : -1,
  );
  if (!result) throw Error("Native playback unavailable.");
  if (Object.hasOwn(errors, result)) throw Error(errors[result]);
  return playbackCapability(result);
}
export function stopPlayback() {
  native?.stopPlayback?.();
}
