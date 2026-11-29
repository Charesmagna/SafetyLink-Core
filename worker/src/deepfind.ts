/**
 * Shared server-side DeepFind.Me REST API proxy (Node.js + Cloudflare Workers).
 * Strictly reads the API key from server/Worker environment secrets (DEEPFIND_API_KEY)
 * — never hardcoded or exposed to client bundles.
 * Sends clean, neutral upstream headers without exposing product branding.
 */

const DEEPFIND_BASE_URL = 'https://deepfind.me/api';
const REQUEST_TIMEOUT_MS = 35_000;
const MAX_UPLOAD_10MB = 10 * 1024 * 1024;
const MAX_UPLOAD_5MB = 5 * 1024 * 1024;

export interface DeepFindProxyPayload {
  tool: string;
  params?: Record<string, unknown>;
  file?: {
    name: string;
    mimeType: string;
    base64: string;
  };
}

export interface DeepFindProxyResult {
  status: number;
  json: Record<string, unknown>;
}

const VALID_TOOLS = new Set([
  'username-search',
  'profile-analyzer',
  'ip-geolocation',
  'image-location',
  'whois',
  'email-validator',
  'email-exists',
  'metadata-extractor',
  'ai-image-detection',
  'dns-lookup',
  'subdomains',
  'dark-web-link',
  'email-breach',
  'password-breach',
  'file-encryptor',
  'steganography-encode',
  'steganography-decode',
  'qr-code-decoder',
  'wallet-tracker',
  'transaction-viewer',
  'http-headers',
  'tech-stack',
  'url-unshortener',
  'reverse-email',
  'disposable-email',
  'ssl-certificate',
  'mac-lookup',
  'ransomware-exposure',
  'ai-dork-builder',
  'vin-lookup',
  'us-aircraft',
  'telegram-channel',
  'telegram-media',
  'telegram-message',
  'telegram-search',
  'wayback-search',
  'wayback-closest',
  'vessel-lookup',
]);

