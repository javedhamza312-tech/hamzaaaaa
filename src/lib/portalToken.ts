// Kept apart from portal.ts so the sign-in code can create a token without downloading the whole statement builder.
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** An unguessable link token: 32 random characters of base 62 (about 190 bits). */
export function newPortalToken(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  let out = '';
  // Reject bytes ≥ 248 so every character is equally likely.
  while (out.length < 32) {
    for (const b of random(48)) {
      if (b < 248 && out.length < 32) out += BASE62[b % 62];
    }
  }
  return out;
}
