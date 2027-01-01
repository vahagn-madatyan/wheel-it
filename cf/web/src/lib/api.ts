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
