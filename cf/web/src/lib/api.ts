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

export function currentUser(): string {
  if (typeof window === "undefined") return "alice";
  return window.localStorage.getItem("wheel-user") || "alice";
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
  const body = (await response.json().catch(() => ({}))) as {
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

/** Server messages behind a failure, most specific first. */
export function errorMessages(error: unknown): string[] {
  if (error instanceof ApiError) {
    return error.reasons.length > 0 ? error.reasons : [error.message];
  }
  // fetch rejects with a TypeError when the network drops before any response.
  if (error instanceof TypeError) return ["Could not reach the server. Check your connection."];
  return [error instanceof Error ? error.message : "Something went wrong."];
}
