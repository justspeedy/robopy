// Rate-limit key for a client address: IPv6 clients are grouped by their /64 prefix,
// because one household or attacker owns a whole /64 (billions of addresses).
export function ipKey(ip) {
  if (!ip) return "unknown";
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i); // IPv4 mapped into IPv6
  if (v4) return v4[1];
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("%")[0].toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - (tail ? tail.split(":").length : 0))).fill("0"), ...(tail ? tail.split(":") : [])];
  if (groups.length < 4) return ip.toLowerCase();
  return `${groups.slice(0, 4).map((g) => g.padStart(4, "0")).join(":")}::/64`;
}
