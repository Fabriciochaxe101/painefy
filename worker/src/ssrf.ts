import { lookup } from "node:dns/promises";
import net from "node:net";

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map((n) => Number(n));
  return (
    ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
  );
}

function isBlockedIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  const ranges: Array<[number, number]> = [
    [ipv4ToInt("0.0.0.0"), ipv4ToInt("0.255.255.255")],
    [ipv4ToInt("10.0.0.0"), ipv4ToInt("10.255.255.255")],
    [ipv4ToInt("100.64.0.0"), ipv4ToInt("100.127.255.255")],
    [ipv4ToInt("127.0.0.0"), ipv4ToInt("127.255.255.255")],
    [ipv4ToInt("169.254.0.0"), ipv4ToInt("169.254.255.255")],
    [ipv4ToInt("172.16.0.0"), ipv4ToInt("172.31.255.255")],
    [ipv4ToInt("192.0.0.0"), ipv4ToInt("192.0.0.255")],
    [ipv4ToInt("192.168.0.0"), ipv4ToInt("192.168.255.255")],
    [ipv4ToInt("198.18.0.0"), ipv4ToInt("198.19.255.255")],
    [ipv4ToInt("224.0.0.0"), ipv4ToInt("255.255.255.255")],
  ];
  return ranges.some(([start, end]) => n >= start && n <= end);
}

function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isBlockedIpv4(ip);
  if (version === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("fe80:")) return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    if (normalized.startsWith("::ffff:")) {
      const embedded = normalized.slice(7);
      if (net.isIP(embedded) === 4) return isBlockedIpv4(embedded);
    }
    return false;
  }
  return true;
}

export async function validateSafeWebhookUrl(
  rawUrl: string
): Promise<{ safe: true; url: URL } | { safe: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, reason: "URL inválida." };
  }

  if (parsed.protocol !== "https:") {
    return { safe: false, reason: "Apenas HTTPS é permitido." };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return { safe: false, reason: "Hostname local/interno bloqueado." };
  }

  if (net.isIP(hostname) !== 0) {
    return isBlockedIp(hostname)
      ? { safe: false, reason: "IP privado/loopback bloqueado." }
      : { safe: true, url: parsed };
  }

  try {
    const resolved = await lookup(hostname, { all: true });
    if (!resolved || resolved.length === 0) {
      return { safe: false, reason: "DNS não retornou endereços." };
    }
    for (const entry of resolved) {
      if (isBlockedIp(entry.address)) {
        return {
          safe: false,
          reason: "Domínio resolve para IP privado ou reservado.",
        };
      }
    }
    return { safe: true, url: parsed };
  } catch {
    return { safe: false, reason: "Falha ao resolver DNS do endpoint." };
  }
}