function strParam(params: Record<string, unknown>, key: string, maxLen = 512): string {
  const raw = params?.[key];
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function safePathSegment(value: string): string {
  if (!value || value.includes('/') || value.includes('\\') || value.includes('..')) {
    return '';
  }
  return encodeURIComponent(value);
}

function decodeBase64ToBytes(b64Input: string): Uint8Array | null {
  try {
    const cleaned = b64Input.includes(',') ? b64Input.split(',')[1] : b64Input;
    const normalized = cleaned.replace(/\s+/g, '');
    if (!normalized) return null;
    if (typeof atob === 'function') {
      const bin = atob(normalized);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(normalized, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    return null;
  } catch {
    return null;
  }
}

function extractCoordinatesFromText(text: string): { lat: number; lng: number } | null {
  // Matches e.g. "44.2760° N, 21.8880° E" or "34.0522 N, 118.2437 W"
  const dmsMatch = text.match(
    /(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])[\s,;]+(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])/i
  );
  if (dmsMatch) {
    let lat = parseFloat(dmsMatch[1]);
    let lng = parseFloat(dmsMatch[3]);
    if (dmsMatch[2].toUpperCase() === 'S') lat = -Math.abs(lat);
    if (dmsMatch[4].toUpperCase() === 'W') lng = -Math.abs(lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }
  const plainMatch = text.match(/(-?\d{1,2}\.\d{3,})[\s,;]+(-?\d{1,3}\.\d{3,})/);
  if (plainMatch) {
    const lat = parseFloat(plainMatch[1]);
    const lng = parseFloat(plainMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }
  return null;
}

function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .toLowerCase();
}

function normalizeTelegramHandle(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/(t\.me|telegram\.me)\/(s\/)?/i, '')
    .replace(/^@+/, '')
    .replace(/\/.*$/, '')
    .trim();
}

function sanitizeFileName(name: string): string {
  const cleaned = (name || 'upload.bin').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return cleaned || 'upload.bin';
}

export async function executeDeepFindTool(
  apiKey: string,
  payload: DeepFindProxyPayload
): Promise<DeepFindProxyResult> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    return {
      status: 503,
      json: {
        ok: false,
        configured: false,
        error: 'SafetyLink Verification Engine is not activated on this server yet.',
      },
    };
  }

  const tool = String(payload?.tool || '').trim().toLowerCase();
  if (!VALID_TOOLS.has(tool)) {
    return { status: 400, json: { ok: false, error: 'Unsupported lookup tool requested.' } };
  }

  const params = (payload?.params && typeof payload.params === 'object' ? payload.params : {}) as Record<
    string,
    unknown
  >;

  let method: 'GET' | 'POST' = 'POST';
  let path = '';
  let jsonBody: Record<string, unknown> | null = null;
  let formData: FormData | null = null;

  const attachUpload = (fieldName: string, maxBytes: number): { error?: string } => {
    const file = payload?.file;
    if (!file || typeof file.base64 !== 'string' || !file.base64.trim()) {
      return { error: 'Please select a file to analyze.' };
    }
    const bytes = decodeBase64ToBytes(file.base64);
    if (!bytes || bytes.byteLength === 0) {
      return { error: 'Invalid or empty file upload.' };
    }
    if (bytes.byteLength > maxBytes) {
      return { error: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))}MB size limit for this tool.` };
    }
    const mimeType = typeof file.mimeType === 'string' && file.mimeType.trim()
      ? file.mimeType.trim().slice(0, 100)
      : 'application/octet-stream';
    const fileName = sanitizeFileName(file.name);
    const fd = new FormData();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    fd.append(fieldName, blob, fileName);
    formData = fd;
    return {};
  };

  switch (tool) {
    case 'username-search': {
      const username = strParam(params, 'username', 100);
      if (!username) return { status: 400, json: { ok: false, error: 'Username is required.' } };
      path = '/username-search';
      jsonBody = { username };
      break;
    }
    case 'profile-analyzer': {
      const username = safePathSegment(strParam(params, 'username', 100));
      if (!username) return { status: 400, json: { ok: false, error: 'A valid username is required.' } };
      method = 'GET';
      path = `/analyzer/${username}`;
      break;
    }
    case 'ip-geolocation': {
      const ip = strParam(params, 'ip', 64);
      if (!ip || !/^[0-9a-fA-F:.]+$/.test(ip)) {
        return { status: 400, json: { ok: false, error: 'Enter a valid IPv4 or IPv6 address.' } };
      }
      method = 'GET';
      path = `/geolocation/${encodeURIComponent(ip)}`;
      break;
    }
    case 'image-location': {
      const up = attachUpload('file', MAX_UPLOAD_10MB);
      if (up.error) return { status: 400, json: { ok: false, error: up.error } };
      path = '/image-location';
      break;
    }
    case 'metadata-extractor': {
      const up = attachUpload('file', MAX_UPLOAD_10MB);
      if (up.error) return { status: 400, json: { ok: false, error: up.error } };
      path = '/metadata-extractor';
      break;
    }
    case 'ai-image-detection': {
      const up = attachUpload('image', MAX_UPLOAD_5MB);
      if (up.error) return { status: 400, json: { ok: false, error: up.error } };
      path = '/ai-image-detection/analyze';
      break;
    }
    case 'qr-code-decoder': {
      const up = attachUpload('qr', MAX_UPLOAD_5MB);
      if (up.error) return { status: 400, json: { ok: false, error: up.error } };
      path = '/qr-code-decoder';
      break;
    }
    case 'file-encryptor': {
      const operation = strParam(params, 'operation', 16).toLowerCase() === 'decrypt' ? 'decrypt' : 'encrypt';
      const up = attachUpload('file', MAX_UPLOAD_10MB);
      if (up.error) return { status: 400, json: { ok: false, error: up.error } };
      formData!.append('operation', operation);
      path = `/file-encryptor?operation=${encodeURIComponent(operation)}`;
      break;
    }
    case 'steganography-encode': {
      const message = strParam(params, 'message', 2000);
      const password = strParam(params, 'password', 200);
      if (!message) return { status: 400, json: { ok: false, error: 'Message to embed is required.' } };
      const up = attachUpload('image', MAX_UPLOAD_10MB);
      if (up.error) return { status: 400, json: { ok: false, error: up.error } };
      formData!.append('message', message);
      if (password) formData!.append('password', password);
      path = '/steganography/encode';
      break;
    }
    case 'steganography-decode': {
      const password = strParam(params, 'password', 200);
      const up = attachUpload('image', MAX_UPLOAD_10MB);
      if (up.error) return { status: 400, json: { ok: false, error: up.error } };
      if (password) formData!.append('password', password);
      path = '/steganography/decode';
      break;
    }
    case 'whois': {
      const domain = normalizeDomain(strParam(params, 'domain', 255));
      if (!domain || !domain.includes('.')) return { status: 400, json: { ok: false, error: 'Enter a valid domain name.' } };
      path = '/whois';
      jsonBody = { domain };
      break;
    }
    case 'dns-lookup': {
      const domain = normalizeDomain(strParam(params, 'domain', 255));
      if (!domain || !domain.includes('.')) return { status: 400, json: { ok: false, error: 'Enter a valid domain name.' } };
      path = '/dns-lookup';
      jsonBody = { domain };
      break;
    }
    case 'ssl-certificate': {
      const domain = normalizeDomain(strParam(params, 'domain', 255));
      if (!domain || !domain.includes('.')) return { status: 400, json: { ok: false, error: 'Enter a valid domain name.' } };
      path = '/ssl-certificate';
      jsonBody = { domain };
      break;
    }
    case 'subdomains': {
      const domain = normalizeDomain(strParam(params, 'domain', 255));
      const mode = strParam(params, 'mode', 16).toLowerCase() === 'full' ? 'full' : 'top200';
      if (!domain || !domain.includes('.')) return { status: 400, json: { ok: false, error: 'Enter a valid domain name.' } };
      method = 'GET';
      path = `/subdomains?domain=${encodeURIComponent(domain)}&mode=${encodeURIComponent(mode)}`;
      break;
    }
    case 'email-validator': {
      const email = strParam(params, 'email', 254);
      if (!email || !email.includes('@')) return { status: 400, json: { ok: false, error: 'Enter a valid email address.' } };
      method = 'GET';
      path = `/email-validator/${encodeURIComponent(email)}`;
      break;
    }
    case 'email-exists': {
      const email = strParam(params, 'email', 254);
      if (!email || !email.includes('@')) return { status: 400, json: { ok: false, error: 'Enter a valid email address.' } };
      method = 'GET';
      path = `/exists/${encodeURIComponent(email)}`;
      break;
    }
    case 'email-breach': {
      const email = strParam(params, 'email', 254);
      if (!email || !email.includes('@')) return { status: 400, json: { ok: false, error: 'Enter a valid email address.' } };
      path = '/data-breach-scanner/check-email';
      jsonBody = { email };
      break;
    }
    case 'password-breach': {
      const password = strParam(params, 'password', 256);
      if (!password) return { status: 400, json: { ok: false, error: 'Enter a password to check.' } };
      path = '/data-breach-scanner/check-password';
      jsonBody = { password };
      break;
    }
    case 'reverse-email': {
      const email = strParam(params, 'email', 254);
      if (!email || !email.includes('@')) return { status: 400, json: { ok: false, error: 'Enter a valid email address.' } };
      method = 'GET';
      path = `/tools/reverse-email-check?email=${encodeURIComponent(email)}`;
      break;
    }
    case 'disposable-email': {
      const email = strParam(params, 'email', 254);
      if (!email || !email.includes('@')) return { status: 400, json: { ok: false, error: 'Enter a valid email address.' } };
      method = 'GET';
      path = `/disposable-email/check/${encodeURIComponent(email)}`;
      break;
    }
    case 'dark-web-link': {
      const url = strParam(params, 'url', 255);
      if (!url) return { status: 400, json: { ok: false, error: 'Enter a .onion address to validate.' } };
      path = '/dark-web-link';
      jsonBody = { url };
      break;
    }
    case 'wallet-tracker': {
      const address = safePathSegment(strParam(params, 'address', 128));
      if (!address) return { status: 400, json: { ok: false, error: 'Enter a valid wallet address.' } };
      method = 'GET';
      path = `/wallet-tracker/${address}`;
      break;
    }
    case 'transaction-viewer': {
      const hash = safePathSegment(strParam(params, 'hash', 128));
      if (!hash) return { status: 400, json: { ok: false, error: 'Enter a valid transaction hash.' } };
      method = 'GET';
      path = `/transaction-viewer/${hash}`;
      break;
    }
    case 'http-headers': {
      const url = strParam(params, 'url', 512);
      if (!url) return { status: 400, json: { ok: false, error: 'Enter a website URL or domain.' } };
      path = '/http-headers/analyze';
      jsonBody = { url };
      break;
    }
    case 'tech-stack': {
      const url = strParam(params, 'url', 512);
      if (!url) return { status: 400, json: { ok: false, error: 'Enter a website URL or domain.' } };
      path = '/tech-stack/detect';
      jsonBody = { url };
      break;
    }
    case 'url-unshortener': {
      const url = strParam(params, 'url', 512);
      if (!url) return { status: 400, json: { ok: false, error: 'Enter a shortened URL to expand.' } };
      path = '/url-unshortener/expand';
      jsonBody = { url };
      break;
    }
    case 'mac-lookup': {
      const macAddress = strParam(params, 'macAddress', 32);
      if (!macAddress || !/^[0-9a-fA-F:.-]{12,17}$/.test(macAddress)) {
        return { status: 400, json: { ok: false, error: 'Enter a valid MAC address (e.g., 00:1A:2B:3C:4D:5E).' } };
      }
      path = '/mac-lookup';
      jsonBody = { macAddress };
      break;
    }
    case 'ransomware-exposure': {
      const query = strParam(params, 'query', 255);
      if (!query) return { status: 400, json: { ok: false, error: 'Enter a domain, email, or organization name.' } };
      path = '/ransomware-exposure';
      jsonBody = { query };
      break;
    }
    case 'ai-dork-builder': {
      const query = strParam(params, 'query', 255);
      const category = strParam(params, 'category', 40);
      if (!query) return { status: 400, json: { ok: false, error: 'Describe what you want to search for.' } };
      path = '/ai-dork-builder';
      jsonBody = category ? { query, category } : { query };
      break;
    }
    case 'vin-lookup': {
      const vin = strParam(params, 'vin', 20).toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
      if (vin.length !== 17) {
        return {
          status: 400,
          json: { ok: false, error: 'VIN must be exactly 17 valid characters (letters I, O, and Q are not allowed).' },
        };
      }
      path = '/vin-lookup';
      jsonBody = { vin };
      break;
    }
    case 'us-aircraft': {
      const nNumber = strParam(params, 'nNumber', 16).toUpperCase().replace(/[^A-HJ-NP-Z0-9]/g, '');
      if (!nNumber || nNumber.length < 2 || nNumber.length > 7) {
        return { status: 400, json: { ok: false, error: 'Enter a valid US N-Number (e.g., N737AS).' } };
      }
      path = '/us-aircraft-lookup';
      jsonBody = { nNumber };
      break;
    }
    case 'vessel-lookup': {
      const identifier = strParam(params, 'identifier', 16).replace(/\D/g, '');
      if (identifier.length !== 7 && identifier.length !== 9) {
        return { status: 400, json: { ok: false, error: 'Enter a 7-digit IMO number or 9-digit MMSI.' } };
      }
      path = '/vessel-lookup';
      jsonBody = { identifier };
      break;
    }
    case 'telegram-channel': {
      const handle = normalizeTelegramHandle(strParam(params, 'handle', 100));
      if (!handle) return { status: 400, json: { ok: false, error: 'Enter a public Telegram channel handle.' } };
      path = '/telegram-osint/channel';
      jsonBody = { handle };
      break;
    }
    case 'telegram-media': {
      const handle = normalizeTelegramHandle(strParam(params, 'handle', 100));
      if (!handle) return { status: 400, json: { ok: false, error: 'Enter a public Telegram channel handle.' } };
      path = '/telegram-osint/media';
      jsonBody = { handle };
      break;
    }
    case 'telegram-message': {
      const url = strParam(params, 'url', 300);
      if (!url || !/^https?:\/\/(t\.me|telegram\.me)\//i.test(url)) {
        return { status: 400, json: { ok: false, error: 'Enter a full public Telegram post URL (https://t.me/...).' } };
      }
      path = '/telegram-osint/message';
      jsonBody = { url };
      break;
    }
    case 'telegram-search': {
      const query = strParam(params, 'query', 160);
      if (!query) return { status: 400, json: { ok: false, error: 'Enter search keywords.' } };
      path = '/telegram-osint/search';
      jsonBody = { query };
      break;
    }
    case 'wayback-search': {
      const url = strParam(params, 'url', 512);
      if (!url) return { status: 400, json: { ok: false, error: 'Enter a website URL to search archives.' } };
      const body: Record<string, unknown> = { url };
      const from = strParam(params, 'from', 14);
      const to = strParam(params, 'to', 14);
      const limit = Number(params.limit);
      if (from && /^\d{8}$/.test(from)) body.from = from;
      if (to && /^\d{8}$/.test(to)) body.to = to;
      if (Number.isFinite(limit) && limit >= 1 && limit <= 2000) body.limit = Math.floor(limit);
      path = '/wayback-machine/search';
      jsonBody = body;
      break;
    }
    case 'wayback-closest': {
      const url = strParam(params, 'url', 512);
      if (!url) return { status: 400, json: { ok: false, error: 'Enter a website URL.' } };
      const body: Record<string, unknown> = { url };
      const timestamp = strParam(params, 'timestamp', 14);
      if (timestamp && /^\d{8}(\d{6})?$/.test(timestamp)) body.timestamp = timestamp;
      path = '/wayback-machine/closest';
      jsonBody = body;
      break;
    }
    default:
      return { status: 400, json: { ok: false, error: 'Unsupported lookup tool.' } };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = {
      'X-DFME-API-KEY': cleanKey,
      Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
    };
    let body: BodyInit | undefined;
    if (formData) {
      body = formData;
    } else if (method === 'POST' && jsonBody) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(jsonBody);
    }

    const upstream = await fetch(`${DEEPFIND_BASE_URL}${path}`, {
      method,
      headers,
      body,
      signal: controller.signal,
    });

    const contentType = upstream.headers.get('content-type') || '';
    const rawText = await upstream.text();
    let parsed: unknown = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!upstream.ok) {
      const errMsg =
        (parsed && typeof parsed === 'object' && ('message' in parsed || 'error' in parsed)
          ? String((parsed as any).message || (parsed as any).error)
          : rawText.slice(0, 240)) || `Upstream returned HTTP ${upstream.status}`;
      return {
        status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
        json: { ok: false, statusCode: upstream.status, error: errMsg },
      };
    }

    const resultData = parsed !== null ? parsed : { raw: rawText, contentType };
    const detectedCoords =
      tool === 'image-location'
        ? extractCoordinatesFromText(typeof parsed === 'string' ? parsed : rawText)
        : tool === 'ip-geolocation' &&
          parsed &&
          typeof parsed === 'object' &&
          typeof (parsed as any).lat === 'number' &&
          typeof (parsed as any).lon === 'number'
        ? { lat: (parsed as any).lat, lng: (parsed as any).lon }
        : null;

    return {
      status: 200,
      json: {
        ok: true,
        tool,
        data: resultData,
        coordinates: detectedCoords,
        fetchedAt: Date.now(),
      },
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { status: 504, json: { ok: false, error: 'Lookup timed out while waiting for the upstream service.' } };
    }
    return {
      status: 502,
      json: { ok: false, error: 'Could not reach the lookup service right now. Please try again.' },
    };
  } finally {
    clearTimeout(timeout);
  }
}
