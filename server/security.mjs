import dns from "node:dns/promises";
import net from "node:net";

const PLATFORM_HOSTS = new Map([
  ["youtube", ["youtube.com", "youtu.be", "youtube-nocookie.com"]],
  ["tiktok", ["tiktok.com"]],
  ["instagram", ["instagram.com"]],
]);

export class SecurityError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = "SecurityError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function normalizeHost(hostname) {
  return hostname.trim().toLowerCase().replace(/\.$/, "");
}

function hostMatches(hostname, allowedHost) {
  return hostname === allowedHost || hostname.endsWith(`.${allowedHost}`);
}

export function platformForHost(hostname) {
  const host = normalizeHost(hostname);
  for (const [platform, domains] of PLATFORM_HOSTS) {
    if (domains.some((domain) => hostMatches(host, domain))) return platform;
  }
  return null;
}

function ipv4ToInt(address) {
  return address.split(".").reduce((value, part) => (value << 8) + Number(part), 0) >>> 0;
}

function ipv4InCidr(address, base, bits) {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(address) & mask) === (ipv4ToInt(base) & mask);
}

const BLOCKED_IPV4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

export function isBlockedAddress(address) {
  const kind = net.isIP(address);
  if (kind === 4) {
    return BLOCKED_IPV4.some(([base, bits]) => ipv4InCidr(address, base, bits));
  }
  if (kind !== 6) return true;
  const value = address.toLowerCase();
  if (value.startsWith("::ffff:")) return isBlockedAddress(value.slice(7));
  return (
    value === "::" ||
    value === "::1" ||
    value.startsWith("fc") ||
    value.startsWith("fd") ||
    /^fe[89ab]/.test(value) ||
    value.startsWith("ff") ||
    value.startsWith("2001:db8:")
  );
}

export async function assertPublicDns(hostname, lookup = dns.lookup) {
  if (net.isIP(hostname)) {
    if (isBlockedAddress(hostname)) {
      throw new SecurityError("PRIVATE_ADDRESS", "Local, private, and reserved addresses are blocked.");
    }
    return [hostname];
  }

  let answers;
  try {
    answers = await lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    throw new SecurityError("DNS_FAILED", "The source hostname could not be resolved.");
  }
  if (!answers.length || answers.some(({ address }) => isBlockedAddress(address))) {
    throw new SecurityError("PRIVATE_ADDRESS", "The source resolved to a blocked network address.");
  }
  return answers.map(({ address }) => address);
}

export async function validateSourceUrl(rawUrl, config, options = {}) {
  if (typeof rawUrl !== "string" || !rawUrl.trim() || rawUrl.length > 2048) {
    throw new SecurityError("INVALID_URL", "Enter a valid video URL.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SecurityError("INVALID_URL", "Enter a valid absolute video URL.");
  }
  if (!["https:", "http:"].includes(parsed.protocol)) {
    throw new SecurityError("UNSAFE_PROTOCOL", "Only HTTPS and HTTP video links are accepted.");
  }
  if (parsed.username || parsed.password) {
    throw new SecurityError("URL_CREDENTIALS_BLOCKED", "Links containing credentials are not accepted.");
  }
  if (parsed.port && !["80", "443"].includes(parsed.port)) {
    throw new SecurityError("UNSAFE_PORT", "Non-standard network ports are blocked.");
  }

  const hostname = normalizeHost(parsed.hostname);
  const platform = platformForHost(hostname);
  const directHosts = new Set((config.directMediaHosts || []).map(normalizeHost));
  if (!platform && ![...directHosts].some((host) => hostMatches(hostname, host))) {
    throw new SecurityError(
      "UNSUPPORTED_HOST",
      "This source host is not on the approved download allowlist.",
    );
  }
  if (options.expectedPlatform && platform !== options.expectedPlatform) {
    throw new SecurityError("UNSAFE_REDIRECT", "The source redirected to a different platform.");
  }

  await assertPublicDns(hostname, options.lookup);
  parsed.hash = "";
  return { url: parsed.toString(), hostname, platform: platform || "direct" };
}

export async function inspectDirectRedirects(rawUrl, config, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  let current = await validateSourceUrl(rawUrl, config, options);
  for (let redirect = 0; redirect <= config.maxRedirects; redirect += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.sourceTimeoutMs);
    let response;
    try {
      response = await fetchImpl(current.url, {
        method: "HEAD",
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": config.userAgent },
      });
    } catch (error) {
      throw new SecurityError("SOURCE_TIMEOUT", "The source did not respond within the allowed time.", 408);
    } finally {
      clearTimeout(timeout);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirect === config.maxRedirects) {
        throw new SecurityError("UNSAFE_REDIRECT", "The source used too many or invalid redirects.");
      }
      const nextUrl = new URL(location, current.url).toString();
      current = await validateSourceUrl(nextUrl, config, options);
      if (current.platform !== "direct") {
        throw new SecurityError("UNSAFE_REDIRECT", "Direct media may not redirect into a platform extractor.");
      }
      continue;
    }

    if (!response.ok && response.status !== 405) {
      throw new SecurityError("SOURCE_UNAVAILABLE", `The source returned HTTP ${response.status}.`, 422);
    }
    const contentLength = Number(response.headers.get("content-length")) || null;
    if (contentLength && contentLength > config.maxSourceBytes) {
      throw new SecurityError("FILE_TOO_LARGE", "The source file exceeds the configured size limit.", 413);
    }
    return {
      ...current,
      contentLength,
      contentType: response.headers.get("content-type") || "application/octet-stream",
    };
  }
  throw new SecurityError("UNSAFE_REDIRECT", "The redirect chain could not be validated.");
}

export function sanitizeFilename(value, fallback = "frameboost-video") {
  const cleaned = String(value || "")
    .normalize("NFKC")
    .replace(/[\\/<>:"|?*\u0000-\u001f]/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\-\s]+|[.\s]+$/g, "")
    .slice(0, 120);
  return cleaned || fallback;
}
