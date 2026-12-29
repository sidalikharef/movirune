// SPDX-License-Identifier: GPL-3.0-or-later
import { safeOrigin } from "./contracts.ts";

/** Source resolution and player diagnostics have independent capabilities.
 * This view model accepts only runtime flags and counts, never provider URLs,
 * credentials, title data or raw response bodies. */
export function describeSourceCapabilities({
  platform,
  nativePlayback,
  peerDiagnostic,
  mediaOrigin,
  explicitMediaOrigin,
}: {
  platform: string;
  nativePlayback: boolean;
  peerDiagnostic: boolean;
  mediaOrigin: string;
  explicitMediaOrigin: boolean;
}) {
  const native = (platform === "android" || platform === "ios") && nativePlayback;
  let validOrigin = false;
  try {
    safeOrigin(mediaOrigin);
    validOrigin = true;
  } catch {
    // Do not put the rejected value or raw parsing error into the UI.
  }
  if (native)
    return {
      native,
      title: platform === "ios" ? "Native iOS · verified MP4 preview" : "Native Android source resolver",
      description: platform === "ios"
        ? "This standalone build resolves eligible authorized provider results and verifies progressive self-contained H.264 MP4 through a private native range transport. Adaptive playlists, peer-source playback and other containers are not supported by this preview."
        : "This build can resolve eligible provider results through the native transport. Media still has to pass transport and format checks.",
      configuration: "Provider configuration is private to this device.",
      nextStep:
        "Check that your authorized provider serves this title and that any required device configuration is complete, then refresh.",
      peerDescription: peerDiagnostic
        ? "The separate peer diagnostic tests only our original on-device sample."
        : "The on-device peer diagnostic is not linked in this runtime.",
      peerDiagnostic,
    };

  const title =
    platform === "ios"
      ? "iPhone / iPad · direct MP4 preview"
      : platform === "android"
        ? "Android · limited preview runtime"
        : "Limited preview runtime";
  const configuration = !validOrigin
    ? "The trusted media origin for this build is missing or invalid. Ask the app operator to configure a bare HTTPS media origin."
    : explicitMediaOrigin
      ? "Only direct, non-redirecting HTTPS MP4 media on the operator-configured trusted media host is eligible."
      : "This build defaults to the trusted account host for direct MP4 media. A separate authorized media host requires an operator-configured build.";
  return {
    native,
    title,
    description:
      "This runtime uses the account service’s normalized source list, not the native provider resolver. Only explicitly authorized direct HTTPS MP4 media is supported here; BitTorrent, adaptive playlists and provider-specific headers are not supported.",
    configuration,
    nextStep:
      platform === "ios"
        ? "Use an authorized non-redirecting HTTPS MP4 on the trusted media host. This runtime lacks the native iOS MP4 bridge; a compatible standalone build is required for that resolver. Refreshing cannot add a missing transport."
        : "Use an authorized non-redirecting HTTPS MP4 on the trusted media host, or the supported standalone Android build for eligible authorized media. Refreshing cannot add a missing transport.",
    peerDescription: peerDiagnostic
      ? "The linked peer diagnostic tests only our original on-device sample; it does not enable real-title provider playback."
      : "The native peer diagnostic is not included in this runtime. Expo Go cannot load the custom native module; a standalone build is needed for that local test.",
    peerDiagnostic,
  };
}
export type SourceCapabilities = ReturnType<typeof describeSourceCapabilities>;

/** Call only after a successful source lookup with no playable result.
 * Zero normalized rows are not proof that the original provider returned none. */
export function emptySourceState(
  capability: SourceCapabilities,
  { enabled, unavailable }: { enabled: number; unavailable: number },
) {
  if (enabled === 0)
    return {
      title: "No streaming provider enabled",
      description:
        "Enable a provider that you are authorized to use for this adult profile on desktop, then refresh. An enabled provider is not a guarantee that this device can play its results.",
    };
  if (unavailable > 0)
    return {
      title: "No compatible sources in this response",
      description:
        "Results were returned but cannot be played on this device. See the unavailable results below for the reasons.",
    };
  return {
    title: "No compatible sources returned",
    description: capability.native
      ? "The native resolver did not find a playable result for this title."
      : "The account service returned no rows this runtime can show. Unsupported transports can be absent from its normalized list, so this does not prove that the provider has no results.",
  };
}
