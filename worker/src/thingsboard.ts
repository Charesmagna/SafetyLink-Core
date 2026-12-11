/**
 * SafetyLink Cloudflare Worker — ThingsBoard Cloud Bridge
 *
 * Supports both ThingsBoard Cloud ingestion patterns securely (server-side only):
 * 1. ThingsBoard Cloud HTTP Integration (`THINGSBOARD_HTTP_INTEGRATION_URL` or `THINGSBOARD_HTTP_INTEGRATION_KEY`)
 *    -> POST https://<host>/api/v1/integrations/http/<key>
 * 2. ThingsBoard Cloud Device HTTP Telemetry API (`THINGSBOARD_DEVICE_TOKEN` or `THINGSBOARD_ACCESS_TOKEN`)
 *    -> POST https://<host>/api/v1/<accessToken>/telemetry
 *
 * Security & Reliability:
 * - Strict HTTPS allowlist limited to `thingsboard.cloud`, `eu.thingsboard.cloud`, and `*.thingsboard.cloud`.
 * - Bounded 8-second upstream timeout; never blocks or breaks emergency SMS/Voice/FCM dispatch.
 * - Never fabricates delivery success: reflects real upstream HTTP status and error details.
 */

export interface ThingsBoardEnv {
  THINGSBOARD_HTTP_INTEGRATION_KEY?: string;
  THINGSBOARD_HTTP_INTEGRATION_URL?: string;
  THINGSBOARD_DEVICE_TOKEN?: string;
  THINGSBOARD_ACCESS_TOKEN?: string;
  THINGSBOARD_HOST?: string;
  THINGSBOARD_HTTP_HEADER_NAME?: string;
  THINGSBOARD_HTTP_HEADER_VALUE?: string;
}

export type ThingsBoardMode =
  | 'THINGSBOARD_CLOUD_HTTP_INTEGRATION'
  | 'THINGSBOARD_CLOUD_DEVICE_TELEMETRY';

export interface ResolvedThingsBoardConfig {
  configured: boolean;
  endpoint: string | null;
  host: string;
  mode: ThingsBoardMode;
  secretEnvVar: string;
  configError?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
}

export interface ThingsBoardForwardInput {
  installationId?: string;
  deviceId?: string;
  nodeKey?: string;
  event?: string;
  incidentId?: string;
  orgId?: string;
  triggeredBy?: string;
  lat?: number | null;
  lng?: number | null;
  description?: string;
  source?: string;
  isTest?: boolean;
}

export interface ThingsBoardForwardResult {
  ok: boolean;
  configured: boolean;
  status: 'DELIVERED' | 'UNCONFIGURED' | 'UPSTREAM_REJECTED' | 'NETWORK_ERROR';
  mode: ThingsBoardMode;
  host: string;
  deviceName?: string;
  upstreamStatus?: number;
  deliveredAt?: string;
  error?: string;
}

function isAllowedThingsBoardHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'thingsboard.cloud' ||
    lower === 'eu.thingsboard.cloud' ||
    lower.endsWith('.thingsboard.cloud')
  );
}

function resolveAllowedHost(rawHost?: string): string {
  const cleaned = String(rawHost || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  if (cleaned && isAllowedThingsBoardHost(cleaned)) {
    return cleaned;
  }
  return 'thingsboard.cloud';
}

function parseExplicitUrl(rawUrl: string, secretEnvVar: string): ResolvedThingsBoardConfig {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || !isAllowedThingsBoardHost(parsed.hostname)) {
      return {
        configured: false,
        endpoint: null,
        host: 'disallowed-host',
        mode: 'THINGSBOARD_CLOUD_HTTP_INTEGRATION',
        secretEnvVar,
        configError:
          'ThingsBoard URL must use HTTPS on thingsboard.cloud or eu.thingsboard.cloud.',
      };
    }
    const isDeviceTelemetry = /\/api\/v1\/[^/]+\/telemetry\/?$/i.test(parsed.pathname);
    return {
      configured: true,
      endpoint: parsed.toString(),
      host: parsed.hostname,
      mode: isDeviceTelemetry
        ? 'THINGSBOARD_CLOUD_DEVICE_TELEMETRY'
        : 'THINGSBOARD_CLOUD_HTTP_INTEGRATION',
      secretEnvVar,
    };
  } catch {
    return {
      configured: false,
      endpoint: null,
      host: 'invalid-url',
      mode: 'THINGSBOARD_CLOUD_HTTP_INTEGRATION',
      secretEnvVar,
      configError: `${secretEnvVar} is not a valid HTTPS URL.`,
    };
  }
}

