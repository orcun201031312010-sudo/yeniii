import net from 'node:net';

export class SsrfValidationError extends Error {
  readonly statusCode = 400;
  readonly code = 'SSRF_BLOCKED_URL';

  constructor(message: string) {
    super(message);
    this.name = 'SsrfValidationError';
  }
}

export const VERIFIED_ALLOWED_HOSTS = [
  'contentrewards.com',
  'www.contentrewards.com',
  'drive.google.com',
  'dropbox.com',
  'www.dropbox.com',
  'mega.nz',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'tiktok.com',
  'www.tiktok.com',
  'instagram.com',
  'www.instagram.com',
] as const;

const VERIFIED_ALLOWED_HOST_SET = new Set<string>(VERIFIED_ALLOWED_HOSTS);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::' || normalized === '::0') {
    return true;
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true; // ULA fc00::/7
  }
  if (normalized.startsWith('fe80')) {
    return true; // Link-local fe80::/10
  }
  if (normalized.startsWith('::ffff:')) {
    const v4Part = normalized.slice('::ffff:'.length);
    if (net.isIPv4(v4Part)) {
      return isPrivateOrReservedIpv4(v4Part);
    }
  }
  return false;
}

function normalizeHostname(rawHostname: string): string {
  return String(rawHostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
}

export function assertSafeExternalUrl(
  rawUrl: string,
  options?: {
    allowedHosts?: readonly string[];
    extraAllowedHosts?: readonly string[];
  }
): URL {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new SsrfValidationError('URL is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SsrfValidationError('Invalid URL format. Provide a valid https:// URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new SsrfValidationError(
      `Unsupported URL protocol "${parsed.protocol}". Only https:// URLs are permitted.`
    );
  }

  if (parsed.username || parsed.password) {
    throw new SsrfValidationError('URLs with embedded credentials are not permitted.');
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) {
    throw new SsrfValidationError('URL hostname is missing.');
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new SsrfValidationError('Internal, local, or metadata hostnames are not permitted.');
  }

  const ipType = net.isIP(hostname);
  if (ipType === 4) {
    if (isPrivateOrReservedIpv4(hostname)) {
      throw new SsrfValidationError('Private or reserved IPv4 addresses are not permitted.');
    }
    throw new SsrfValidationError('Direct IP address URLs are not permitted. Use an approved domain.');
  }
  if (ipType === 6) {
    if (isPrivateOrReservedIpv6(hostname)) {
      throw new SsrfValidationError('Private or reserved IPv6 addresses are not permitted.');
    }
    throw new SsrfValidationError('Direct IP address URLs are not permitted. Use an approved domain.');
  }

  // Handle decimal/octal/hex integer-encoded IPv4 hostnames (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(hostname)) {
    throw new SsrfValidationError('Numeric IP hostnames are not permitted.');
  }

  const allowedSet = options?.allowedHosts
    ? new Set(options.allowedHosts.map((h) => normalizeHostname(h)))
    : new Set([
        ...VERIFIED_ALLOWED_HOST_SET,
        ...(options?.extraAllowedHosts || []).map((h) => normalizeHostname(h)),
      ]);

  if (!allowedSet.has(hostname)) {
    throw new SsrfValidationError(
      `Hostname "${hostname}" is not in the approved domain allowlist.`
    );
  }

  return parsed;
}
