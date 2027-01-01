export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

interface JwtParts {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Uint8Array;
}

function b64urlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

function decodeJwt(token: string): JwtParts {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new AuthError("malformed token");
  }
  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0]))) as Record<
    string,
    unknown
  >;
  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1]))) as Record<
    string,
    unknown
  >;
  return {
    header,
    payload,
    signingInput: `${parts[0]}.${parts[1]}`,
    signature: b64urlToBytes(parts[2]),
  };
}

async function verifyRs256(
  signingInput: string,
  signature: Uint8Array,
  jwk: JsonWebKey,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    signature,
    new TextEncoder().encode(signingInput),
  );
}

export interface AuthenticatedUser {
  userId: string;
  email: string | null;
}

export async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<AuthenticatedUser> {
  const environment = env.ENVIRONMENT || "production";
  const devAuth = env.WHEEL_DEV_AUTH === "1" && (environment === "local" || environment === "test");
  if (devAuth) {
    const stubUser =
      request.headers.get("X-Wheel-Dev-User") ||
      request.headers.get("Cf-Access-Authenticated-User-Email");
    if (stubUser) {
      return { userId: stubUser, email: stubUser.includes("@") ? stubUser : null };
    }
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    throw new AuthError("missing Access JWT");
  }
  const decoded = decodeJwt(token);
  const now = Math.floor(Date.now() / 1000);
  const exp = Number(decoded.payload.exp ?? 0);
  if (!exp || exp < now) {
    throw new AuthError("token expired");
  }
  const aud = decoded.payload.aud;
  const expectedAud = env.WHEEL_ACCESS_AUD;
  const audOk = Array.isArray(aud) ? aud.includes(expectedAud) : aud === expectedAud;
  if (!expectedAud || !audOk) {
    throw new AuthError("invalid audience");
  }
  const sub = decoded.payload.sub;
  if (typeof sub !== "string" || !sub) {
    throw new AuthError("missing sub claim");
  }

  const team = env.WHEEL_ACCESS_TEAM_DOMAIN;
  if (!team) {
    throw new AuthError("Access team domain is not configured");
  }
  const expectedIss = `https://${team}`;
  if (decoded.payload.iss !== expectedIss) {
    throw new AuthError("invalid issuer");
  }
  const kid = decoded.header.kid;
  if (typeof kid !== "string" || !kid) {
    throw new AuthError("missing kid");
  }
  const certsUrl = `https://${team}/cdn-cgi/access/certs`;
  const certsResponse = await fetch(certsUrl);
  if (!certsResponse.ok) {
    throw new AuthError("unable to load Access certs");
  }
  const certs = (await certsResponse.json()) as { keys?: Array<JsonWebKey & { kid?: string }> };
  const jwk = (certs.keys ?? []).find((key) => key.kid === kid);
  if (!jwk) {
    throw new AuthError("no Access signing key");
  }
  const ok = await verifyRs256(decoded.signingInput, decoded.signature, jwk);
  if (!ok) {
    throw new AuthError("invalid Access JWT");
  }
  const email = typeof decoded.payload.email === "string" ? decoded.payload.email : null;
  return { userId: sub, email };
}
