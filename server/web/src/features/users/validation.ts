export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 64;
const EMAIL_MAX = 254;

/** Trimmed, then NFC, as the server cleans text before checking it. */
export function cleanText(value: string): string {
  return value.trim().normalize("NFC");
}

/** Counts code points, as the server does. */
function length(value: string): number {
  return [...value].length;
}

export function displayNameOk(value: string): boolean {
  const n = length(value);
  return n >= DISPLAY_NAME_MIN && n <= DISPLAY_NAME_MAX;
}

/** Empty means no email, which is allowed. */
export function emailOk(value: string): boolean {
  if (value === "") return true;
  if (length(value) > EMAIL_MAX) return false;
  const parts = value.split("@");
  return parts.length === 2 && parts[0] !== "" && parts[1] !== "";
}
