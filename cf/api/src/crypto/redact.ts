const REDACTED = "***REDACTED***";
const PATTERNS = [
  /(api[_-]?key|secret[_-]?key|token|password)\s*[:=]\s*\S+/gi,
  /AK[A-Z0-9]{16,}/g,
  /SK[A-Za-z0-9]{16,}/g,
];

export function redactText(text: string, extraSecrets: string[] = []): string {
  let redacted = text;
  for (const secret of extraSecrets) {
    if (secret) {
      redacted = redacted.split(secret).join(REDACTED);
    }
  }
  for (const pattern of PATTERNS) {
    redacted = redacted.replace(pattern, REDACTED);
  }
  return redacted;
}

export function safeLog(message: string, extraSecrets: string[] = []): void {
  console.log(redactText(message, extraSecrets));
}
