import type {
  Browse,
  Profile,
  Results,
  ResolvedSource,
  MediaRecord,
} from "../../../packages/api-client/accounts";

export type { Browse, Profile, Results, ResolvedSource, MediaRecord };
type Tokens = { access: string; refresh: string };
export class TVError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function trustedOrigin(value: string): string {
  const url = new URL(value);
  if (
    value !== url.origin ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      ))
  )
    throw new Error("Invalid API origin");
  return value;
}
export function approvedVideo(
  source: ResolvedSource,
  origin: string,
): string | undefined {
  if (
    !origin ||
    source.kind !== "https" ||
    (source.transport && source.transport !== "progressive") ||
    !source.url
  )
    return;
  try {
    const u = new URL(source.url);
    if (
      u.origin !== trustedOrigin(origin) ||
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.hash ||
      !/\.mp4$/i.test(u.pathname)
    )
      return;
    return u.href;
  } catch {
    return;
  }
}
export function artwork(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const u = new URL(value);
    if (u.origin === "https://image.tmdb.org" && !u.username && !u.password)
      return u.href;
  } catch {
    /* invalid artwork */
  }
}
export class TVAccounts {
  private tokens?: Tokens;
  private generation = 0;
  constructor(readonly origin: string) {
    trustedOrigin(origin);
  }
  clear() {
    this.generation++;
    this.tokens = undefined;
  }
  private async request<T>(
    path: string,
    body?: unknown,
    retry = true,
  ): Promise<T> {
    const generation = this.generation;
    const pair = this.tokens;
    // Chrome 53 has fetch but lacks AbortSignal.timeout/any.
    let timer = 0;
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(
        () => reject(new TVError(0, "Request timed out. Try again.")),
        12000,
      );
    });
    try {
      const response = await Promise.race([
        fetch(this.origin + "/v1/" + path, {
          method: body === undefined ? "GET" : "POST",
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          headers: {
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
            ...(pair ? { Authorization: "Bearer " + pair.access } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        timeout,
      ]);
      if (generation !== this.generation)
        throw new TVError(401, "Session ended.");
      if (
        response.status === 401 &&
        pair &&
        retry &&
        !path.endsWith("/unlock") &&
        path !== "logout"
      ) {
        try {
          this.tokens = await this.request<Tokens>(
            "refresh",
            { refresh: pair.refresh },
            false,
          );
          if (generation !== this.generation)
            throw new TVError(401, "Session ended.");
          return this.request<T>(path, body, false);
        } catch {
          this.clear();
          throw new TVError(401, "Session expired. Please sign in again.");
        }
      }
      if (!response.ok)
        throw new TVError(
          response.status,
          response.status === 401
            ? "Sign-in or PIN not accepted."
            : response.status === 403
              ? "Unavailable for this profile or test origin."
              : response.status === 429
                ? "Too many requests. Wait and try again."
                : "Request unavailable. Try again.",
        );
      const raw = await Promise.race([response.text(), timeout]);
      if (generation !== this.generation)
        throw new TVError(401, "Session ended.");
      return (raw ? JSON.parse(raw) : undefined) as T;
    } finally {
      window.clearTimeout(timer);
    }
  }
  async signIn(email: string, password: string) {
    this.clear();
    const tokens = await this.request<Tokens>(
      "login",
      { email, password, device: "VIDAA TV" },
      false,
    );
    if (
      !tokens ||
      typeof tokens.access !== "string" ||
      typeof tokens.refresh !== "string"
    )
      throw new Error("Invalid session response.");
    this.tokens = tokens;
  }
  async logout() {
    const pending = this.request("logout", {}, false);
    this.clear();
    await pending.catch(() => undefined);
  }
  profiles() {
    return this.request<Profile[]>("profiles");
  }
  unlock(id: string, pin: string) {
    return this.request(
      "profiles/" + encodeURIComponent(id) + "/unlock",
      { pin },
      false,
    );
  }
  discovery(id: string, request: Browse) {
    return this.request<Results>(
      "profiles/" + encodeURIComponent(id) + "/discovery",
      request,
    );
  }
  streams(id: string, type: "movie" | "series", item: string) {
    return this.request<ResolvedSource[]>(
      "profiles/" + encodeURIComponent(id) + "/community",
      { action: "streams", type, id: item },
    );
  }
}