export function resolveThingsBoardConfig(env: ThingsBoardEnv): ResolvedThingsBoardConfig {
  const host = resolveAllowedHost(env.THINGSBOARD_HOST);
  const customHeaderName = String(env.THINGSBOARD_HTTP_HEADER_NAME || '').trim();
  const customHeaderValue = String(env.THINGSBOARD_HTTP_HEADER_VALUE || '').trim();
  const headerExtra =
    customHeaderName && customHeaderValue
      ? { customHeaderName, customHeaderValue }
      : {};

  const rawUrl = String(env.THINGSBOARD_HTTP_INTEGRATION_URL || '').trim();
  if (rawUrl) {
    return {
      ...parseExplicitUrl(rawUrl, 'THINGSBOARD_HTTP_INTEGRATION_URL'),
      ...headerExtra,
    };
  }

  const rawKey = String(env.THINGSBOARD_HTTP_INTEGRATION_KEY || '').trim();
  if (rawKey) {
    // Gracefully handle operators pasting the full ThingsBoard Cloud URL into THINGSBOARD_HTTP_INTEGRATION_KEY
    if (/^https?:\/\//i.test(rawKey)) {
      return {
        ...parseExplicitUrl(rawKey, 'THINGSBOARD_HTTP_INTEGRATION_KEY'),
        ...headerExtra,
      };
    }
    return {
      configured: true,
      endpoint: `https://${host}/api/v1/integrations/http/${encodeURIComponent(rawKey)}`,
      host,
      mode: 'THINGSBOARD_CLOUD_HTTP_INTEGRATION',
      secretEnvVar: 'THINGSBOARD_HTTP_INTEGRATION_KEY',
      ...headerExtra,
    };
  }

  const deviceToken = String(
    env.THINGSBOARD_DEVICE_TOKEN || env.THINGSBOARD_ACCESS_TOKEN || ''
  ).trim();
  if (deviceToken) {
    if (/^https?:\/\//i.test(deviceToken)) {
      return {
        ...parseExplicitUrl(deviceToken, 'THINGSBOARD_DEVICE_TOKEN'),
        ...headerExtra,
      };
    }
    return {
      configured: true,
      endpoint: `https://${host}/api/v1/${encodeURIComponent(deviceToken)}/telemetry`,
      host,
      mode: 'THINGSBOARD_CLOUD_DEVICE_TELEMETRY',
      secretEnvVar: env.THINGSBOARD_DEVICE_TOKEN
        ? 'THINGSBOARD_DEVICE_TOKEN'
        : 'THINGSBOARD_ACCESS_TOKEN',
      ...headerExtra,
    };
  }

  return {
    configured: false,
    endpoint: null,
    host,
    mode: 'THINGSBOARD_CLOUD_HTTP_INTEGRATION',
    secretEnvVar: 'THINGSBOARD_HTTP_INTEGRATION_KEY',
  };
}

function sanitizeUpstreamError(rawText: string): string {
  const cleaned = String(rawText || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 180);
}

