import { invoke } from "@tauri-apps/api/core";
import { Accounts, AccountError } from "@movirune/api-client";

// One opaque generation per authenticated session. Old requests cannot run
// with a later account's credentials.
export function nativeAccount(origin: string, remember: boolean) {
  let generation = 0;
  async function request(
    path: string,
    body: unknown,
    method: string,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    try {
      const result = await invoke<unknown>("account_request", {
        method,
        path,
        body: body ?? null,
        generation,
        remember,
      });
      signal?.throwIfAborted();
      if (["login", "register", "restore"].includes(path)) {
        generation = (result as { generation: number }).generation;
      }
      return result;
    } catch (error) {
      if (typeof error === "number") throw new AccountError(error);
      if (error && typeof error === "object") {
        const value = error as { status?: unknown; code?: unknown };
        if (typeof value.status === "number") {
          throw new AccountError(value.status, typeof value.code === "string" ? value.code : undefined);
        }
      }
      throw error;
    }
  }
  const api = new Accounts(origin, request);
  return { api, restore: () => request("restore", null, "POST") };
}
