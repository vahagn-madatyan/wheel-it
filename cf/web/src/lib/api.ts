export class ApiError extends Error {
  status: number;
  code: string;
  reasons: string[];
  constructor(status: number, message: string, code = "error", reasons: string[] = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.reasons = reasons;
  }
}

let pageUser: string | undefined;

/** Read once per page load, so switching in one tab never mixes two users in another. */
export function currentUser(): string {
  if (typeof window === "undefined") return "alice";
  pageUser ??= window.localStorage.getItem("wheel-user") || "alice";
  return pageUser;
}

export function setCurrentUser(user: string): void {
  window.localStorage.setItem("wheel-user", user);
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("X-Wheel-Dev-User", currentUser());
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(path, { ...init, headers });
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(path, init);
  const body = (await response.json().catch(() => {
    // A reply that was cut off says nothing. Never pass it on as an empty success.
    if (response.ok) throw new ApiError(502, "The server's answer could not be read", "unreadable");
    return {};
  })) as {
    error?: string;
    code?: string;
    reasons?: string[];
  } & T;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      body.error || `Request failed (${response.status})`,
      body.code || "error",
      body.reasons ?? [],
    );
  }
  return body;
}

/**
 * True when the server may have acted even though the request failed: no reply, one that could
 * not be read, or a server error. Anything else is a clear refusal.
 */
export function isUnclear(error: unknown): boolean {
  return !(error instanceof ApiError && error.status < 500);
}

/** Server messages behind a failure, most specific first. */
export function errorMessages(error: unknown): string[] {
  if (error instanceof ApiError) {
    return error.reasons.length > 0 ? error.reasons : [error.message];
  }
  // fetch rejects with a TypeError when the network drops before any response.
  if (error instanceof TypeError) return ["Could not reach the server. Check your connection."];
  return [error instanceof Error ? error.message : "Something went wrong."];
}
