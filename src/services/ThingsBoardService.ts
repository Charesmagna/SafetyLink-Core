/**
 * SafetyLink ThingsBoard Cloud HTTP / Device Telemetry Client Bridge
 *
 * Security model:
 * - Zero ThingsBoard credentials are stored in browser localStorage or Vite client env vars.
 * - All telemetry and verification requests route through the SafetyLink backend API
 *   (`https://api.safetylink.online/api/iot/thingsboard/*` on web/APK, or local Express proxy in dev).
 * - Never hits static Cloudflare Pages relative `/api/*` paths (which return HTML/405).
 * - Never fakes or mocks delivery success: returns actual server/HTTP delivery outcomes.
 */

import { Capacitor } from '@capacitor/core';

export interface ThingsBoardStatus {
  configured: boolean;
  integrationMode: string;
  deviceIdentityModel: string;
  host: string;
  secretEnvVar: string;
  browserStorageAllowed: boolean;
  backendSource?: string;
  workerRouteMissing?: boolean;
  configError?: string;
}

export interface ThingsBoardDeliveryResult {
  ok: boolean;
  configured: boolean;
  status: 'DELIVERED' | 'UNCONFIGURED' | 'UPSTREAM_REJECTED' | 'NETWORK_ERROR';
  mode?: string;
  host?: string;
  deviceName?: string;
  upstreamStatus?: number;
  deliveredAt?: string;
  backendSource?: string;
  error?: string;
}

export interface ThingsBoardIncidentTelemetry {
  event: string;
  incidentId?: string;
  lat?: number;
  lng?: number;
  description?: string;
  orgId?: string;
  triggeredBy?: string;
  source?: string;
}

const INSTALLATION_ID_KEY = 'sl_installation_device_id';
const PRIMARY_API_ORIGIN = 'https://api.safetylink.online';
const FALLBACK_API_ORIGIN = 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev';
const DEAD_API_HOST = 'd089bef8b0b58c5d9506b512ec2f63dc.workers.dev';

function sanitizeOrigin(raw?: string | null): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^"|"$/g, '')
    .replace(/\/+$/, '');
  if (!cleaned || cleaned.includes(DEAD_API_HOST)) return '';
  if (!/^https?:\/\//i.test(cleaned)) return '';
  return cleaned;
}

function getThingsBoardBackendCandidates(): string[] {
  const candidates: string[] = [];

  const isNative = Capacitor.isNativePlatform();
  const host = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
  // Only include relative origin when running on Express dev / AI Studio preview (.run.app),
  // never on static Cloudflare Pages (safetylink.online / *.pages.dev) or native Capacitor.
  const hasLocalExpressProxy =
    !isNative &&
    (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app'));

  if (hasLocalExpressProxy) {
    candidates.push('');
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem('sl_custom_backend_url');
      let parsedStored = stored || '';
      try {
        if (stored && stored.startsWith('"')) parsedStored = JSON.parse(stored);
      } catch {
        // use raw string
      }
      const custom = sanitizeOrigin(parsedStored);
      if (custom && !candidates.includes(custom)) candidates.push(custom);
    }
  } catch {
    // ignore storage access issues
  }

  const envApi = sanitizeOrigin((import.meta as any)?.env?.VITE_API_URL);
  if (envApi && !candidates.includes(envApi)) candidates.push(envApi);

  if (!candidates.includes(PRIMARY_API_ORIGIN)) candidates.push(PRIMARY_API_ORIGIN);
  if (!candidates.includes(FALLBACK_API_ORIGIN)) candidates.push(FALLBACK_API_ORIGIN);

  return candidates;
}

async function fetchThingsBoardJson(
  path: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; data: any; baseUrl: string } | null> {
  const candidates = getThingsBoardBackendCandidates();
  let lastJsonReply: { ok: boolean; status: number; data: any; baseUrl: string } | null = null;
  let lastHttpStatus = 0;
  let lastBase = PRIMARY_API_ORIGIN;

  for (const base of candidates) {
    const url = `${base}${path}`;
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId = controller ? setTimeout(() => controller.abort(), 10000) : null;
      const res = await fetch(url, {
        ...init,
        ...(controller && !init.signal ? { signal: controller.signal } : {}),
      });
      if (timeoutId) clearTimeout(timeoutId);

      lastHttpStatus = res.status;
      lastBase = base || 'local-express';

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const isJson = contentType.includes('application/json');

      // Static SPA fallback HTML or HTTP 404/405 means this origin doesn't serve the ThingsBoard API
      if (!isJson || res.status === 404 || res.status === 405) {
        continue;
      }

      const data = await res.json().catch(() => null);
      if (!data || typeof data !== 'object') {
        continue;
      }

      const reply = { ok: res.ok, status: res.status, data, baseUrl: lastBase };
      // If local Express reports UNCONFIGURED, keep trying live Worker candidates first
      if (base === '' && (data.configured === false || res.status === 503)) {
        lastJsonReply = reply;
        continue;
      }

      return reply;
    } catch {
      // Try next backend candidate
    }
  }

  if (lastJsonReply) return lastJsonReply;

  if (lastHttpStatus === 404) {
    return {
      ok: false,
      status: 404,
      baseUrl: lastBase,
      data: {
        ok: false,
        configured: false,
        status: 'UNCONFIGURED',
        workerRouteMissing: true,
        error:
          'ThingsBoard endpoints are not yet deployed on api.safetylink.online (HTTP 404). Publish the updated Worker and ensure THINGSBOARD_HTTP_INTEGRATION_KEY (or THINGSBOARD_DEVICE_TOKEN) is configured in Cloudflare Worker secrets.',
      },
    };
  }

  return null;
}

