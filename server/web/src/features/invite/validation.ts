export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
const USERNAME_RE = new RegExp(
  `^[a-z0-9._-]{${USERNAME_MIN},${USERNAME_MAX}}$`,
);

/** Trimmed, NFC and lowercased, as the server normalizes it. */
export function cleanUsername(value: string): string {
  return value.trim().normalize("NFC").toLowerCase();
}

export function usernameOk(username: string): boolean {
  return USERNAME_RE.test(username);
}

/** The code from a `#code=…` fragment, or null. */
export function codeFromHash(hash: string): string | null {
  const code = new URLSearchParams(hash.replace(/^#/, "")).get("code");
  return code ? code : null;
}
