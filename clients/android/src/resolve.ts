// SPDX-License-Identifier: GPL-3.0-or-later
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import { fetchStreams } from "./nativePeer";
import {
  installations,
  providerSources,
  resourceURL,
  type Installation,
  type MobileSource,
  type StreamQuery,
} from "./sources";

export type ProviderSettings = {
  name: string;
  key: string;
  configured: boolean;
  addon: Installation;
  query: StreamQuery;
};
export async function configure(settings: ProviderSettings, raw: string) {
  const value = raw.trim();
  if (!value) {
    await SecureStore.deleteItemAsync(settings.key);
    return;
  }
  resourceURL(
    settings.addon,
    value,
    settings.query.type,
    settings.addon.ids[0]!,
  );
  await SecureStore.setItemAsync(settings.key, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function resolveProfile(
  raw: unknown,
  scope: string,
  query: StreamQuery,
  signal: AbortSignal,
  platform: "android" | "ios" = "android",
) {
  const settings: ProviderSettings[] = [],
    sources: MobileSource[] = [];
  for (const addon of installations(raw, query, false, platform)) {
    if (signal.aborted) break;
    const unavailable = (reason: string) =>
      sources.push({
        key: addon.id + "-reason",
        name: addon.name,
        provider: addon.name,
        detail: "",
        reason,
      });
    if (addon.reason) {
      unavailable(addon.reason);
      continue;
    }
    const key =
      "movirune.provider." +
      (await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        JSON.stringify([scope, addon.id, addon.origin]),
      ));
    let override: string | null;
    try {
      override = await SecureStore.getItemAsync(key);
    } catch {
      unavailable("Cannot unlock this device’s provider configuration.");
      continue;
    }
    settings.push({
      key,
      name: addon.name,
      addon,
      query,
      configured: !!override,
    });
    if (addon.needsConfig && !override) {
      unavailable(
        "Enter a configured manifest for this provider on this device.",
      );
      continue;
    }
    let found: MobileSource[] = [],
      failed = false;
    for (const id of addon.ids) {
      if (signal.aborted) break;
      try {
        const streams = await fetchStreams(
          resourceURL(addon, override, query.type, id),
        );
        const rows = providerSources(streams, addon, false, platform);
        if (rows.length) found = rows;
        if (rows.some((row) => row.play)) break;
      } catch {
        failed = true;
      }
    }
    if (found.length) sources.push(...found);
    else
      unavailable(
        failed
          ? "The add-on could not return a valid HTTPS stream list. Check its configuration and access."
          : "The add-on returned no streams for this title.",
      );
  }
  return { sources, settings };
}