export function getInstallationDeviceId(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return 'server-node';
    }
    // Clean up any legacy client-side credential storage if present
    window.localStorage.removeItem('sl_thingsboard_token');

    let id = window.localStorage.getItem(INSTALLATION_ID_KEY);
    if (!id) {
      const rand =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().slice(0, 12)
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      id = `node-${rand}`;
      window.localStorage.setItem(INSTALLATION_ID_KEY, id);
    }
    return id;
  } catch {
    return 'web-ephemeral';
  }
}

export async function getThingsBoardStatus(): Promise<ThingsBoardStatus> {
  const fallback: ThingsBoardStatus = {
    configured: false,
    integrationMode: 'THINGSBOARD_CLOUD_HTTP_INTEGRATION',
    deviceIdentityModel: 'per-installation',
    host: 'thingsboard.cloud',
    secretEnvVar: 'THINGSBOARD_HTTP_INTEGRATION_KEY',
    browserStorageAllowed: false,
  };

  try {
    const reply = await fetchThingsBoardJson('/api/iot/thingsboard/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!reply?.data) return fallback;
    return {
      ...fallback,
      ...reply.data,
    } as ThingsBoardStatus;
  } catch {
    return fallback;
  }
}

export async function sendTestEventDetailed(orgId?: string): Promise<ThingsBoardDeliveryResult> {
  try {
    const reply = await fetchThingsBoardJson('/api/iot/thingsboard/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        installationId: getInstallationDeviceId(),
        orgId: orgId || 'ADMIN_TEST',
        source: 'ADMIN_DIAGNOSTIC_TEST',
      }),
    });

    if (!reply) {
      return {
        ok: false,
        configured: false,
        status: 'NETWORK_ERROR',
        error: 'Unable to reach SafetyLink ThingsBoard server bridge (api.safetylink.online).',
      };
    }

    const data = reply.data || {};
    return {
      ok: Boolean(reply.ok && data.ok),
      configured: Boolean(data.configured),
      status: data.status || (reply.ok ? 'DELIVERED' : 'UPSTREAM_REJECTED'),
      mode: data.mode,
      host: data.host,
      deviceName: data.deviceName,
      upstreamStatus: data.upstreamStatus ?? reply.status,
      deliveredAt: data.deliveredAt,
      backendSource: data.backendSource || reply.baseUrl,
      error: data.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      configured: false,
      status: 'NETWORK_ERROR',
      error: err?.message || 'Unable to reach SafetyLink ThingsBoard server proxy.',
    };
  }
}

/** Backwards-compatible boolean wrapper — strictly reflects real server delivery, never mocks true. */
export const sendTestEvent = async (_legacyUnused?: string): Promise<boolean> => {
  const result = await sendTestEventDetailed();
  return result.ok;
};

export async function pushIncidentTelemetry(
  telemetry: ThingsBoardIncidentTelemetry
): Promise<ThingsBoardDeliveryResult> {
  try {
    const reply = await fetchThingsBoardJson('/api/iot/thingsboard/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        installationId: getInstallationDeviceId(),
        ...telemetry,
      }),
    });

    if (!reply) {
      return {
        ok: false,
        configured: false,
        status: 'NETWORK_ERROR',
        error: 'Unable to reach SafetyLink ThingsBoard server bridge (api.safetylink.online).',
      };
    }

    const data = reply.data || {};
    return {
      ok: Boolean(reply.ok && data.ok),
      configured: Boolean(data.configured),
      status: data.status || (reply.ok ? 'DELIVERED' : 'UPSTREAM_REJECTED'),
      mode: data.mode,
      host: data.host,
      deviceName: data.deviceName,
      upstreamStatus: data.upstreamStatus ?? reply.status,
      deliveredAt: data.deliveredAt,
      backendSource: data.backendSource || reply.baseUrl,
      error: data.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      configured: false,
      status: 'NETWORK_ERROR',
      error: err?.message || 'Unable to reach SafetyLink ThingsBoard server proxy.',
    };
  }
}
