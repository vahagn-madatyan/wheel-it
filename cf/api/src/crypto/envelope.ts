export interface EnvelopeBlob {
  encryptedValue: Uint8Array;
  encryptedDek: Uint8Array;
  nonce: Uint8Array;
  dekNonce: Uint8Array;
}

export function decodeKek(secret: string | undefined): Uint8Array {
  if (!secret) {
    throw new Error("WHEEL_TOKEN_KEK is not set");
  }
  let bytes: Uint8Array;
  try {
    const binary = atob(secret);
    bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } catch {
    throw new Error("WHEEL_TOKEN_KEK is not valid base64");
  }
  if (bytes.byteLength !== 32) {
    throw new Error("WHEEL_TOKEN_KEK must decode to exactly 32 bytes");
  }
  return bytes;
}

async function importAesKey(
  raw: Uint8Array,
  usage: Array<"encrypt" | "decrypt">,
): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, usage);
}

export async function encryptSecret(
  plaintext: string,
  kekSecret: string | undefined,
): Promise<EnvelopeBlob> {
  const kek = decodeKek(kekSecret);
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const dekNonce = crypto.getRandomValues(new Uint8Array(12));
  const dekKey = await importAesKey(dek, ["encrypt"]);
  const kekKey = await importAesKey(kek, ["encrypt"]);
  const encryptedValue = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      dekKey,
      new TextEncoder().encode(plaintext),
    ),
  );
  const encryptedDek = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: dekNonce }, kekKey, dek),
  );
  return { encryptedValue, encryptedDek, nonce, dekNonce };
}

export async function decryptSecret(
  blob: EnvelopeBlob,
  kekSecret: string | undefined,
): Promise<string> {
  const kek = decodeKek(kekSecret);
  const kekKey = await importAesKey(kek, ["decrypt"]);
  const dek = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: blob.dekNonce },
      kekKey,
      blob.encryptedDek,
    ),
  );
  const dekKey = await importAesKey(dek, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: blob.nonce },
    dekKey,
    blob.encryptedValue,
  );
  return new TextDecoder().decode(plain);
}

export function bytesToB64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function b64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}
