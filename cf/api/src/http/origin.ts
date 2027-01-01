const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function rejectCrossOriginMutation(
  request: Request,
  publicOrigin?: string,
): Response | null {
  if (!MUTATING.has(request.method.toUpperCase())) {
    return null;
  }
  const origin = request.headers.get("Origin");
  if (!origin) {
    return new Response(
      JSON.stringify({
        code: "forbidden",
        error: "cross-origin request rejected",
      }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }
  const requestOrigin = new URL(request.url).origin;
  const allowed = new Set(originAliases(requestOrigin));
  if (publicOrigin) {
    for (const alias of originAliases(publicOrigin.replace(/\/$/, ""))) {
      allowed.add(alias);
    }
  }
  if (!allowed.has(origin)) {
    return new Response(
      JSON.stringify({
        code: "forbidden",
        error: "cross-origin request rejected",
      }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }
  return null;
}

function originAliases(origin: string): string[] {
  try {
    const url = new URL(origin);
    const hosts =
      url.hostname === "localhost" || url.hostname === "127.0.0.1"
        ? ["localhost", "127.0.0.1"]
        : [url.hostname];
    const port = url.port ? `:${url.port}` : "";
    return hosts.map((host) => `${url.protocol}//${host}${port}`);
  } catch {
    return [origin];
  }
}
