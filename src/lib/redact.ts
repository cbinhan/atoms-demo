/**
 * Masks credentials in text bound for a log (SPEC §10: the API key never
 * appears in logs). Every server log line that may carry an error message
 * goes through here: OpenRouter keys, bearer tokens and connection strings.
 */

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/sk-[A-Za-z0-9_-]{8,}/g, "sk-[redacted]"],
  [/Bearer\s+\S+/gi, "Bearer [redacted]"],
  [/postgres(?:ql)?:\/\/\S+/gi, "postgres://[redacted]"],
];

/** Default length of a log excerpt: enough to diagnose, too short to dump a payload. */
export const LOG_EXCERPT_CHARS = 500;

export function redactSecrets(text: string, maxChars: number = LOG_EXCERPT_CHARS): string {
  let out = text.slice(0, maxChars);
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/** `Name: message` of anything thrown, masked and shortened, for one log line. */
export function describeErrorForLog(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return redactSecrets(text);
}
