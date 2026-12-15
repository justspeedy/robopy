import COMMON from "./common-passwords.js";
// Password hashing with WebCrypto PBKDF2-SHA256. The password itself is never stored, logged or returned.
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 128;
// Current cost. Every row stores the count it was hashed with (password_iter), so this can be raised later:
// old rows keep working and are re-hashed on their next login.
export const ITERATIONS = 100_000;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export const validPassword = (p) => typeof p === "string" && p.length >= MIN_PASSWORD && p.length <= MAX_PASSWORD;

// Too common to be safe: a listed password, a listed word with digits/symbols after it (fussball2015!), only digits/symbols, or one repeated character.
export function weakPassword(p) {
  const low = p.toLowerCase();
  const base = low.replace(/[^\p{L}]+$/u, "");
  return COMMON.has(low) || COMMON.has(base) || base === "" || /^(.)\1+$/u.test(low);
}

export async function pbkdf2(password, saltHex, iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(saltHex.match(/../g), (h) => Number.parseInt(h, 16));
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

export async function hashPassword(password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await pbkdf2(password, salt), iter: ITERATIONS };
}
