/**
 * Anonymous identity cookie (SPEC §4). Shared by the proxy and server code,
 * so this module must stay free of server-only imports.
 */
export const AID_COOKIE = "atoms_aid";

export const AID_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidAid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_V4.test(value);
}
