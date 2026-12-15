// Nickname rules shared by the browser (early feedback) and the Worker (the real check).
const SHAPE = /^[A-Za-z]{3,16}$/;
const RESERVED = ["admin", "administrator", "robopy", "moderator", "support", "root", "system", "null", "undefined"];
// Basic DE + EN list on purpose: lowers risk, does not remove it.
const BLOCKED = [
  "fuck", "shit", "bitch", "cunt", "nigger", "nigga", "faggot", "whore", "slut", "asshole", "dickhead", "pussy",
  "porn", "sex", "nazi", "hitler", "rapist",
  "scheisse", "arschloch", "fotze", "hurensohn", "wichser", "schwuchtel", "ficken", "fick", "neger", "spast",
  "nutte", "pimmel", "penis", "vagina",
];

const normalize = (s) => s.toLowerCase();

// Returns null when fine, else "bad_nickname" (wrong shape) or "nickname_blocked".
export function nicknameError(nick) {
  if (typeof nick !== "string" || !SHAPE.test(nick)) return "bad_nickname";
  const n = normalize(nick);
  if (RESERVED.includes(n) || BLOCKED.some((w) => n.includes(w))) return "nickname_blocked";
  return null;
}