export async function forwardThingsBoardTelemetry(
  env: ThingsBoardEnv,
  input: ThingsBoardForwardInput
): Promise<ThingsBoardForwardResult> {
  const cfg = resolveThingsBoardConfig(env);
  if (!cfg.configured || !cfg.endpoint) {
    return {
      ok: false,
      configured: false,
      status: 'UNCONFIGURED',
      mode: cfg.mode,
      host: cfg.host,
      error:
        cfg.configError ||
        'ThingsBoard Cloud is not configured on the Cloudflare Worker. Set THINGSBOARD_HTTP_INTEGRATION_KEY (or THINGSBOARD_HTTP_INTEGRATION_URL / THINGSBOARD_DEVICE_TOKEN) in Cloudflare Worker secrets.',
    };
  }

  const rawInstallId = String(
    input.installationId || input.deviceId || input.nodeKey || 'safetylink-node'
  )
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 64);
  const deviceName = rawInstallId
    ? rawInstallId.startsWith('SL-')
      ? rawInstallId
      : `SL-${rawInstallId}`
    : 'SL-installation-default';

  const ts = Date.now();
  const isTest = Boolean(input.isTest);
  const eventName = isTest
    ? 'connectivity_test'
    : String(input.event || 'panic').slice(0, 48);

  const values: Record<string, string | number | boolean> = {
    deviceName,
    deviceType: 'SafetyLinkInstallation',
    event: eventName,
    orgId: String(input.orgId || 'INDIVIDUAL').slice(0, 64),
    triggeredBy: String(input.triggeredBy || 'SafetyLink Operator').slice(0, 80),
    description: String(
      input.description ||
        (isTest
          ? 'SafetyLink server-side ThingsBoard Cloud verification event'
          : 'SafetyLink emergency telemetry')
    ).slice(0, 240),
    source: String(input.source || 'SAFETYLINK_WORKER_BRIDGE').slice(0, 64),
    isTest,
  };

  if (input.incidentId) {
    values.incidentId = String(input.incidentId).slice(0, 80);
  }
  if (typeof input.lat === 'number' && Number.isFinite(input.lat)) {
    values.latitude = input.lat;
  }
  if (typeof input.lng === 'number' && Number.isFinite(input.lng)) {
    values.longitude = input.lng;
  }

  const payload =
    cfg.mode === 'THINGSBOARD_CLOUD_DEVICE_TELEMETRY'
      ? { ts, values }
      : { ts, ...values };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'SafetyLink-Core-ThingsBoard-Bridge/2.0',
  };
  if (cfg.customHeaderName && cfg.customHeaderValue) {
    headers[cfg.customHeaderName] = cfg.customHeaderValue;
  }

  try {
    const upstream = await fetch(cfg.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });

    if (!upstream.ok) {
      const detail = sanitizeUpstreamError(await upstream.text().catch(() => ''));
      const hint =
        upstream.status === 401 || upstream.status === 403
          ? ' Verify your ThingsBoard secret/header or check if EU region (eu.thingsboard.cloud) is required.'
          : upstream.status === 404
            ? ' Endpoint not found on ThingsBoard Cloud — verify your HTTP Integration URL/key or Device Access Token and region (thingsboard.cloud vs eu.thingsboard.cloud).'
            : '';
      return {
        ok: false,
        configured: true,
        status: 'UPSTREAM_REJECTED',
        mode: cfg.mode,
        host: cfg.host,
        deviceName,
        upstreamStatus: upstream.status,
        error: `ThingsBoard Cloud rejected event (HTTP ${upstream.status})${detail ? `: ${detail}` : ''}.${hint}`,
      };
    }

    return {
      ok: true,
      configured: true,
      status: 'DELIVERED',
      mode: cfg.mode,
      host: cfg.host,
      deviceName,
      upstreamStatus: upstream.status,
      deliveredAt: new Date().toISOString(),
    };
  } catch (err: any) {
    return {
      ok: false,
      configured: true,
      status: 'NETWORK_ERROR',
      mode: cfg.mode,
      host: cfg.host,
      deviceName,
      error: err?.message || `Failed reaching ThingsBoard Cloud (${cfg.host}).`,
    };
  }
}
