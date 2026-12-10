const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function parseIpv4(host: string): number | null {
  const m = IPV4_RE.exec(host);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some((p) => p < 0 || p > 255)) return null;
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

function ipInt(a: number, b: number, c: number, d: number): number {
  return (((a << 24) | (b << 16) | (c << 8) | d) >>> 0);
}

const BLOCKED_IPV4_RANGES: Array<[number, number]> = [
  [ipInt(0, 0, 0, 0), ipInt(0, 255, 255, 255)],
  [ipInt(10, 0, 0, 0), ipInt(10, 255, 255, 255)],
  [ipInt(100, 64, 0, 0), ipInt(100, 127, 255, 255)],
  [ipInt(127, 0, 0, 0), ipInt(127, 255, 255, 255)],
  [ipInt(169, 254, 0, 0), ipInt(169, 254, 255, 255)],
  [ipInt(172, 16, 0, 0), ipInt(172, 31, 255, 255)],
  [ipInt(192, 0, 0, 0), ipInt(192, 0, 0, 255)],
  [ipInt(192, 168, 0, 0), ipInt(192, 168, 255, 255)],
  [ipInt(198, 18, 0, 0), ipInt(198, 19, 255, 255)],
  [ipInt(224, 0, 0, 0), ipInt(255, 255, 255, 255)],
];

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home.arpa",
  ".localdomain",
];

const BLOCKED_EXACT_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

function isBlockedIpv6(rawHost: string): boolean {
  const clean = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (!clean.includes(":")) return false;
  if (clean === "::" || clean === "::1") return true;
  if (clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd")) {
    return true;
  }
  if (clean.startsWith("::ffff:")) {
    const embedded = clean.slice(7);
    const v4 = parseIpv4(embedded);
    if (v4 !== null) {
      return BLOCKED_IPV4_RANGES.some(([start, end]) => v4 >= start && v4 <= end);
    }
    return true;
  }
  return false;
}

/**
 * Validação SSRF 100% compatível com Cloudflare Workers (Web Standards, sem `node:net`/`node:dns`).
 * Bloqueia HTTP inseguro, credenciais na URL, hosts internos, metadata cloud e IPs privados/loopback.
 */
export function validateSafeWebhookUrlEdge(
  rawUrl: string
): { safe: true; url: URL } | { safe: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, reason: "URL inválida." };
  }

  if (parsed.protocol !== "https:") {
    return { safe: false, reason: "Apenas HTTPS é permitido." };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, reason: "Credenciais embutidas na URL são proibidas." };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    return { safe: false, reason: "Hostname vazio." };
  }

  if (
    BLOCKED_EXACT_HOSTS.has(host) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return { safe: false, reason: "Hostname local ou interno bloqueado." };
  }

  const v4 = parseIpv4(host);
  if (v4 !== null) {
    if (BLOCKED_IPV4_RANGES.some(([start, end]) => v4 >= start && v4 <= end)) {
      return { safe: false, reason: "IP privado, reservado ou loopback bloqueado." };
    }
    return { safe: true, url: parsed };
  }

  if (host.includes(":") || host.startsWith("[")) {
    if (isBlockedIpv6(host)) {
      return { safe: false, reason: "IPv6 privado ou loopback bloqueado." };
    }
  }

  // Bloqueia endereços numéricos/octais disfarçados (ex.: http://2130706433)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return { safe: false, reason: "IP numérico ofuscado bloqueado." };
  }

  return { safe: true, url: parsed };
}
