/**
 * Slugs of published apps (SPEC §9): `<ascii title, or "app">-<6 random
 * characters>`, all lower case. Shared by the server (publish) and the browser
 * (the export names its zip after `slugBase`), so this module must stay free
 * of server-only imports.
 */

export const SLUG_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
export const SLUG_SUFFIX_LENGTH = 6;
export const SLUG_BASE_MAX_CHARS = 30;
export const MAX_SLUG_LENGTH = 64;

const FALLBACK_BASE = "app";
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `size` random bytes. */
export type RandomBytes = (size: number) => Uint8Array;

export const cryptoRandomBytes: RandomBytes = (size) => crypto.getRandomValues(new Uint8Array(size));

/**
 * The ascii part of a title: accents dropped, every run of other characters
 * turned into one "-", at most 30 characters. "app" when nothing is left,
 * which is what a title in Chinese gives.
 */
export function slugBase(title: string): string {
  const ascii = title
    .normalize("NFKD")
    // Combining marks, which NFKD splits off accented letters.
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const cut = ascii.slice(0, SLUG_BASE_MAX_CHARS).replace(/-+$/, "");
  return cut || FALLBACK_BASE;
}

// 252 = 7 × 36. Bytes from 252 up would make the first four characters more
// likely than the rest, so they are skipped.
const UNBIASED_LIMIT = 256 - (256 % SLUG_ALPHABET.length);
const MAX_SUFFIX_ROUNDS = 100;

/** Six characters from `SLUG_ALPHABET`, uniformly distributed. */
export function slugSuffix(random: RandomBytes = cryptoRandomBytes): string {
  let suffix = "";
  for (let round = 0; round < MAX_SUFFIX_ROUNDS; round++) {
    for (const byte of random(SLUG_SUFFIX_LENGTH * 2)) {
      if (byte < UNBIASED_LIMIT) suffix += SLUG_ALPHABET[byte % SLUG_ALPHABET.length];
      if (suffix.length === SLUG_SUFFIX_LENGTH) return suffix;
    }
  }
  throw new Error("the random source keeps returning unusable bytes");
}

export function createSlug(title: string, random: RandomBytes = cryptoRandomBytes): string {
  return `${slugBase(title)}-${slugSuffix(random)}`;
}

/** Whether `value` can be a slug; anything else is not looked up at all. */
export function isValidSlug(value: string): boolean {
  return value.length <= MAX_SLUG_LENGTH && SLUG_PATTERN.test(value);
}

/** Where a published app is served. */
export const publicPath = (slug: string) => `/p/${slug}`;

/** The app data scope of a published app (SPEC §8.4), apart from the workspace's. */
export const publishedScope = (slug: string) => `pub:${slug}`;
