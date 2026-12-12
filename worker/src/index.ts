import { verifyForwarderSignature } from './pcm-auth';
import { checkCredentials, makeSession, tooManyFailures, recordAttempt } from './admin-auth';
import { adminAuthorised, adminSummary, adminUsers, adminDelete, adminRestoreCustomers } from './admin';
import { sendLoudAlarm } from './fcm';
import {
  saveDeviceToken,
  tokensForPhone,
  tokenStatusForPhone,
  pruneDeviceToken,
  phoneLookupVariants,
} from './device-tokens';
import {
  createQrLink,
  resolveQrLink,
  claimQrLink,
  getIncomingMutualLinks,
} from './qr-link';
import {
  handleWorkerLiveSafetyFeed,
  resolveFreeNewsArticleUrl,
} from './safety-feed';
import { executeDeepFindTool } from './deepfind';
import {
  forwardThingsBoardTelemetry,
  resolveThingsBoardConfig,
} from './thingsboard';
// SafetyLink Cloudflare Worker — Full Backend
// Hono framework, D1 database, all emergency dispatch routes

import { buildPayfastSignature } from './payfast';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  checkGatewayStaleAlert,
  extractMsisdn,
  gatewayNumber,
  getGatewayHealth,
  handleSmsGateDeliveryWebhook,
  inboundPcm,
  locatePcm,
  processPendingPcmRetries,
  recordGatewayHeartbeat,
  recordSmsGateOutbox,
  resolveSmsGateConfig,
  syncProfile,
} from './zero-airtime';

export interface Env {
  DB?: D1Database;
  RELEASES?: any;
  MEDIA?: any;
  FCM_SERVICE_ACCOUNT?: string;
  FREENEWSAPI_KEY?: string;
  BIGDATACLOUD_API_KEY?: string;
  SAFETYLINK_VERIFY_API_KEY?: string;
  DEEPFIND_API_KEY?: string;
  DFMA_API_KEY?: string;
  DFMA1?: string;
  IOT_WEBHOOK_SECRET?: string;
  // Auth
  JWT_SECRET: string;
  INTERNAL_API_SECRET: string;
  // Upstash Redis (Rate limiting & Deduplication)
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  ALERTS_ENABLED?: string;
  // Twilio
  TWILIO_SID: string;
  TWILIO_AUTH_TOKEN: string;
  TWILIO_NUMBER: string;
  // VAPI
  VAPI_PRIVATE_KEY: string;
  VAPI_PHONE_NUMBER_ID: string;
  VAPI_ASSISTANT_ID: string;
  // Africa's Talking
  AT_API_KEY: string;
  AT_USERNAME: string;
  // Bland.ai
  BLAND_API_KEY: string;
  TWILIO_WHATSAPP_FROM?: string;
  SMSGATE_USERNAME?: string;
  SMSGATE_PASSWORD?: string;
  SMSGATE_BASE_URL?: string;
  SMSGATE_DEVICE_ID?: string;
  SMSGATE_SIM_NUMBER?: string;
  SMSGATE_FALLBACK_SIM_NUMBER?: string;
  SMS_GATEWAY_API_URL?: string;
  SMS_GATEWAY_CLOUD_USERNAME?: string;
  SMS_GATEWAY_CLOUD_PASSWORD?: string;
  SMS_GATEWAY_CLOUD_DEVICE_ID?: string;
  SMS_GATEWAY_DEFAULT_SIM?: string;
  SMS_GATEWAY_WEBHOOK_SIGNING_KEY?: string;
  // Paystack & PayFast
  PAYSTACK_SECRET_KEY: string;
  PAYSTACK_PUBLIC_KEY: string;
  PAYFAST_MERCHANT_ID?: string;
  PAYFAST_MERCHANT_KEY?: string;
  PAYFAST_PASSPHRASE?: string;
  PAYFAST_SANDBOX?: string;
  // Cloudinary
  CLOUDINARY_KEY: string;
  CLOUDINARY_SECRET: string;
  CLOUDINARY_CLOUD: string;
  // Neon S3 — for audio/evidence file storage only
  AWS_ENDPOINT_URL_S3: string;
  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
  // Other
  RESPONSE_CENTRE_NUMBER: string;
  PIPEDREAM_WEBHOOK_URL: string;
  PCM_WEBHOOK_SECRET?: string;
  PCM_WEBHOOK_TOKEN?: string;
  RAIN_GATEWAY_MSISDN?: string;
  RECAPTCHA_SECRET: string;
  GEMINI_API_KEY?: string;
  // ThingsBoard Cloud IoT Telemetry (server-side secrets only)
  THINGSBOARD_HTTP_INTEGRATION_KEY?: string;
  THINGSBOARD_HTTP_INTEGRATION_URL?: string;
  THINGSBOARD_DEVICE_TOKEN?: string;
  THINGSBOARD_ACCESS_TOKEN?: string;
  THINGSBOARD_HOST?: string;
  THINGSBOARD_HTTP_HEADER_NAME?: string;
  THINGSBOARD_HTTP_HEADER_VALUE?: string;
}

export interface Variables {
  orgId: string;
  email: string;
  userId: string;
}

const app = new Hono<{ Bindings: Env; Variables: Variables }>();

// ── CORS (Strict Trusted-Origin Allowlist) ────────────────────────────────────
const ALLOWED_CORS_ORIGINS = new Set([
  'https://safetylink.online',
  'https://www.safetylink.online',
  'https://api.safetylink.online',
  'https://safetylink-core.pages.dev',
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
]);

const isTrustedCorsOrigin = (origin?: string | null): boolean => {
  if (!origin) return false;
  if (ALLOWED_CORS_ORIGINS.has(origin)) return true;
  try {
    const u = new URL(origin);
    if (u.protocol === 'https:' && (u.hostname.endsWith('.safetylink.online') || u.hostname.endsWith('.safetylink-core.pages.dev') || u.hostname.endsWith('.run.app'))) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
};

app.use('*', cors({
  origin: (origin) => (isTrustedCorsOrigin(origin) ? origin : ''),
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'Range', 'X-Profile-Token', 'X-PCM-Token', 'X-Signature', 'X-Hmac-Sha256', 'X-IoT-Token', 'X-Webhook-Secret', 'X-Internal-Secret'],
  exposeHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length', 'Content-Type'],
  credentials: true,
}));

// ── HELPERS ───────────────────────────────────────────────────────────────────
const hashPassword = async (password: string, salt: string) => {
  const data = new TextEncoder().encode(password + salt);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
};

const toB64Url = (input: string) =>
  btoa(unescape(encodeURIComponent(input))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const fromB64Url = (b64: string) => {
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return decodeURIComponent(escape(atob(norm)));
};

const makeToken = async (env: Env, payload: Record<string, any>): Promise<string> => {
  const secret = String(env.JWT_SECRET || '').trim();
  if (!secret) throw new Error('JWT_SECRET is not configured on the Worker.');
  const body = toB64Url(JSON.stringify({ ...payload, iat: Date.now(), exp: Date.now() + 7 * 86400_000 }));
  const sig = await hexHmac(secret, body);
  return `${body}.${sig}`;
};

const verifyToken = async (env: Env, token: string): Promise<any> => {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [body, givenSig] = parts;
    const secret = String(env.JWT_SECRET || '').trim();
    if (!secret) return null;
    const expectedSig = await hexHmac(secret, body);
    if (!safeEq(givenSig, expectedSig)) return null;
    const p = JSON.parse(fromB64Url(body));
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch {
    return null;
  }
};

const checkTrialExpired = async (db: D1Database, orgId: string) => {
  const cleanOrg = String(orgId || '').trim().toUpperCase();
  // Private/individual users are FREE — trial enforcement applies strictly to Organizations only.
  if (!cleanOrg || cleanOrg === 'INDIVIDUAL' || cleanOrg === 'PRIVATE' || cleanOrg === 'SL-ADMIN-0000') return false;
  const org = await db.prepare('SELECT created_at FROM organisations WHERE id = ?').bind(orgId).first() as { created_at: number } | null;
  if (!org) return false;
  return Date.now() - org.created_at > 29 * 86400_000;
};

const authMiddleware = async (c: any, next: any) => {
  const auth = c.req.header('Authorization');
  if (!auth?.startsWith('Bearer ')) return c.json({ error: 'Unauthorized' }, 401 as any);
  const payload = await verifyToken(c.env, auth.slice(7));
  if (!payload) return c.json({ error: 'Invalid or expired signed token' }, 401);
  if (payload.userId && c.env.DB) {
    const row: any = await c.env.DB.prepare('SELECT status, token_version FROM users WHERE id = ?').bind(payload.userId).first().catch(() => null);
    if (row && (row.status === 'suspended' || row.status === 'deactivated')) {
      return c.json({ error: `Account is ${row.status}. Contact SafetyLink Administrator.` }, 403);
    }
    if (row && typeof row.token_version === 'number' && typeof payload.tokenVersion === 'number' && row.token_version !== payload.tokenVersion) {
      return c.json({ error: 'Session revoked. Please sign in again.' }, 401);
    }
  }
  if (payload.orgId && await checkTrialExpired(c.env.DB, payload.orgId)) return c.json({ error: 'Trial expired', code: 'TRIAL_EXPIRED' }, 403);
  c.set('orgId', payload.orgId || '');
  c.set('email', payload.email || '');
  c.set('userId', payload.userId || '');
  await next();
};

// ── REVERSE GEOCODE ───────────────────────────────────────────────────────────
async function reverseGeocode(lat: number, lng: number): Promise<string> {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`, {
      headers: { 'User-Agent': 'SafetyLink-Emergency/1.0 (support@safetylink.online)' }
    });
    const d: any = await res.json();
    const a = d.address || {};
    const parts = [
      a.house_number && a.road ? `${a.house_number} ${a.road}` : a.road,
      a.suburb || a.neighbourhood,
      a.city || a.town || a.county,
    ].filter(Boolean);
    return parts.join(', ') || d.display_name || `${lat},${lng}`;
  } catch {
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}

// ── UPSTASH REDIS RATE LIMITING & DEDUPLICATION ──────────────────────────────
async function checkPanicRateLimit(
  env: Env,
  identifier: string,
  ttlSeconds = 60
): Promise<{ rateLimited: boolean; reason?: string }> {
  if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) {
    return { rateLimited: false };
  }

  const cleanId = String(identifier || 'unknown').replace(/[^a-zA-Z0-9_\-+]/g, '_').slice(0, 64);
  const key = `ratelimit:panic:${cleanId}`;
  const url = env.UPSTASH_REDIS_REST_URL.replace(/\/$/, '');

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000); // 2s fail-open safeguard for emergency resilience

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['SET', key, '1', 'EX', ttlSeconds, 'NX']),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      console.warn(`[RateLimit] Upstash returned status ${res.status}`);
      return { rateLimited: false };
    }

    const data = (await res.json()) as { result?: string | null };
    // 'OK' means new key was set -> allowed
    // null means key already existed -> throttled
    if (data.result === 'OK') {
      return { rateLimited: false };
    } else {
      return {
        rateLimited: true,
        reason: `Duplicate panic alert throttled: cooldown active for ${ttlSeconds} seconds`,
      };
    }
  } catch (err: any) {
    // Non-negotiable life safety rule: fail open if Redis/network has an issue
    console.error(`[RateLimit] Error querying Upstash Redis, failing open:`, err?.message || err);
    return { rateLimited: false };
  }
}

// ── EMERGENCY DISPATCH ────────────────────────────────────────────────────────
type AlertResult = { channel: string; provider: string; to: string; ok: boolean; status?: number; detail?: string };

const normalizePhone = (raw: string): string => {
  let n = String(raw || '').replace(/[^0-9+]/g, '');
  if (!n) return '';
  if (n.startsWith('+')) return n;
  if (n.startsWith('00')) return '+' + n.slice(2);
  if (n.startsWith('0') && n.length === 10) return '+27' + n.slice(1);
  if (n.startsWith('27')) return '+' + n;
  return '+' + n;
};

async function checkSmsCooldownD1(env: Env, callerKey: string, recipient: string, cooldownMs = 5 * 60_000): Promise<boolean> {
  if (!env.DB) return false;
  try {
    await env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS sl_sms_dedupe (dedupe_key TEXT PRIMARY KEY, sent_at INTEGER NOT NULL)'
    ).run();
    const key = `${callerKey}::${recipient}`.slice(0, 128);
    const now = Date.now();
    const row = await env.DB.prepare('SELECT sent_at FROM sl_sms_dedupe WHERE dedupe_key = ?').bind(key).first<{ sent_at: number }>();
    if (row && now - Number(row.sent_at || 0) < cooldownMs) {
      return true; // throttled within 5-minute cooldown
    }
    await env.DB.prepare(
      'INSERT INTO sl_sms_dedupe (dedupe_key, sent_at) VALUES (?, ?) ON CONFLICT(dedupe_key) DO UPDATE SET sent_at=excluded.sent_at'
    ).bind(key, now).run();
    return false;
  } catch {
    return false; // fail open for life-safety
  }
}

async function fireAllAlerts(
  env: Env,
  { callerNumber, callerName, lat, lng, address, extraContacts = [], skipVoiceTo = [], providers = {}, preferFcmOnline = false, smsCooldownMinutes = 5 }: {
    callerNumber: string; callerName: string; lat?: number; lng?: number; address?: string;
    extraContacts?: string[]; skipVoiceTo?: string[]; providers?: any;
    preferFcmOnline?: boolean; smsCooldownMinutes?: number;
  }
): Promise<AlertResult[]> {
  const location = address || (lat ? await reverseGeocode(lat, lng!) : 'Location unknown');
  const mapsLink = lat ? `https://maps.google.com/?q=${lat},${lng}` : '';
  const smsBody = [
    'SAFETYLINK PANIC ALERT',
    `${callerName || callerNumber || 'A SafetyLink user'} pressed the panic button.`,
    `Location: ${location}`,
    mapsLink ? `Map: ${mapsLink}` : '',
    callerNumber ? `Call back: ${callerNumber}` : '',
    'Please respond now.',
  ].filter(Boolean).join('\n').slice(0, 600);

  // Per-user keys (entered in app Settings) override server secrets
  const tw = { sid: providers?.twilio?.sid || env.TWILIO_SID, token: providers?.twilio?.token || env.TWILIO_AUTH_TOKEN, from: providers?.twilio?.from || env.TWILIO_NUMBER, waFrom: providers?.twilio?.waFrom || (env as any).TWILIO_WHATSAPP_FROM || providers?.twilio?.from || env.TWILIO_NUMBER };
  const vp = { key: providers?.vapi?.key || env.VAPI_PRIVATE_KEY, phoneId: providers?.vapi?.phoneNumberId || env.VAPI_PHONE_NUMBER_ID, assistantId: providers?.vapi?.assistantId || env.VAPI_ASSISTANT_ID };
  const at = { key: providers?.at?.key || env.AT_API_KEY, username: providers?.at?.username || env.AT_USERNAME };
  const bl = { key: providers?.bland?.key || env.BLAND_API_KEY };

  const rainGateway = normalizePhone(env.RAIN_GATEWAY_MSISDN || '');
  const all = Array.from(new Set([
    ...extraContacts.map(normalizePhone),
    normalizePhone(env.RESPONSE_CENTRE_NUMBER || '+27739441222'),
  ].filter(n => Boolean(n) && (!rainGateway || n !== rainGateway))));
  const skipVoice = new Set(skipVoiceTo.map(normalizePhone));
  const voiceTargets = all.filter(n => !skipVoice.has(n));
  const cooldownMs = Math.max(0, Math.min(30, Number(smsCooldownMinutes) || 5)) * 60_000;
  const callerDedupeKey = normalizePhone(callerNumber || '') || callerName || 'anon';

  const results: AlertResult[] = [];
  const attempt = async (channel: string, provider: string, to: string, fn: () => Promise<Response>): Promise<boolean> => {
    try {
      const r = await fn();
      const text = (await r.text().catch(() => '')).slice(0, 180);
      results.push({ channel, provider, to, ok: r.ok, status: r.status, detail: r.ok ? undefined : text });
      if (!r.ok) console.error(`[${provider} ${channel}] ${r.status} ${text}`);
      return r.ok;
    } catch (e: any) {
      results.push({ channel, provider, to, ok: false, detail: String(e?.message || e).slice(0, 180) });
      console.error(`[${provider} ${channel}]`, e);
      return false;
    }
  };

  const twAuth = tw.sid && tw.token ? btoa(`${tw.sid}:${tw.token}`) : '';
  const twPost = (path: string, params: Record<string, string>) =>
    fetch(`https://api.twilio.com/2010-04-01/Accounts/${tw.sid}/${path}.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${twAuth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });

  const spoken = `SafetyLink emergency alert. ${callerName || 'A user'} has triggered a panic. Location: ${location}. Please respond immediately.`;

  await Promise.allSettled(all.map(async (to) => {
    // 1) Push Notification: High-priority DATA-ONLY FCM loud alarm is ALWAYS part of emergency dispatch
    let fcmDelivered = false;
    if ((env as any).FCM_SERVICE_ACCOUNT && (env as any).DB) {
      try {
        const tokens = await tokensForPhone((env as any).DB, to);
        await Promise.allSettled(tokens.map(async (devToken) => {
          const alarmTitle = '🚨 EMERGENCY: SafetyLink Alert';
          const alarmBody = `${callerName || callerNumber || 'A SafetyLink user'} pressed panic! Location: ${location}`;
          const fcmRes = await sendLoudAlarm((env as any).FCM_SERVICE_ACCOUNT, devToken, alarmTitle, alarmBody, {
            callerName: String(callerName || callerNumber || 'SafetyLink User'),
            callerNumber: String(callerNumber || ''),
            location: String(location || 'Location unknown'),
            triggerSource: 'ONLINE_PANIC',
            ...(typeof lat === 'number' ? { lat: String(lat) } : {}),
            ...(typeof lng === 'number' ? { lng: String(lng) } : {}),
          }).catch((e: any) => ({ ok: false, status: 500, error: String(e?.message || e), unregistered: false }));
          if (fcmRes.ok) fcmDelivered = true;
          if (!fcmRes.ok && fcmRes.unregistered) {
            await pruneDeviceToken((env as any).DB, devToken);
          }
          results.push({
            channel: 'FCM_LOUD_ALARM',
            provider: 'firebase',
            to,
            ok: fcmRes.ok,
            status: fcmRes.status,
            detail: fcmRes.ok ? 'Loud alarm ring sent to SafetyLink app' : fcmRes.error,
          });
        }));
      } catch (err: any) {
        console.warn('[FCM dispatch error]', err);
      }
    }

    // 2) SMS: Respect configurable online Data-First mode + 5-minute D1 SMS dedupe guard
    const skipSmsDueToFcm = preferFcmOnline && fcmDelivered;
    if (skipSmsDueToFcm) {
      results.push({ channel: 'SMS', provider: 'fcm_data_saver', to, ok: true, detail: 'Skipped SMS (contact alerted via free FCM Loud Alarm on internet data)' });
    } else {
      const smsThrottled = cooldownMs > 0 ? await checkSmsCooldownD1(env, callerDedupeKey, to, cooldownMs) : false;
      if (smsThrottled) {
        results.push({ channel: 'SMS', provider: 'd1_dedupe_5m', to, ok: true, detail: `SMS suppressed: already sent to ${to} within last ${Math.round(cooldownMs / 60000)} minutes` });
      } else {
        let smsOk = false;
        const sgCfg = resolveSmsGateConfig(env as any);
        if (sgCfg.configured) {
          try {
            const sgRes = await fetch(sgCfg.messagesUrl, {
              method: 'POST',
              headers: { Authorization: 'Basic ' + btoa(`${sgCfg.username}:${sgCfg.password}`), 'Content-Type': 'application/json' },
              body: JSON.stringify({
                textMessage: { text: smsBody },
                phoneNumbers: [to],
                ...(sgCfg.deviceId ? { deviceId: sgCfg.deviceId } : {}),
                ...(sgCfg.simNumber ? { simNumber: sgCfg.simNumber } : {}),
                withDeliveryReport: false,
                ttl: 1800,
                priority: 100,
              }),
            });
            const sgText = (await sgRes.text().catch(() => '')).slice(0, 300);
            let sgParsed: any = {};
            try { sgParsed = sgText ? JSON.parse(sgText) : {}; } catch { /* retain raw text */ }
            const sgMsgId = sgParsed?.id || sgParsed?.messageId || undefined;
            smsOk = sgRes.ok;
            if (smsOk && sgMsgId) {
              await recordSmsGateOutbox(env as any, {
                messageId: sgMsgId,
                recipientPhone: to,
                smsBody,
                simNumber: sgCfg.simNumber,
              });
            }
            results.push({
              channel: 'SMS',
              provider: 'smsgate',
              to,
              ok: sgRes.ok,
              status: sgRes.status,
              detail: sgRes.ok ? `QUEUED (id=${sgMsgId || 'n/a'}; awaiting handset confirmation)` : sgText.slice(0, 180),
            });
            if (!sgRes.ok) console.error(`[smsgate SMS] ${sgRes.status} ${sgText.slice(0, 180)}`);
          } catch (sgErr: any) {
            results.push({ channel: 'SMS', provider: 'smsgate', to, ok: false, detail: String(sgErr?.message || sgErr).slice(0, 180) });
            console.error('[smsgate SMS]', sgErr);
          }
        }
        if (!smsOk && twAuth && tw.from) smsOk = await attempt('SMS', 'twilio', to, () => twPost('Messages', { From: tw.from, To: to, Body: smsBody }));
        if (!smsOk && at.key && at.username) {
          await attempt('SMS', 'africastalking', to, () => fetch('https://api.africastalking.com/version1/messaging', {
            method: 'POST',
            headers: { apiKey: at.key, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ username: at.username, to, message: smsBody }).toString(),
          }));
        }
      }
    }

    // 3) WhatsApp via Twilio (only when TWILIO_WHATSAPP_FROM is explicitly configured)
    if (twAuth && (env as any).TWILIO_WHATSAPP_FROM) {
      await attempt('WHATSAPP', 'twilio', to, () => twPost('Messages', { From: `whatsapp:${tw.waFrom}`, To: `whatsapp:${to}`, Body: smsBody }));
    }

    // 4) Voice: ONE call per number. Vapi (AI) -> Twilio voice -> Bland, stopping at first success
    if (voiceTargets.includes(to)) {
      let called = false;
      if (vp.key && vp.phoneId) {
        const body: any = { phoneNumberId: vp.phoneId, customer: { number: to } };
        if (vp.assistantId) {
          body.assistantId = vp.assistantId;
          body.assistantOverrides = { firstMessage: `This is SafetyLink. ${callerName || 'A registered user'} has triggered a panic alert. Location: ${location}. Please respond immediately.` };
        } else {
          body.assistant = {
            firstMessage: `This is SafetyLink. ${callerName || 'A registered user'} has triggered a panic alert. Location: ${location}. Please respond immediately.`,
            model: { provider: 'openai', model: 'gpt-4o-mini', temperature: 0.2 },
            voice: { provider: '11labs', voiceId: '21m00Tcm4TlvDq8ikWAM' },
            maxDurationSeconds: 60,
          };
        }
        called = await attempt('VOICE', 'vapi', to, () => fetch('https://api.vapi.ai/call', {
          method: 'POST', headers: { Authorization: `Bearer ${vp.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }));
      }
      if (!called && twAuth && tw.from) {
        const safeSpokenXml = spoken
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&apos;');
        called = await attempt('VOICE', 'twilio', to, () => twPost('Calls', { From: tw.from, To: to, Twiml: `<Response><Say voice="alice">${safeSpokenXml}</Say><Pause length="1"/><Say voice="alice">${safeSpokenXml}</Say></Response>` }));
      }
      if (!called && bl.key && bl.key !== 'not_provided') {
        await attempt('VOICE', 'bland', to, () => fetch('https://api.bland.ai/v1/calls', {
          method: 'POST', headers: { authorization: bl.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone_number: to, task: `Tell the person: ${spoken} Then ask them to confirm they will respond.`, max_duration: 2, wait_for_greeting: true }),
        }));
      }
    }
  }));

  if (env.PIPEDREAM_WEBHOOK_URL) {
    await attempt('WEBHOOK', 'pipedream', 'n/a', () => fetch(env.PIPEDREAM_WEBHOOK_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'PANIC_TRIGGERED', callerNumber, callerName, location, lat, lng, timestamp: new Date().toISOString() }),
    }));
  }
  return results;
}

// ── DB INIT ───────────────────────────────────────────────────────────────────
// Latest APKs served from R2:
// - Official Stable SafetyLink Version 1 (/download/v1/safetylink.apk & /download/safetylink.apk) -> safetylink-latest.apk (full-featured main build)
// - SafetyLink Beta (/download/beta/safetylink.apk & compatibility alias /download/v2/safetylink.apk) -> safetylink-beta-latest.apk (rolling from v1.1.1218+)
const dl = (key: string, file: string, fallbackKey?: string) => async (c: any) => {
  const releases = (c.env as any).RELEASES;
  const obj = (await releases?.get(key)) || (fallbackKey ? await releases?.get(fallbackKey) : null);
  if (!obj) return c.json({ error: 'Not published yet' }, 404);
  return new Response(obj.body, { headers: { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': `attachment; filename="${file}"`, 'Content-Length': String(obj.size), 'Cache-Control': 'no-cache' } });
};
app.get('/download/beta/safetylink.apk', dl('safetylink-beta-latest.apk', 'SafetyLink-Beta.apk', 'safetylink-latest.apk'));
app.get('/download/v1/safetylink.apk', dl('safetylink-latest.apk', 'SafetyLink.apk', 'safetylink-v1-latest.apk'));
app.get('/download/lite/safetylink-lite.apk', dl('safetylink-lite-latest.apk', 'SafetyLink-Lite.apk'));

const dlExe = (key: string, file: string, fallbackKey?: string) => async (c: any) => {
  const releases = (c.env as any).RELEASES;
  const obj = (await releases?.get(key)) || (fallbackKey ? await releases?.get(fallbackKey) : null);
  if (!obj) {
    return c.redirect('https://github.com/Charesmagna/SafetyLink-Core/releases', 302);
  }
  return new Response(obj.body, {
    headers: {
      'Content-Type': 'application/vnd.microsoft.portable-executable',
      'Content-Disposition': `attachment; filename="${file}"`,
      'Content-Length': String(obj.size),
      'Cache-Control': 'no-cache',
    },
  });
};
app.get('/download/windows/x64', dlExe('safetylink-win-x64-latest.exe', 'SafetyLink-Setup-win-x64.exe'));
app.get('/download/windows/ia32', dlExe('safetylink-win-ia32-latest.exe', 'SafetyLink-Setup-win-ia32.exe'));
app.get('/download/windows/arm64', dlExe('safetylink-win-arm64-latest.exe', 'SafetyLink-Setup-win-arm64.exe'));

app.get('/download/safetylink.apk', async (c) => {
  const obj: any = (await (c.env as any).RELEASES?.get('safetylink-latest.apk')) || (await (c.env as any).RELEASES?.get('safetylink-v1-latest.apk'));
  if (!obj) return c.json({ error: 'No release available yet' }, 404 as any);
  return new Response(obj.body, {
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="SafetyLink.apk"',
      'Content-Length': String(obj.size),
      'Cache-Control': 'no-cache',
    },
  });
});

// SafetyLink Beta APK compatibility alias (Internal testing track)
app.get('/download/v2/safetylink.apk', async (c) => {
  const obj: any =
    (await (c.env as any).RELEASES?.get('safetylink-beta-latest.apk')) ||
    (await (c.env as any).RELEASES?.get('safetylink-v2-latest.apk')) ||
    (await (c.env as any).RELEASES?.get('safetylink-latest.apk'));
  if (!obj) return c.json({ error: 'No beta build available yet' }, 404 as any);
  return new Response(obj.body, {
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="SafetyLink-Beta.apk"',
      'Content-Length': String(obj.size),
      'Cache-Control': 'no-cache',
    },
  });
});

app.get('/api/app/latest', async (c) => {
  const [v1Obj, betaObj, liteObj]: any[] = await Promise.all([
    (c.env as any).RELEASES?.get('versions/index.json'),
    (c.env as any).RELEASES?.get('versions-beta/index.json'),
    (c.env as any).RELEASES?.get('versions-lite/index.json'),
  ]);
  const v1List = v1Obj ? await v1Obj.json().catch(() => []) : [];
  const betaList = betaObj ? await betaObj.json().catch(() => []) : [];
  const liteList = liteObj ? await liteObj.json().catch(() => []) : [];
  const latest = Array.isArray(v1List) && v1List.length > 0 ? v1List[0] : (Array.isArray(betaList) && betaList.length > 0 ? betaList[0] : null);
  const latestBeta = Array.isArray(betaList) && betaList.length > 0 ? betaList[0] : latest;
  const latestLite = Array.isArray(liteList) && liteList.length > 0 ? liteList[0] : null;
  return c.json({
    version: latest?.version || '1.1',
    channel: 'official',
    apkUrl: 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/safetylink.apk',
    downloadUrl: 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/safetylink.apk',
    liteApkUrl: 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/lite/safetylink-lite.apk',
    liteVersion: latestLite?.version || latest?.version || '1.1',
    betaApkUrl: 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/beta/safetylink.apk',
    betaVersion: latestBeta?.version || latest?.version || '1.1',
    windows: {
      x64Url: 'https://api.safetylink.online/download/windows/x64',
      ia32Url: 'https://api.safetylink.online/download/windows/ia32',
      arm64Url: 'https://api.safetylink.online/download/windows/arm64',
    },
    notes: 'SafetyLink Official Release',
    date: latest?.date || new Date().toISOString()
  });
});

app.get('/api/app/versions', async (c) => {
  const obj: any =
    (await (c.env as any).RELEASES?.get('versions/index.json')) ||
    (await (c.env as any).RELEASES?.get('versions-beta/index.json'));
  const list = obj ? await obj.json().catch(() => []) : [];
  return c.json({ versions: Array.isArray(list) ? list : [] });
});

app.get('/api/app/beta/versions', async (c) => {
  const obj: any = await (c.env as any).RELEASES?.get('versions-beta/index.json');
  const list = obj ? await obj.json().catch(() => []) : [];
  return c.json({ versions: Array.isArray(list) ? list : [] });
});

// Device FCM Token Registration for Android Push Ringing (supports multi-device & E.164 normalization)
app.post('/api/device/token', async (c) => {
  const profileToken = c.req.header('X-Profile-Token') || '';
  const body: any = await c.req.json().catch(() => ({}));
  const rawPhone = String(body.phone || '').trim();
  const token = String(body.token || '').trim();
  if (!rawPhone || !token || token.length < 20) {
    return c.json({ error: 'Valid phone and FCM device token are required' }, 400);
  }
  if (!c.env.DB) return c.json({ error: 'Database not configured' }, 503);

  const saved = await saveDeviceToken(c.env.DB, rawPhone, token, profileToken);
  if (!saved.saved) return c.json({ error: 'Invalid phone number format' }, 400);

  return c.json({
    ok: true,
    registered: true,
    phone: saved.phone,
    tokenPrefix: token.slice(0, 12),
    updatedAt: Date.now(),
  });
});

// Check whether a SafetyLink contact phone has an active FCM device token registered (never exposes raw tokens)
app.get('/api/device/token/status', async (c) => {
  const rawPhone = String(c.req.query('phone') || '').trim();
  if (!rawPhone) return c.json({ error: 'phone query parameter is required' }, 400);
  if (!c.env.DB) return c.json({ error: 'Database not configured' }, 503);
  const st = await tokenStatusForPhone(c.env.DB, rawPhone);
  return c.json({
    ok: true,
    fcmConfigured: !!(c.env as any).FCM_SERVICE_ACCOUNT,
    ...st,
  });
});

// Batch live FCM registration status check for all emergency contacts (never exposes raw tokens)
app.post('/api/device/tokens/status', async (c) => {
  if (!c.env.DB) return c.json({ ok: false, error: 'Database not configured' }, 503);
  const body: any = await c.req.json().catch(() => ({}));
  const rawPhones: string[] = Array.isArray(body?.phones)
    ? body.phones.map((p: any) => String(p || '').trim()).filter(Boolean).slice(0, 25)
    : [];
  const fcmConfigured = !!(c.env as any).FCM_SERVICE_ACCOUNT;
  const statuses = await Promise.all(
    rawPhones.map(async (raw) => {
      const st = await tokenStatusForPhone(c.env.DB, raw);
      return { inputPhone: raw, ...st };
    }),
  );
  const linkedCount = statuses.filter((s) => s.registered).length;
  const totalDevices = statuses.reduce((sum, s) => sum + (s.deviceCount || 0), 0);
  return c.json({
    ok: true,
    fcmConfigured,
    checkedAt: Date.now(),
    linkedCount,
    totalDevices,
    statuses,
  });
});

// Send a real high-priority data-only FCM loud ring test to a registered SafetyLink phone
app.post('/api/fcm/test-ring', async (c) => {
  if (!(c.env as any).FCM_SERVICE_ACCOUNT) {
    return c.json({ ok: false, error: 'FCM_SERVICE_ACCOUNT is not configured on this server' }, 503);
  }
  if (!c.env.DB) return c.json({ ok: false, error: 'Database not configured' }, 503);
  const body: any = await c.req.json().catch(() => ({}));
  const targetPhone = normalizePhone(body.phone || '');
  if (!targetPhone) return c.json({ ok: false, error: 'Valid target phone number is required' }, 400);

  // Per-phone 20s rate limit so anonymous callers cannot abuse loud-ring test endpoint
  try {
    await c.env.DB.prepare('CREATE TABLE IF NOT EXISTS sl_fcm_test_rl (phone TEXT PRIMARY KEY, last_at INTEGER NOT NULL)').run();
    const rlRow: any = await c.env.DB.prepare('SELECT last_at FROM sl_fcm_test_rl WHERE phone = ?').bind(targetPhone).first();
    if (rlRow && Date.now() - Number(rlRow.last_at || 0) < 20_000) {
      return c.json({ ok: false, error: 'Please wait 20 seconds before sending another test ring to this number.' }, 429);
    }
    await c.env.DB.prepare('INSERT INTO sl_fcm_test_rl (phone, last_at) VALUES (?, ?) ON CONFLICT(phone) DO UPDATE SET last_at=excluded.last_at')
      .bind(targetPhone, Date.now()).run();
  } catch {}

  const tokens = await tokensForPhone(c.env.DB, targetPhone);
  if (tokens.length === 0) {
    return c.json({
      ok: false,
      phone: targetPhone,
      deviceCount: 0,
      error: 'No SafetyLink Android app FCM token registered for this number yet. Open SafetyLink on that phone while signed in with this phone number.',
    }, 404);
  }

  const callerName = String(body.callerName || 'SafetyLink Diagnostic Test').slice(0, 80);
  const callerNumber = normalizePhone(body.callerNumber || '') || targetPhone;
  const location = String(body.location || 'FCM Live Loud Ring Verification').slice(0, 200);

  const deliveries: any[] = [];
  for (const devToken of tokens) {
    const fcmRes = await sendLoudAlarm(
      (c.env as any).FCM_SERVICE_ACCOUNT,
      devToken,
      '🚨 SafetyLink FCM Ring Test',
      `${callerName} triggered a live loud-alarm verification ring.`,
      {
        callerName,
        callerNumber,
        location,
        triggerSource: 'FCM_LIVE_TEST',
        isTest: 'true',
      },
    ).catch((e: any) => ({ ok: false, status: 500, error: String(e?.message || e), unregistered: false }));

    if (!fcmRes.ok && fcmRes.unregistered) {
      await pruneDeviceToken(c.env.DB, devToken);
    }
    deliveries.push({
      ok: fcmRes.ok,
      status: fcmRes.status,
      state: fcmRes.ok ? 'DELIVERED_TO_FCM' : (fcmRes.unregistered ? 'STALE_TOKEN_PRUNED' : 'FAILED'),
      error: fcmRes.error,
    });
  }

  const anyOk = deliveries.some((d) => d.ok);
  return c.json({
    ok: anyOk,
    phone: targetPhone,
    registeredDevices: tokens.length,
    results: deliveries,
  }, anyOk ? 200 : 502);
});

// ── QR CODE MUTUAL / 1-WAY CONTACT & FCM INSTANT-LINK ROUTES ────────────────
app.post('/api/link/create', async (c) => {
  if (!c.env.DB) return c.json({ ok: false, error: 'Database not configured' }, 503);
  const body: any = await c.req.json().catch(() => ({}));
  const out = await createQrLink(c.env.DB, body.phone || '', body.name || '');
  return c.json(out.json, out.status as any);
});

app.get('/api/link/resolve', async (c) => {
  if (!c.env.DB) return c.json({ ok: false, error: 'Database not configured' }, 503);
  const code = String(c.req.query('code') || '');
  const out = await resolveQrLink(c.env.DB, code);
  return c.json(out.json, out.status as any);
});

app.post('/api/link/claim', async (c) => {
  if (!c.env.DB) return c.json({ ok: false, error: 'Database not configured' }, 503);
  const body: any = await c.req.json().catch(() => ({}));
  const out = await claimQrLink(c.env.DB, body);
  return c.json(out.json, out.status as any);
});

app.get('/api/link/incoming', async (c) => {
  if (!c.env.DB) return c.json({ ok: false, error: 'Database not configured' }, 503);
  const phone = String(c.req.query('phone') || '');
  const ack = c.req.query('ack') === '1' || c.req.query('ack') === 'true';
  const out = await getIncomingMutualLinks(c.env.DB, phone, ack);
  return c.json(out.json, out.status as any);
});

// ── LIVE LOCAL SAFETY FEED (FreeNewsAPI.io + Fresh RSS + Open-Meteo) ────────
app.get('/api/safety-feed/live', async (c) => {
  const latRaw = c.req.query('lat');
  const lngRaw = c.req.query('lng');
  const query = c.req.query('query') || '';
  const radiusKm = Number(c.req.query('radiusKm') || 25);
  const origin = new URL(c.req.url).origin;
  const out = await handleWorkerLiveSafetyFeed(c.env, origin, {
    lat: latRaw !== undefined ? Number(latRaw) : undefined,
    lng: lngRaw !== undefined ? Number(lngRaw) : undefined,
    query,
    radiusKm,
    clientIp: c.req.header('CF-Connecting-IP') || '',
  });
  return c.json(out.json, out.status as any);
});

app.get('/api/safety-feed/article/:uuid', async (c) => {
  const uuid = c.req.param('uuid') || '';
  const apiKey = String((c.env as any).FREENEWSAPI_KEY || '').trim();
  const resolved = await resolveFreeNewsArticleUrl(apiKey, uuid);
  if (!resolved.ok || !resolved.url) {
    return c.json({ ok: false, error: resolved.error || 'Article not found' }, 404);
  }
  if (c.req.query('format') === 'json') {
    return c.json({ ok: true, url: resolved.url, article: resolved.article });
  }
  return c.redirect(resolved.url, 302);
});

// ── SAFETYLINK VERIFICATION & REUNIFICATION PROXY (secret from Worker Env) ──
const resolveWorkerVerifyKey = (env: Env): string =>
  String(env.SAFETYLINK_VERIFY_API_KEY || env.DEEPFIND_API_KEY || env.DFMA_API_KEY || env.DFMA1 || '').trim();

app.get('/api/intel/status', (c) => {
  const configured = Boolean(resolveWorkerVerifyKey(c.env));
  return c.json({ ok: true, configured });
});

app.post('/api/intel/lookup', async (c) => {
  try {
    const apiKey = resolveWorkerVerifyKey(c.env);
    const body = (await c.req.json().catch(() => ({}))) as any;
    const result = await executeDeepFindTool(apiKey, {
      tool: String(body?.tool || ''),
      params: body?.params && typeof body.params === 'object' ? body.params : {},
      file: body?.file && typeof body.file === 'object' ? body.file : undefined,
    });
    return c.json(result.json, result.status as any);
  } catch {
    return c.json({ ok: false, error: 'Verification request failed.' }, 500);
  }
});

app.post('/api/intel/face-match', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as any;
    const rawBase64 = String(body?.imageBase64 || '').trim();
    const mimeType = String(body?.mimeType || 'image/png').trim() || 'image/png';
    const extraHint = String(body?.hint || '').trim().slice(0, 200);

    if (!rawBase64 || rawBase64.length < 64) {
      return c.json({ ok: false, error: 'Please upload and crop a face photo first.' }, 400);
    }
    if (rawBase64.length > 15_000_000) {
      return c.json({ ok: false, error: 'Cropped face image is too large (max 10MB).' }, 413);
    }

    const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',')[1] : rawBase64;
    let summary = 'Face crop prepared and ready for multi-engine reverse search.';
    let visualCues: string[] = [];
    let searchKeywords: string[] = [];

    const apiKey = String(c.env.GEMINI_API_KEY || '').trim();
    if (apiKey) {
      try {
        const prompt =
          'You are a lawful SafetyLink family reunification and missing-person visual triage assistant. ' +
          "Do NOT attempt to guess a real person's private name or identity. " +
          'Instead, describe ONLY objective visible cues from this cropped photo that help match community missing-person alerts or responder descriptions: ' +
          'visible clothing colors/items, accessories (glasses, hat, jewelry, scarf), hair style/color, approximate background/setting (indoors, street, mall, vehicle), and lighting quality. ' +
          'Return strict JSON only with keys: summary (1-2 concise sentences), visualCues (array of 3-6 short objective strings), searchKeywords (array of 4-8 single lowercase keywords useful for matching missing-person descriptions).';

        const gRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'User-Agent': 'SafetyLink-Worker/1.0' },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: prompt },
                    { inline_data: { mime_type: mimeType, data: cleanBase64 } },
                  ],
                },
              ],
              generationConfig: { responseMimeType: 'application/json' },
            }),
          }
        );
        if (gRes.ok) {
          const gData: any = await gRes.json().catch(() => ({}));
          const rawText = (gData?.candidates?.[0]?.content?.parts || [])
            .map((p: any) => p?.text || '')
            .join('')
            .trim();
          if (rawText) {
            const parsed = JSON.parse(rawText);
            if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
              summary = parsed.summary.trim();
            }
            if (Array.isArray(parsed.visualCues)) {
              visualCues = parsed.visualCues.map((v: unknown) => String(v || '').trim()).filter(Boolean).slice(0, 8);
            }
            if (Array.isArray(parsed.searchKeywords)) {
              searchKeywords = parsed.searchKeywords
                .map((k: unknown) => String(k || '').trim().toLowerCase())
                .filter((k: string) => k.length >= 3)
                .slice(0, 12);
            }
          }
        }
      } catch {
        // Gracefully continue to local SafetyLink alert scan + reverse search engines
      }
    }

    if (extraHint) {
      const hintWords = extraHint
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3);
      searchKeywords = Array.from(new Set([...hintWords, ...searchKeywords])).slice(0, 15);
    }

    const safetyLinkMatches: Array<{
      id: string;
      title: string;
      description: string;
      category: string;
      severity: string;
      areaName: string;
      lat: number;
      lng: number;
      createdAt: number;
      matchedTerms: string[];
    }> = [];

    if (c.env.DB) {
      try {
        const dbRes = await c.env.DB.prepare(
          `SELECT id, title, description, category, severity, area_name, lat, lng, created_at
           FROM community_safety_reports
           WHERE status = 'ACTIVE'
           ORDER BY created_at DESC
           LIMIT 60`
        ).all();
        const rows = Array.isArray(dbRes?.results) ? (dbRes.results as any[]) : [];
        const priorityTerms = ['missing', 'person', 'child', 'lost', 'found', 'reunite', 'sighting', 'suspect', 'alert'];

        for (const row of rows) {
          const title = String(row?.title || '');
          const description = String(row?.description || '');
          const category = String(row?.category || 'ALERT');
          const areaName = String(row?.area_name || 'Local Area');
          const haystack = `${title} ${description} ${category} ${areaName}`.toLowerCase();

          const matchedTerms = searchKeywords.filter((kw) => haystack.includes(kw));
          const isPersonAlert = priorityTerms.some((pt) => haystack.includes(pt));

          if (matchedTerms.length > 0 || (isPersonAlert && extraHint.length === 0)) {
            safetyLinkMatches.push({
              id: String(row?.id || ''),
              title,
              description,
              category,
              severity: String(row?.severity || 'MEDIUM'),
              areaName,
              lat: Number(row?.lat) || 0,
              lng: Number(row?.lng) || 0,
              createdAt: Number(row?.created_at) || Date.now(),
              matchedTerms: matchedTerms.length > 0 ? matchedTerms : ['active person alert'],
            });
          }
        }
        safetyLinkMatches.sort((a, b) => b.matchedTerms.length - a.matchedTerms.length || b.createdAt - a.createdAt);
      } catch {
        // Non-fatal if community_safety_reports table is not present in D1 yet
      }
    }

    return c.json({
      ok: true,
      tool: 'face-reverse-search',
      data: {
        summary,
        visualCues,
        searchKeywords,
        safetyLinkMatches: safetyLinkMatches.slice(0, 8),
        engines: [
          {
            id: 'google-lens',
            name: 'Google Lens',
            desc: 'Best all-round reverse image & visual match across the web',
            url: 'https://lens.google.com/',
          },
          {
            id: 'yandex-images',
            name: 'Yandex Images',
            desc: 'Strong facial & clothing visual similarity search across social sites',
            url: 'https://yandex.com/images/',
          },
          {
            id: 'facecheck-id',
            name: 'FaceCheck.ID',
            desc: 'Dedicated reverse face search engine for public profiles & news',
            url: 'https://facecheck.id/',
          },
          {
            id: 'pimeyes',
            name: 'PimEyes',
            desc: 'Deep public web face index for open-web photo matches',
            url: 'https://pimeyes.com/en',
          },
          {
            id: 'bing-visual',
            name: 'Bing Visual Search',
            desc: 'Alternative reverse photo engine for news & public pages',
            url: 'https://www.bing.com/visualsearch',
          },
        ],
      },
      fetchedAt: Date.now(),
    });
  } catch {
    return c.json({ ok: false, error: 'Reverse face search failed. Please try again.' }, 500);
  }
});

// Cloudflare R2 Media Stream & Download Routes (strictly isolated to MEDIA bucket; never exposes RELEASES backups)
async function getR2AssetFromEnv(env: any, rawKey: string, rangeHeader?: string | null) {
  let decoded = '';
  try { decoded = decodeURIComponent(rawKey); } catch { return null; }
  const key = decoded.replace(/^\/+/, '');
  if (!key || key.includes('..') || key.includes('\\') || /^(backups|versions|versions-beta)\//i.test(key) || /\.(sql|db|sqlite|env)$/i.test(key)) {
    return null;
  }
  const candidates = key.startsWith('Safetylink/') ? [key, key.replace(/^Safetylink\//, '')] : ['Safetylink/' + key, key];

  let parsedRange: { offset: number; length?: number; end?: number } | undefined;
  let rangeStart = 0;
  let hasEnd = false;
  let requestedEnd = 0;
  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const [s, e] = rangeHeader.replace(/^bytes=/, '').split('-');
    rangeStart = parseInt(s, 10) || 0;
    if (e && !isNaN(parseInt(e, 10))) {
      hasEnd = true;
      requestedEnd = parseInt(e, 10);
      parsedRange = { offset: rangeStart, length: Math.max(1, requestedEnd - rangeStart + 1) };
    } else {
      parsedRange = { offset: rangeStart };
    }
  }

  // Strictly serve public media from MEDIA bucket only (never RELEASES bucket where D1 SQL backups live)
  const bucket = env.MEDIA;
  if (!bucket) return null;
  for (const candidate of candidates) {
    const obj = parsedRange
      ? await bucket.get(candidate, { range: parsedRange }).catch(() => null)
      : await bucket.get(candidate).catch(() => null);
    if (obj) {
      return { obj, key: candidate, hasRange: Boolean(parsedRange), rangeStart, hasEnd, requestedEnd };
    }
  }
  return null;
}

app.get('/api/r2/assets', async (c) => {
  const rawPrefix = String(c.req.query('prefix') || 'Safetylink/').replace(/^\/+/, '');
  if (rawPrefix.includes('..') || /^(backups|versions|versions-beta)\/?/i.test(rawPrefix)) {
    return c.json({ success: false, assets: [], error: 'Invalid prefix' }, 400);
  }
  const prefix = rawPrefix;
  const bucket = c.env.MEDIA;
  if (!bucket) {
    return c.json({ success: false, assets: [], error: 'R2 media bucket binding not configured' }, 503);
  }
  const assets: any[] = [];
  const categories: Record<string, number> = {};
  let cursor: string | undefined;
  do {
    const listed: any = await bucket.list({ prefix, cursor, limit: 500 });
    for (const obj of listed?.objects || []) {
      const key = String(obj.key || '');
      if (!key || key.endsWith('/')) continue;
      const ext = key.split('.').pop()?.toLowerCase() || '';
      const category = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(ext)
        ? 'images'
        : ['mp4', 'webm', 'mov', 'avi', 'mkv', 'm4v'].includes(ext)
          ? 'videos'
          : ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a'].includes(ext)
            ? 'audio'
            : ['pdf', 'doc', 'docx', 'txt', 'md', 'xls', 'xlsx', 'csv'].includes(ext)
              ? 'documents'
              : 'other';
      categories[category] = (categories[category] || 0) + 1;
      const size = Number(obj.size || 0);
      assets.push({
        key,
        name: key.split('/').pop() || key,
        category,
        extension: ext,
        sizeBytes: size,
        sizeFormatted: size >= 1048576 ? `${(size / 1048576).toFixed(2)} MB` : size >= 1024 ? `${(size / 1024).toFixed(2)} KB` : `${size} B`,
        lastModified: obj.uploaded ? new Date(obj.uploaded).toISOString() : undefined,
        streamUrl: `/api/r2/stream/${encodeURIComponent(key)}`,
        downloadUrl: `/api/r2/download/${encodeURIComponent(key)}`,
      });
    }
    cursor = listed?.truncated ? listed.cursor : undefined;
  } while (cursor);

  return c.json({
    success: true,
    bucket: c.env.MEDIA ? 'media' : 'safetylink-releases',
    prefix,
    totalCount: assets.length,
    categories,
    assets,
  });
});

app.get('/api/r2/stream/*', async (c) => {
  const url = new URL(c.req.url);
  const path = url.pathname.replace(/^\/api\/r2\/stream\//, '');
  const rangeHeader = c.req.header('Range');
  const found = await getR2AssetFromEnv(c.env, path, rangeHeader);
  if (!found) {
    return c.json({ error: 'Asset not found in R2 storage' }, 404);
  }
  const { obj, key, hasRange, rangeStart, hasEnd, requestedEnd } = found;
  const ext = key.split('.').pop()?.toLowerCase() || '';
  const mimeMap: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    svg: 'image/svg+xml', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm',
    mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
    pdf: 'application/pdf', apk: 'application/vnd.android.package-archive'
  };
  const totalSize = Number(obj.size || 0);
  const headers: Record<string, string> = {
    'Content-Type': mimeMap[ext] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=86400',
    'Access-Control-Allow-Origin': '*',
  };
  if (hasRange && totalSize > 0) {
    const end = hasEnd ? Math.min(requestedEnd, totalSize - 1) : totalSize - 1;
    const len = Math.max(0, end - rangeStart + 1);
    headers['Content-Range'] = `bytes ${rangeStart}-${end}/${totalSize}`;
    headers['Content-Length'] = String(len);
    return new Response(obj.body, { status: 206, headers });
  }
  headers['Content-Length'] = String(totalSize);
  return new Response(obj.body, { status: 200, headers });
});

app.get('/api/r2/download/*', async (c) => {
  const url = new URL(c.req.url);
  const path = url.pathname.replace(/^\/api\/r2\/download\//, '');
  const found = await getR2AssetFromEnv(c.env, path, null);
  if (!found) {
    return c.json({ error: 'Asset not found in R2 storage' }, 404);
  }
  const { obj, key } = found;
  const filename = (key.split('/').pop() || 'download').replace(/["\\\r\n]/g, '');
  return new Response(obj.body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(obj.size),
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
    }
  });
});

async function handleR2Delete(c: any) {
  if (!(await adminAuthorised(c.env, c.req.raw))) {
    return c.json({ error: 'Superadmin authorisation required to delete R2 media files' }, 401 as any);
  }
  const body = (await c.req.json().catch(() => ({}))) as any;
  const rawKey = String(body?.key || c.req.query('key') || '').trim();
  const key = decodeURIComponent(rawKey).replace(/^\/+/, '');
  if (!key || key.includes('..') || key.endsWith('/')) {
    return c.json({ error: 'Valid R2 object key is required' }, 400 as any);
  }
  const candidates = key.startsWith('Safetylink/') ? [key, key.replace(/^Safetylink\//, '')] : [key, 'Safetylink/' + key];
  const deletedFrom: string[] = [];
  for (const [label, bucket] of [['media', c.env.MEDIA], ['safetylink-releases', c.env.RELEASES]] as const) {
    if (!bucket) continue;
    for (const candidate of candidates) {
      try {
        const head = await bucket.head(candidate).catch(() => null);
        if (head) {
          await bucket.delete(candidate);
          deletedFrom.push(`${label}:${candidate}`);
        }
      } catch {}
    }
  }
  if (deletedFrom.length === 0) {
    // Attempt direct delete on primary bucket as idempotent fallback
    const primary = c.env.MEDIA || c.env.RELEASES;
    if (primary) {
      await primary.delete(key).catch(() => {});
      deletedFrom.push(`primary:${key}`);
    }
  }
  await c.env.DB?.prepare('INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), 'SUPERADMIN', 'R2_MEDIA_DELETE', key, JSON.stringify({ deletedFrom }), Date.now())
    .run()
    .catch(() => {});
  return c.json({ ok: true, key, deletedFrom });
}

app.delete('/api/r2/assets', async (c) => handleR2Delete(c));
app.post('/api/r2/delete', async (c) => handleR2Delete(c));


app.get('/api/init-db', async (c) => {
  const isAdmin = await adminAuthorised(c.env, c.req.raw);
  const internalSecret = String(c.env.INTERNAL_API_SECRET || '').trim();
  const givenInternal = String(
    c.req.header('X-Internal-Secret') ||
    (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '')
  ).trim();
  const internalOk = Boolean(internalSecret && givenInternal && safeEq(givenInternal, internalSecret));
  if (!isAdmin && !internalOk) {
    return c.json({ error: 'Unauthorised' }, 401 as any);
  }
  const initStatements = `
    CREATE TABLE IF NOT EXISTS organisations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      contact_name TEXT,
      contact_email TEXT UNIQUE,
      password_hash TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      org_id TEXT,
      username TEXT UNIQUE,
      email TEXT,
      phone TEXT,
      role TEXT DEFAULT 'User',
      last_seen INTEGER,
      lat REAL, lng REAL,
      sos_active INTEGER DEFAULT 0,
      created_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      org_id TEXT,
      user_id TEXT,
      type TEXT,
      lat REAL, lng REAL,
      resolved INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS org_join_requests (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      full_name TEXT,
      phone TEXT,
      email TEXT,
      requested_role TEXT DEFAULT 'Community Member',
      status TEXT DEFAULT 'PENDING',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor TEXT,
      action TEXT NOT NULL,
      target_id TEXT,
      details TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `;
  for (const stmt of initStatements.split(';')) {
    if (stmt.trim()) await c.env.DB!.prepare(stmt).run();
  }
  await c.env.DB!.prepare('ALTER TABLE users ADD COLUMN full_name TEXT').run().catch(() => {});
  await c.env.DB!.prepare('ALTER TABLE users ADD COLUMN phone TEXT').run().catch(() => {});
  await c.env.DB!.prepare('ALTER TABLE users ADD COLUMN password_hash TEXT').run().catch(() => {});
  await c.env.DB!.prepare("ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'active'").run().catch(() => {});
  await c.env.DB!.prepare('ALTER TABLE users ADD COLUMN app_version TEXT').run().catch(() => {});
  await c.env.DB!.prepare('ALTER TABLE users ADD COLUMN device_model TEXT').run().catch(() => {});
  await c.env.DB!.prepare('ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 1').run().catch(() => {});
  await c.env.DB!.prepare('ALTER TABLE users ADD COLUMN google_uid TEXT').run().catch(() => {});
  await c.env.DB!.prepare('ALTER TABLE users ADD COLUMN avatar_url TEXT').run().catch(() => {});

  return c.json({ ok: true });
});

let authSchemaEnsured = false;
async function ensureAuthSchema(db: D1Database): Promise<void> {
  if (authSchemaEnsured) return;
  try {
    await db.prepare(`CREATE TABLE IF NOT EXISTS organisations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      contact_name TEXT,
      contact_email TEXT UNIQUE,
      password_hash TEXT,
      created_at INTEGER NOT NULL
    )`).run().catch(() => {});
    await db.prepare(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      org_id TEXT,
      username TEXT UNIQUE,
      full_name TEXT,
      email TEXT,
      phone TEXT,
      role TEXT DEFAULT 'Community Member',
      password_hash TEXT,
      status TEXT DEFAULT 'active',
      app_version TEXT,
      device_model TEXT,
      token_version INTEGER DEFAULT 1,
      google_uid TEXT,
      avatar_url TEXT,
      last_seen INTEGER,
      lat REAL,
      lng REAL,
      sos_active INTEGER DEFAULT 0,
      created_at INTEGER
    )`).run().catch(() => {});
    await db.prepare(`CREATE TABLE IF NOT EXISTS org_join_requests (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      full_name TEXT,
      phone TEXT,
      email TEXT,
      requested_role TEXT DEFAULT 'Community Member',
      status TEXT DEFAULT 'PENDING',
      created_at INTEGER NOT NULL
    )`).run().catch(() => {});
    await db.prepare(`CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      org_id TEXT,
      user_id TEXT,
      type TEXT DEFAULT 'PANIC',
      lat REAL,
      lng REAL,
      resolved INTEGER DEFAULT 0,
      created_at INTEGER
    )`).run().catch(() => {});

    // Idempotently add any columns missing on older D1 tables (e.g. phone, full_name, status, token_version)
    const alterCols = [
      'ALTER TABLE users ADD COLUMN full_name TEXT',
      'ALTER TABLE users ADD COLUMN phone TEXT',
      'ALTER TABLE users ADD COLUMN password_hash TEXT',
      "ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'active'",
      'ALTER TABLE users ADD COLUMN app_version TEXT',
      'ALTER TABLE users ADD COLUMN device_model TEXT',
      'ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 1',
      'ALTER TABLE users ADD COLUMN google_uid TEXT',
      'ALTER TABLE users ADD COLUMN avatar_url TEXT',
    ];
    for (const sql of alterCols) {
      await db.prepare(sql).run().catch(() => {});
    }
    authSchemaEnsured = true;
  } catch {
    // Allow next request to retry schema init if D1 was transiently unavailable
  }
}

const FIREBASE_PROJECT_ID = 'safetylink-99e56';
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let cachedFirebaseJwks: { keys: any[]; expiresAt: number } | null = null;

function b64UrlToUint8Array(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function getFirebaseJwks(): Promise<any[]> {
  if (cachedFirebaseJwks && cachedFirebaseJwks.expiresAt > Date.now()) {
    return cachedFirebaseJwks.keys;
  }
  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) throw new Error(`Unable to fetch Firebase signing keys (${res.status})`);
  const data: any = await res.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  cachedFirebaseJwks = { keys, expiresAt: Date.now() + 60 * 60 * 1000 };
  return keys;
}

async function verifyFirebaseGoogleIdToken(idToken: string): Promise<{
  uid: string;
  email: string;
  name: string;
  picture: string;
  emailVerified: boolean;
} | null> {
  try {
    const parts = String(idToken || '').trim().split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(new TextDecoder().decode(b64UrlToUint8Array(headerB64)));
    const payload = JSON.parse(new TextDecoder().decode(b64UrlToUint8Array(payloadB64)));

    if (header?.alg !== 'RS256' || !header?.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload?.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload?.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (typeof payload?.sub !== 'string' || !payload.sub.trim()) return null;
    if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) return null;

    let keys = await getFirebaseJwks();
    let jwk = keys.find((k: any) => k.kid === header.kid);
    if (!jwk) {
      cachedFirebaseJwks = null;
      keys = await getFirebaseJwks();
      jwk = keys.find((k: any) => k.kid === header.kid);
    }
    if (!jwk) return null;

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      b64UrlToUint8Array(sigB64),
      new TextEncoder().encode(`${headerB64}.${payloadB64}`)
    );
    if (!verified) return null;

    return {
      uid: String(payload.sub).trim(),
      email: String(payload.email || '').trim().toLowerCase(),
      name: String(payload.name || '').trim(),
      picture: String(payload.picture || '').trim(),
      emailVerified: Boolean(payload.email_verified),
    };
  } catch {
    return null;
  }
}

// ── AUTH ──────────────────────────────────────────────────────────────────────
const ORG_STOP_WORDS = new Set([
  'THE', 'OF', 'AND', 'FOR', 'IN', 'AT', 'BY', 'TO', 'A', 'AN',
  'PTY', 'LTD', 'LIMITED', 'INC', 'LLC', 'CO', 'CC', 'SA', 'NPC',
]);
const ORG_RAND_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function buildOrgAbbrev(orgName: string): string {
  const cleaned = String(orgName || '')
    .toUpperCase()
    .replace(/&/g, ' ')
    .replace(/[^A-Z0-9\s-]/g, ' ')
    .replace(/-/g, ' ')
    .trim();
  const rawWords = cleaned.split(/\s+/).filter(Boolean);
  const meaningful = rawWords.filter((w) => !ORG_STOP_WORDS.has(w));
  const words = meaningful.length > 0 ? meaningful : rawWords;
  if (words.length === 0) return 'NODE';
  if (words.length >= 3) return words.slice(0, 5).map((w) => w[0]).join('');
  if (words.length === 2) {
    const [w1, w2] = words;
    if (w1.length <= 3 && w2.length >= 1) return `${w1}${w2[0]}`.slice(0, 5);
    return `${w1.slice(0, 2)}${w2.slice(0, 2)}`;
  }
  const single = words[0].replace(/[^A-Z0-9]/g, '');
  return single.length <= 4 ? single.padEnd(2, 'X') : single.slice(0, 4);
}

function generateCryptoOrgSuffix(length = 5): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ORG_RAND_ALPHABET[bytes[i] % ORG_RAND_ALPHABET.length];
  }
  return out;
}

const handleRegisterOrg = async (c: any) => {
  await ensureAuthSchema(c.env.DB!);
  const body: any = await c.req.json();
  const email = String(body.email || body.contactEmail || body.contact_email || '').trim().toLowerCase();
  const password = String(body.password || body.admin_password || '').trim();
  const orgName = String(body.orgName || body.org_name || body.name || '').trim();
  const contactName = String(body.contactName || body.contact_name || orgName || 'Admin').trim();

  if (!email || !password || !orgName || !contactName) return c.json({ error: 'All fields required' }, 400);
  if (password.length < 4) return c.json({ error: 'Password must be at least 4 characters' }, 400);
  const abbrev = buildOrgAbbrev(orgName);

  // If the client previewed a valid non-predictable SL-<ABBREV>-<RAND5> code, honour it if unused;
  // reject legacy sequential SL-ORG-001 / SL-FAM-001 hints and always generate a cryptographic random suffix.
  const requestedId = String(body.id || body.org_code || body.orgCode || '').trim().toUpperCase();
  const matchesRequested =
    requestedId.startsWith(`SL-${abbrev}-`) &&
    new RegExp(`^SL-${abbrev}-[A-HJ-NP-Z2-9]{5}$`).test(requestedId) &&
    !/^SL-(ORG|FAM)-\d{3}$/.test(requestedId);

  let orgId = '';
  if (matchesRequested) {
    const taken = await c.env.DB!.prepare('SELECT id FROM organisations WHERE id = ?').bind(requestedId).first();
    if (!taken) orgId = requestedId;
  }
  for (let attempt = 0; attempt < 8 && !orgId; attempt++) {
    const candidate = `SL-${abbrev}-${generateCryptoOrgSuffix(5)}`;
    const taken = await c.env.DB!.prepare('SELECT id FROM organisations WHERE id = ?').bind(candidate).first();
    if (!taken) orgId = candidate;
  }
  if (!orgId) {
    orgId = `SL-${abbrev}-${generateCryptoOrgSuffix(6)}`;
  }

  const hash = await hashPassword(password, c.env.JWT_SECRET || 'sl-salt');
  const now = Date.now();
  try {
    await c.env.DB!.prepare(
      'INSERT INTO organisations (id, name, contact_name, contact_email, password_hash, created_at) VALUES (?,?,?,?,?,?)'
    ).bind(orgId, orgName, contactName, email, hash, now).run();

    // 14-day trial. The server records it; the admin decides later whether an expired trial is blocked.
    const trialEndsAt = new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString();
    await c.env.DB?.prepare('CREATE TABLE IF NOT EXISTS org_trials (org_id TEXT PRIMARY KEY, trial_ends_at TEXT NOT NULL)').run().catch(() => {});
    await c.env.DB?.prepare('INSERT OR REPLACE INTO org_trials (org_id, trial_ends_at) VALUES (?, ?)').bind(orgId, trialEndsAt).run().catch(() => {});
    const token = await makeToken(c.env, { orgId, email });
    return c.json({
      success: true,
      token,
      orgId,
      org_code: orgId,
      orgName,
      name: orgName,
      email,
      trialEndsAt,
      organization: {
        id: orgId,
        name: orgName,
        org_code: orgId,
        contactName,
        contactEmail: email,
        approved: true,
        subscriptionStatus: 'trial',
        createdAt: now,
      }
    });
  } catch (e: any) {
    if (e.message?.includes('UNIQUE')) return c.json({ error: 'Email already registered' }, 409);
    return c.json({ error: 'Registration failed' }, 500);
  }
};

app.post('/api/auth/register-org', handleRegisterOrg);
app.post('/api/register-org', handleRegisterOrg);

app.on('POST', ['/api/auth/register-user', '/api/register'], async (c) => {
  await ensureAuthSchema(c.env.DB!);
  const body: any = await c.req.json();
  const username = String(body.username || '').trim();
  const password = String(body.password || '').trim();
  const fullName = String(body.fullName || body.name || username).trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const orgCode = String(body.orgCode || body.org_code || '').trim().toUpperCase();
  const role = String(body.role || 'Community Member').trim() || 'Community Member';
  const appVersion = String(body.appVersion || body.app_version || '1.1.1245').trim();
  const deviceModel = String(body.deviceModel || body.device_model || '').trim().slice(0, 120);

  if (!username || !password) return c.json({ error: 'Username and password required' }, 400);
  if (password.length < 4) return c.json({ error: 'Password must be at least 4 characters' }, 400);

  // Case-insensitive duplicate check before insert
  const existing = await c.env.DB!.prepare(
    'SELECT id, username, email FROM users WHERE LOWER(username) = LOWER(?) OR (? != "" AND LOWER(email) = LOWER(?)) LIMIT 1'
  ).bind(username, email, email).first().catch(() => null) as any;
  if (existing) {
    const conflictField = email && String(existing.email || '').toLowerCase() === email ? 'Email' : 'Username';
    return c.json({ error: `${conflictField} is already registered. Please sign in instead.` }, 409);
  }

  const hash = await hashPassword(password, c.env.JWT_SECRET || 'sl-salt');
  const id = crypto.randomUUID();
  const now = Date.now();
  try {
    await c.env.DB!.prepare(
      "INSERT INTO users (id, org_id, username, full_name, email, phone, role, password_hash, status, app_version, device_model, token_version, last_seen, created_at) VALUES (?,?,?,?,?,?,?,?,'active',?,?,1,?,?)"
    ).bind(id, orgCode || null, username, fullName, email || null, phone || null, role, hash, appVersion, deviceModel, now, now).run();

    if (orgCode) {
      await c.env.DB!.prepare(
        `INSERT OR IGNORE INTO org_join_requests (id, org_id, user_id, username, full_name, phone, email, requested_role, status, created_at) VALUES (?,?,?,?,?,?,?,?,'PENDING',?)`
      ).bind(crypto.randomUUID(), orgCode, id, username, fullName, phone || '', email || '', role, now).run().catch(() => {});
    }

    // Immediately register zero-airtime / platform profile record when phone is provided
    let profileToken = '';
    if (phone && phone.replace(/[^0-9]/g, '').length >= 7) {
      const synced = await syncProfile(c.env, {
        phone,
        name: fullName,
        orgCode: orgCode || 'INDIVIDUAL',
        contacts: [],
      }, '').catch(() => null);
      if (synced?.status === 200 && synced.json?.token) profileToken = String(synced.json.token);
    }

    const token = await makeToken(c.env, { userId: id, orgId: orgCode || null, username, role, tokenVersion: 1 });
    return c.json({
      success: true,
      token,
      profileToken: profileToken || undefined,
      userId: id,
      orgId: orgCode || null,
      org_code: orgCode || null,
      username,
      role,
      user: {
        id,
        username,
        fullName,
        email,
        phone,
        role,
        orgId: orgCode,
        org_code: orgCode,
        orgCode,
        accountStatus: 'active',
      }
    });
  } catch (e: any) {
    if (e.message?.includes('UNIQUE')) return c.json({ error: 'Username or email is already registered. Please sign in.' }, 409);
    console.error('[Worker /api/register] insert failed:', e?.message || e);
    return c.json({ error: 'Registration failed on server. Please try again.' }, 500);
  }
});

const handleLogin = async (c: any) => {
  await ensureAuthSchema(c.env.DB!);
  const body: any = await c.req.json();
  const username = String(body.username || '').trim();
  const password = String(body.password || body.admin_password || '').trim();
  const orgCode = String(body.orgCode || body.org_code || '').trim().toUpperCase();
  const appVersion = String(body.appVersion || body.app_version || '');
  const deviceModel = String(body.deviceModel || body.device_model || '');
  const ip = c.req.header('CF-Connecting-IP') || 'unknown';

  if ((!username && !orgCode) || !password) return c.json({ error: 'Credentials required' }, 400);

  const hash = await hashPassword(password, c.env.JWT_SECRET || 'sl-salt');
  let user: any = null;
  if (username) {
    if (orgCode) {
      user = await c.env.DB!.prepare(
        'SELECT id, username, full_name, org_id, role, email, phone, avatar_url, status, token_version FROM users WHERE (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?) OR (phone IS NOT NULL AND phone != "" AND phone = ?)) AND UPPER(COALESCE(org_id, "")) = UPPER(?) AND password_hash = ?'
      ).bind(username, username, username, orgCode, hash).first().catch(() => null);
    }
    if (!user) {
      user = await c.env.DB!.prepare(
        'SELECT id, username, full_name, org_id, role, email, phone, avatar_url, status, token_version FROM users WHERE (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?) OR (phone IS NOT NULL AND phone != "" AND phone = ?)) AND password_hash = ?'
      ).bind(username, username, username, hash).first().catch(() => null);
    }
  }
  if (!user) {
    const targetOrgCode = (orgCode || username || '').toUpperCase();
    const org = await c.env.DB!.prepare(
      'SELECT id, name, contact_name, contact_email, created_at FROM organisations WHERE (UPPER(id) = UPPER(?) OR UPPER(id) = UPPER(?) OR LOWER(contact_email) = LOWER(?) OR LOWER(name) = LOWER(?)) AND password_hash = ?'
    ).bind(targetOrgCode, username, username, username, hash).first().catch(() => null) as any;
    if (!org) {
      await recordAttempt(c.env.DB, ip, false).catch(() => {});
      return c.json({ error: 'Invalid credentials' }, 401);
    }
    if (await checkTrialExpired(c.env.DB, org.id)) return c.json({ error: 'Trial expired', code: 'TRIAL_EXPIRED' }, 403);
    const token = await makeToken(c.env, { orgId: org.id, username: username || org.id, email: org.contact_email || '' });
    return c.json({
      token,
      orgId: org.id,
      org_code: org.id,
      orgName: org.name,
      org_name: org.name,
      role: 'ORG',
      organization: {
        id: org.id,
        name: org.name,
        org_code: org.id,
        contactName: org.contact_name || org.name,
        contactEmail: org.contact_email || '',
        approved: true,
        subscriptionStatus: 'trial',
        createdAt: org.created_at || Date.now(),
      }
    });
  }
  if (user.status === 'suspended' || user.status === 'deactivated') {
    return c.json({ error: `Account is ${user.status}. Please contact support.` }, 403);
  }
  if (user.org_id && await checkTrialExpired(c.env.DB, user.org_id)) return c.json({ error: 'Trial expired', code: 'TRIAL_EXPIRED' }, 403);
  await c.env.DB!.prepare('UPDATE users SET last_seen = ?, app_version = COALESCE(NULLIF(?, ""), app_version), device_model = COALESCE(NULLIF(?, ""), device_model) WHERE id = ?')
    .bind(Date.now(), appVersion, deviceModel, user.id).run().catch(() => {});

  const token = await makeToken(c.env, { userId: user.id, orgId: user.org_id, username: user.username, role: user.role, tokenVersion: user.token_version || 1 });
  return c.json({
    token,
    userId: user.id,
    orgId: user.org_id,
    org_code: user.org_id,
    username: user.username,
    role: user.role || 'Community Member',
    email: user.email || '',
    phone: user.phone || '',
    user: {
      id: user.id,
      username: user.username,
      fullName: user.full_name || user.username,
      orgId: user.org_id || '',
      org_code: user.org_id || '',
      orgCode: user.org_id || '',
      role: user.role || 'Community Member',
      email: user.email || '',
      phone: user.phone || '',
      avatarUrl: user.avatar_url || '',
      accountStatus: user.status || 'active',
    }
  });
};

app.post('/api/auth/login', handleLogin);
app.post('/api/login', handleLogin);

// Verified Firebase Google Sign-In -> Syncs Google user into D1 users table and returns a real SafetyLink session token
app.post('/api/auth/google', async (c) => {
  await ensureAuthSchema(c.env.DB!);
  const body: any = await c.req.json().catch(() => ({}));
  const idToken = String(body.idToken || '').trim();
  if (!idToken) return c.json({ error: 'Firebase ID token is required' }, 400);

  const verified = await verifyFirebaseGoogleIdToken(idToken);
  if (!verified || !verified.uid) {
    return c.json({ error: 'Invalid or expired Google authentication token. Please sign in again.' }, 401);
  }

  const now = Date.now();
  const appVersion = String(body.appVersion || body.app_version || '1.1.1245').trim();
  const deviceModel = String(body.deviceModel || body.device_model || '').trim().slice(0, 120);
  const requestedPhone = String(body.phone || '').trim();
  const requestedOrgCode = String(body.orgCode || body.org_code || '').trim().toUpperCase();

  let user: any = await c.env.DB!.prepare(
    'SELECT id, username, full_name, org_id, role, email, phone, avatar_url, status, token_version, google_uid FROM users WHERE google_uid = ? OR id = ? OR (? != "" AND LOWER(email) = LOWER(?)) LIMIT 1'
  ).bind(verified.uid, verified.uid, verified.email, verified.email).first().catch(() => null);

  if (user) {
    if (user.status === 'suspended' || user.status === 'deactivated') {
      return c.json({ error: `Account is ${user.status}. Please contact support.` }, 403);
    }
    const nextName = verified.name || user.full_name || user.username;
    const nextAvatar = verified.picture || user.avatar_url || '';
    const nextPhone = user.phone || requestedPhone || '';
    const nextOrg = user.org_id || requestedOrgCode || null;
    await c.env.DB!.prepare(
      'UPDATE users SET google_uid = ?, full_name = ?, avatar_url = ?, phone = COALESCE(NULLIF(?, ""), phone), last_seen = ?, app_version = COALESCE(NULLIF(?, ""), app_version), device_model = COALESCE(NULLIF(?, ""), device_model) WHERE id = ?'
    ).bind(verified.uid, nextName, nextAvatar, nextPhone, now, appVersion, deviceModel, user.id).run().catch(() => {});
    user = { ...user, full_name: nextName, avatar_url: nextAvatar, phone: nextPhone, org_id: nextOrg };
  } else {
    const baseUsername = (verified.email ? verified.email.split('@')[0] : verified.name || verified.uid)
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '_')
      .slice(0, 36) || `user_${verified.uid.slice(0, 8)}`;
    let finalUsername = baseUsername;
    const taken = await c.env.DB!.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1').bind(finalUsername).first().catch(() => null);
    if (taken) {
      finalUsername = `${baseUsername.slice(0, 28)}_${verified.uid.slice(0, 6).toLowerCase()}`;
    }
    const id = verified.uid;
    const fullName = verified.name || finalUsername;
    const role = 'Community Member';
    await c.env.DB!.prepare(
      "INSERT INTO users (id, org_id, username, full_name, email, phone, role, password_hash, status, app_version, device_model, token_version, google_uid, avatar_url, last_seen, created_at) VALUES (?,?,?,?,?,?,?,'GOOGLE_OAUTH','active',?,?,1,?,?,?,?)"
    ).bind(id, requestedOrgCode || null, finalUsername, fullName, verified.email || null, requestedPhone || null, role, appVersion, deviceModel, verified.uid, verified.picture || null, now, now).run();
    user = {
      id,
      username: finalUsername,
      full_name: fullName,
      org_id: requestedOrgCode || '',
      role,
      email: verified.email,
      phone: requestedPhone,
      avatar_url: verified.picture,
      status: 'active',
      token_version: 1,
    };
  }

  // If user joined with an organization code via Google Sign-In, create a pending org join notification if not already queued
  if (requestedOrgCode && c.env.DB) {
    const existingReq = await c.env.DB.prepare(
      "SELECT id FROM org_join_requests WHERE UPPER(org_id)=UPPER(?) AND user_id=? AND status='PENDING' LIMIT 1"
    ).bind(requestedOrgCode, user.id).first().catch(() => null);
    if (!existingReq) {
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO org_join_requests (id, org_id, user_id, username, full_name, phone, email, requested_role, status, created_at) VALUES (?,?,?,?,?,?,?,?,'PENDING',?)`
      ).bind(crypto.randomUUID(), requestedOrgCode, user.id, user.username || '', user.full_name || '', user.phone || '', user.email || '', user.role || 'Community Member', now).run().catch(() => {});
    }
  }

  let profileToken = '';
  if (user.phone && String(user.phone).replace(/[^0-9]/g, '').length >= 7) {
    const synced = await syncProfile(c.env, {
      phone: user.phone,
      name: user.full_name || user.username,
      orgCode: user.org_id || 'INDIVIDUAL',
      contacts: [],
    }, '').catch(() => null);
    if (synced?.status === 200 && synced.json?.token) profileToken = String(synced.json.token);
  }

  const token = await makeToken(c.env, {
    userId: user.id,
    orgId: user.org_id || null,
    username: user.username,
    role: user.role || 'Community Member',
    tokenVersion: user.token_version || 1,
  });

  return c.json({
    success: true,
    token,
    profileToken: profileToken || undefined,
    userId: user.id,
    username: user.username,
    role: user.role || 'Community Member',
    user: {
      id: user.id,
      username: user.username,
      fullName: user.full_name || user.username,
      email: user.email || verified.email || '',
      phone: user.phone || '',
      avatarUrl: user.avatar_url || verified.picture || '',
      role: user.role || 'Community Member',
      orgCode: user.org_id || '',
      org_code: user.org_id || '',
      accountStatus: user.status || 'active',
    },
  });
});

// ── PANIC / SOS ───────────────────────────────────────────────────────────────
app.post('/api/panic', async (c) => {
  if (c.env.DB) await ensureAuthSchema(c.env.DB);
  const body = (await c.req.json()) as any;
  const { userId, orgId, callerName, callerNumber } = body;
  const lat = body.lat ?? body.latitude;
  const lng = body.lng ?? body.longitude;
  const contactNumbers: string[] = Array.isArray(body.emergencyContacts) ? body.emergencyContacts.map((x: any) => x?.phone).filter(Boolean) : [];
  const origin = c.req.header('Origin') || '';
  if (!orgId && !callerNumber && contactNumbers.length === 0) return c.json({ error: 'Missing fields' }, 400);

  const address = lat ? await reverseGeocode(lat, lng) : 'Location unknown';
  const now = Date.now();

  await c.env.DB?.prepare(
    'INSERT INTO incidents (id, org_id, user_id, type, lat, lng, created_at) VALUES (?,?,?,?,?,?,?)'
  ).bind(crypto.randomUUID(), orgId || null, userId || null, 'PANIC', lat || null, lng || null, now).run().catch(() => {});

  if (userId && orgId) {
    await c.env.DB?.prepare('UPDATE users SET sos_active=1, last_seen=?, lat=?, lng=? WHERE id=?')
      .bind(now, lat || null, lng || null, userId).run().catch(() => {});
  }

  const isDemo = Boolean(
    body.isDemo || 
    body.isDrill || 
    userId === '1001' || 
    userId === '1002' || 
    userId === '1003' || 
    userId === '1004' || 
    userId === 'SL-U-DEMO' ||
    (body.description && typeof body.description === 'string' && body.description.includes('[DEMO'))
  );

  if (isDemo) {
    console.log(`[Worker Demo SOS] Suppressing live telecom dispatch for demo user ${callerName || userId || 'Demo User'}`);
    return c.json({
      ok: true,
      simulated: true,
      isDemo: true,
      address,
      results: [
        { channel: 'SMS', provider: 'demo_simulation', to: callerNumber || 'DEMO', ok: true, detail: 'Demo SOS simulation completed. Real telecom suppressed.' }
      ]
    });
  }

  // 60-second anti-spam deduplication rate limit (Upstash Redis)
  const rateLimitTarget = callerNumber || userId || orgId || 'anonymous';
  const rl = await checkPanicRateLimit(c.env, rateLimitTarget, 60);
  if (rl.rateLimited) {
    console.warn(`[Panic RateLimit] Throttled duplicate panic alert for ${rateLimitTarget} within 60s window.`);
    return c.json({
      ok: true,
      rateLimited: true,
      address,
      message: 'Duplicate panic alert throttled (60s cooldown active). Responders already notified.',
      results: [
        {
          channel: 'ALL',
          provider: 'upstash_redis_ratelimit',
          to: rateLimitTarget,
          ok: true,
          detail: 'Alert throttled: a live distress dispatch was already executed for this user/number within the last 60 seconds.'
        }
      ]
    });
  }

  // If caller did not pass explicit contacts (e.g., native Android background trigger),
  // hydrate saved emergency contacts from D1 sl_contacts so FCM still rings all contacts.
  let resolvedContacts = [...contactNumbers];
  if (resolvedContacts.length === 0 && callerNumber && c.env.DB) {
    try {
      const variants = phoneLookupVariants(callerNumber);
      if (variants.length > 0) {
        const placeholders = variants.map(() => '?').join(', ');
        const rows: any = await c.env.DB.prepare(
          `SELECT contact_phone FROM sl_contacts WHERE owner_phone IN (${placeholders}) ORDER BY sort_order ASC LIMIT 5`
        ).bind(...variants).all().catch(() => ({ results: [] }));
        resolvedContacts = (rows?.results || []).map((r: any) => r.contact_phone).filter(Boolean);
      }
    } catch {}
  }

  const results = await fireAllAlerts(c.env, {
    callerNumber: callerNumber || '', callerName: callerName || '', lat, lng, address,
    extraContacts: resolvedContacts,
    skipVoiceTo: Array.isArray(body.skipVoiceTo) ? body.skipVoiceTo : [],
    providers: body.providers || {},
    preferFcmOnline: Boolean(body.preferFcmOnline),
    smsCooldownMinutes: typeof body.smsCooldownMinutes === 'number' ? body.smsCooldownMinutes : 5,
  });

  // Non-blocking ThingsBoard Cloud IoT telemetry forward (never delays or blocks emergency dispatch)
  if (resolveThingsBoardConfig(c.env).configured) {
    c.executionCtx.waitUntil(
      forwardThingsBoardTelemetry(c.env, {
        installationId: body.deviceId || body.installationId || userId || callerNumber || 'worker-sos',
        event: 'panic',
        incidentId: body.incidentId || body.id,
        orgId: orgId || 'INDIVIDUAL',
        triggeredBy: callerName || callerNumber || userId || 'SafetyLink User',
        lat: typeof lat === 'number' ? lat : undefined,
        lng: typeof lng === 'number' ? lng : undefined,
        description: body.description || `SOS at ${address}`,
        source: body.source || 'WORKER_PANIC_DISPATCH',
        isTest: false,
      }).catch((err) => console.warn('[ThingsBoard Panic Forward]', err))
    );
  }

  return c.json({ ok: results.some(r => r.ok), address, results });
});

app.post('/api/incidents', async (c) => {
  const body = (await c.req.json()) as any;
  const id = body.id || crypto.randomUUID();
  const orgId = body.orgId || body.org_id || 'INDIVIDUAL';
  const userId = body.userId || body.triggered_by || 'UNKNOWN';
  const lat = body.latitude ?? body.lat ?? null;
  const lng = body.longitude ?? body.lng ?? null;
  const now = Date.now();

  await c.env.DB?.prepare(
    'INSERT OR REPLACE INTO incidents (id, org_id, user_id, type, lat, lng, created_at) VALUES (?,?,?,?,?,?,?)'
  ).bind(id, orgId, userId, 'PANIC', lat, lng, now).run().catch(() => {});

  return c.json({ ok: true, id, status: 'RECORDED' });
});

// ── THINGSBOARD CLOUD HTTP / DEVICE TELEMETRY BRIDGE ──────────────────────────
app.get('/api/iot/thingsboard/status', (c) => {
  const cfg = resolveThingsBoardConfig(c.env);
  return c.json({
    configured: cfg.configured,
    integrationMode: cfg.mode,
    deviceIdentityModel: 'per-installation',
    host: cfg.host,
    secretEnvVar: cfg.secretEnvVar,
    browserStorageAllowed: false,
    backendSource: 'cloudflare-worker',
    ...(cfg.configError ? { configError: cfg.configError } : {}),
  });
});

app.post('/api/iot/thingsboard/test', async (c) => {
  const body = await c.req.json().catch(() => ({})) as any;
  const result = await forwardThingsBoardTelemetry(c.env, {
    installationId: body?.installationId || body?.deviceId || body?.nodeKey,
    orgId: body?.orgId || 'ADMIN_TEST',
    triggeredBy: body?.triggeredBy || 'Super Admin Diagnostic',
    description: body?.description,
    source: body?.source || 'ADMIN_DIAGNOSTIC_TEST',
    isTest: true,
  });
  const statusCode = result.ok ? 200 : result.status === 'UNCONFIGURED' ? 503 : 502;
  return c.json({ ...result, backendSource: 'cloudflare-worker' }, statusCode as any);
});

app.post('/api/iot/thingsboard/telemetry', async (c) => {
  const body = await c.req.json().catch(() => ({})) as any;
  const result = await forwardThingsBoardTelemetry(c.env, {
    installationId: body?.installationId || body?.deviceId || body?.nodeKey,
    event: body?.event,
    incidentId: body?.incidentId,
    orgId: body?.orgId,
    triggeredBy: body?.triggeredBy,
    lat: typeof body?.lat === 'number' ? body.lat : (typeof body?.latitude === 'number' ? body.latitude : undefined),
    lng: typeof body?.lng === 'number' ? body.lng : (typeof body?.longitude === 'number' ? body.longitude : undefined),
    description: body?.description,
    source: body?.source || 'SAFETYLINK_CLIENT_BRIDGE',
    isTest: false,
  });
  const statusCode = result.ok ? 200 : result.status === 'UNCONFIGURED' ? 503 : 502;
  return c.json({ ...result, backendSource: 'cloudflare-worker' }, statusCode as any);
});

// Which providers have keys loaded (no secret values returned)
app.get('/api/health/providers', (c) => c.json({
  smsgate: !!(c.env.SMSGATE_USERNAME && c.env.SMSGATE_PASSWORD),
  twilio: !!(c.env.TWILIO_SID && c.env.TWILIO_AUTH_TOKEN && c.env.TWILIO_NUMBER),
  vapi: !!(c.env.VAPI_PRIVATE_KEY && c.env.VAPI_PHONE_NUMBER_ID),
  vapiAssistant: !!c.env.VAPI_ASSISTANT_ID,
  africasTalking: !!(c.env.AT_API_KEY && c.env.AT_USERNAME),
  bland: !!(c.env.BLAND_API_KEY && c.env.BLAND_API_KEY !== 'not_provided'),
  fcm: !!(c.env as any).FCM_SERVICE_ACCOUNT,
  thingsboard: resolveThingsBoardConfig(c.env).configured,
  responseCentre: !!c.env.RESPONSE_CENTRE_NUMBER,
  redis: !!(c.env.UPSTASH_REDIS_REST_URL && c.env.UPSTASH_REDIS_REST_TOKEN),
  alertsEnabled: c.env.ALERTS_ENABLED !== 'false',
}));

// ── USSD (Africa's Talking) ───────────────────────────────────────────────────
app.post('/api/ussd', async (c) => {
  const body = await c.req.text();
  const params = new URLSearchParams(body);
  const text = params.get('text') || '';
  const phoneNumber = params.get('phoneNumber') || '';
  const parts = text.split('*').filter(Boolean);

  let response = '';
  let end = false;

  if (parts.length === 0 || text === '') {
    response = "CON Welcome to SafetyLink\n1. Send Panic Alert\n2. I am Safe\n3. My Status";
  } else if (parts[0] === '1') {
    // Fire panic
    c.executionCtx.waitUntil(fireAllAlerts(c.env, {
      callerNumber: phoneNumber,
      callerName: `USSD User (${phoneNumber})`,
    }));
    response = 'END Panic alert sent. Help is on the way.';
    end = true;
  } else if (parts[0] === '2') {
    response = 'END You are marked as safe. Stay alert.';
    end = true;
  } else if (parts[0] === '3') {
    response = 'END Your SafetyLink subscription is active. safetylink.online';
    end = true;
  } else {
    response = 'END Invalid option.';
    end = true;
  }

  return new Response(response, { headers: { 'Content-Type': 'text/plain' } });
});

// ── RAIN SIM HARDWARE GATEWAY: UNIVERSAL PLEASE-CALL-ME / RL SMS WEBHOOK ───────
app.post('/pcm/:token', async (c) => handlePcmWebhook(c));
app.post('/pcm', async (c) => handlePcmWebhook(c));
app.get('/pcm/:token', (c) => {
  const expected = c.env.PCM_WEBHOOK_TOKEN || '';
  if (!expected || !safeEq(c.req.param('token'), expected)) return c.json({ error: 'Unauthorized' }, 401 as any);
  return c.json({ ok: true, service: 'SafetyLink PCM webhook', ready: true }, 200);
});
app.get('/pcm', (c) => c.json({ ok: true, service: 'SafetyLink PCM webhook', hint: 'POST with token' }, 200));
app.post('/webhook/pcm', async (c) => handlePcmWebhook(c));
app.post('/webhook/pcm/:token', async (c) => handlePcmWebhook(c));
// Some forwarder apps test the address with a GET request: answer 200 when the token is right
app.get('/webhook/pcm/:token', (c) => {
  const expected = c.env.PCM_WEBHOOK_TOKEN || '';
  if (!expected || !safeEq(c.req.param('token'), expected)) return c.json({ error: 'Unauthorized' }, 401 as any);
  return c.json({ ok: true, service: 'SafetyLink PCM webhook', ready: true }, 200);
});
app.get('/webhook/pcm', (c) => c.json({ ok: true, service: 'SafetyLink PCM webhook', hint: 'POST with token' }, 200));
app.post('/api/webhook/pcm', async (c) => handlePcmWebhook(c));
app.post('/webhook/smsgate', async (c) => handlePcmWebhook(c));
app.post('/webhook/smsgate/:token', async (c) => handlePcmWebhook(c));
app.post('/api/rl/sms', async (c) => handlePcmWebhook(c));
app.post('/webhook/rl', async (c) => handlePcmWebhook(c));

// Superadmin login (email + strong password from the server, returns a session)
app.post('/api/admin/login', async (c) => {
  if (!c.env.DB) return c.json({ error: 'database unavailable' }, 503 as any);
  const ip = c.req.header('CF-Connecting-IP') || 'unknown';
  if (await tooManyFailures(c.env.DB, ip)) return c.json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429 as any);
  const b = (await c.req.json().catch(() => ({}))) as any;
  const ok = await checkCredentials(c.env, b.email, b.password);
  await recordAttempt(c.env.DB, ip, ok);
  if (!ok) return c.json({ error: 'Email or password is incorrect' }, 401 as any);
  return c.json({ token: await makeSession(c.env), expiresInHours: 8 });
});
app.get('/api/admin/summary', async (c) => {
  if (!(await adminAuthorised(c.env, c.req.raw))) return c.json({ error: 'Unauthorised' }, 401 as any);
  return c.json(await adminSummary(c.env.DB));
});
app.get('/api/admin/users', async (c) => {
  if (!(await adminAuthorised(c.env, c.req.raw))) return c.json({ error: 'Unauthorised' }, 401 as any);
  return c.json({ users: await adminUsers(c.env.DB) });
});

// Super Admin: Restore & unify every registered customer across all D1 tables
app.post('/api/admin/restore-customers', async (c) => {
  const sessionOk = await adminAuthorised(c.env, c.req.raw);
  let jwtSuperOk = false;
  if (!sessionOk) {
    const auth = c.req.header('Authorization') || '';
    if (auth.startsWith('Bearer ')) {
      const payload = await verifyToken(c.env, auth.slice(7));
      if (payload && String(payload.orgId || '').toUpperCase() === 'SL-ADMIN-0000') {
        jwtSuperOk = true;
      }
    }
  }
  if (!sessionOk && !jwtSuperOk) return c.json({ error: 'Unauthorised' }, 401 as any);
  const restored = await adminRestoreCustomers(c.env.DB);
  return c.json(restored);
});

// Super Admin: Production Launch Health, Rain SIM Watchdog & Live Billing Telemetry
app.get('/api/admin/launch-health', async (c) => {
  const sessionOk = await adminAuthorised(c.env, c.req.raw);
  let jwtSuperOk = false;
  if (!sessionOk) {
    const auth = c.req.header('Authorization') || '';
    if (auth.startsWith('Bearer ')) {
      const payload = await verifyToken(c.env, auth.slice(7));
      if (payload && String(payload.orgId || '').toUpperCase() === 'SL-ADMIN-0000') {
        jwtSuperOk = true;
      }
    }
  }
  if (!sessionOk && !jwtSuperOk) return c.json({ error: 'Unauthorised' }, 401 as any);

  const [summary, gatewayHealth] = await Promise.all([
    c.env.DB ? adminSummary(c.env.DB).catch(() => null) : Promise.resolve(null),
    getGatewayHealth(c.env).catch(() => ({ json: { ok: false, gateways: [] }, status: 200 })),
  ]);

  let activeSubscribers = 0;
  let totalOrgs = 0;
  if (c.env.DB) {
    try {
      const subRow: any = await c.env.DB.prepare(
        `SELECT COUNT(*) AS n FROM users WHERE LOWER(COALESCE(status,'')) = 'active'`
      ).first();
      activeSubscribers = Number(subRow?.n ?? 0);
    } catch {}
    try {
      const orgRow: any = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM organisations').first();
      totalOrgs = Number(orgRow?.n ?? 0);
    } catch {}
  }

  const payfastMerchantId = String(c.env.PAYFAST_MERCHANT_ID || '').trim();
  const payfastMerchantKey = String(c.env.PAYFAST_MERCHANT_KEY || '').trim();
  const payfastSandbox = String(c.env.PAYFAST_SANDBOX || '').toLowerCase() === 'true';
  const paystackSecret = String(c.env.PAYSTACK_SECRET_KEY || '').trim();
  const paystackLive = paystackSecret.startsWith('sk_live_');

  return c.json({
    ok: true,
    checkedAt: new Date().toISOString(),
    environment: 'cloudflare-worker',
    api: { status: 'ONLINE', dbBound: Boolean(c.env.DB) },
    rainGateway: {
      number: gatewayNumber(c.env),
      ...(gatewayHealth?.json || {}),
    },
    providers: {
      fcm: Boolean((c.env.FCM_SERVICE_ACCOUNT || '').trim()),
      smsgate: resolveSmsGateConfig(c.env as any).configured,
      twilio: Boolean((c.env.TWILIO_SID || '').trim() && (c.env.TWILIO_AUTH_TOKEN || '').trim()),
      vapi: Boolean((c.env.VAPI_PRIVATE_KEY || '').trim()),
      africasTalking: Boolean((c.env.AT_API_KEY || '').trim()),
      bland: Boolean((c.env.BLAND_API_KEY || '').trim()),
      bigDataCloud: Boolean((c.env.BIGDATACLOUD_API_KEY || '').trim()),
      freeNewsApi: Boolean((c.env.FREENEWSAPI_KEY || '').trim()),
    },
    billing: {
      payfastConfigured: Boolean(payfastMerchantId && payfastMerchantKey),
      payfastLiveMode: Boolean(payfastMerchantId && payfastMerchantKey && !payfastSandbox),
      payfastSandbox,
      paystackConfigured: Boolean(paystackSecret),
      paystackLiveMode: paystackLive,
    },
    metrics: {
      totalAccounts: summary?.totalAccounts ?? 0,
      activeSubscribers,
      totalOrgs,
      activeLast24Hours: summary?.activeLast24Hours ?? 0,
      devicesRegistered: summary?.devicesRegistered ?? 0,
      panicsLast30Days: summary?.panicsLast30Days ?? 0,
    },
  });
});

// IoT Hardware Panic Webhook (NB-IoT Buttons, Hikvision AX PRO Hubs, 4G GPS Smartwatches)
app.post('/api/webhook/iot-panic', async (c) => {
  const configuredSecret = String(c.env.IOT_WEBHOOK_SECRET || c.env.PCM_WEBHOOK_TOKEN || '').trim();
  if (!configuredSecret) {
    return c.json({ error: 'IoT webhook authentication is not configured on this server' }, 503 as any);
  }
  const provided = String(
    c.req.header('X-IoT-Token')
    || c.req.header('X-Webhook-Secret')
    || c.req.query('token')
    || ''
  ).trim();
  if (!provided || !safeEq(provided, configuredSecret)) {
    return c.json({ error: 'Unauthorized IoT webhook token' }, 401 as any);
  }

  const body: any = await c.req.json().catch(() => ({}));
  const deviceId = String(body.deviceId || body.imei || body.hubId || body.serial || '').trim();
  const deviceType = String(body.deviceType || body.hardware || (body.zone ? 'HIKVISION_AX_PRO' : body.imei ? '4G_GPS_WATCH' : 'NB_IOT_BUTTON')).toUpperCase();
  const ownerPhone = String(body.phone || body.ownerPhone || body.msisdn || '').trim();
  const orgId = String(body.orgId || body.orgCode || 'INDIVIDUAL').trim();
  const lat = Number.isFinite(Number(body.lat ?? body.latitude)) ? Number(body.lat ?? body.latitude) : null;
  const lng = Number.isFinite(Number(body.lng ?? body.longitude)) ? Number(body.lng ?? body.longitude) : null;
  const battery = body.battery !== undefined ? Number(body.battery) : null;
  const zone = String(body.zone || body.eventType || 'SOS_TRIGGER').trim();

  if (!deviceId && !ownerPhone) {
    return c.json({ error: 'deviceId/imei or ownerPhone is required' }, 400 as any);
  }

  const incidentId = `IOT-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const now = Date.now();
  let fcmTriggered = 0;

  if (c.env.DB) {
    await c.env.DB.prepare(
      'INSERT OR IGNORE INTO incidents (id, org_id, user_id, type, lat, lng, created_at) VALUES (?,?,?,?,?,?,?)'
    ).bind(
      incidentId,
      orgId,
      deviceId || ownerPhone,
      `${deviceType}:${zone}`,
      lat,
      lng,
      now
    ).run().catch(() => {});

    // Look up emergency contacts for ownerPhone and trigger loud FCM alarm
    if (ownerPhone && c.env.FCM_SERVICE_ACCOUNT) {
      const variants = phoneLookupVariants(ownerPhone);
      const contactPhones = new Set<string>();
      for (const v of variants) {
        const res: any = await c.env.DB.prepare(
          'SELECT contact_phone FROM sl_contacts WHERE owner_phone = ?'
        ).bind(v).all().catch(() => ({ results: [] }));
        for (const r of (res?.results ?? []) as any[]) {
          if (r.contact_phone) contactPhones.add(String(r.contact_phone));
        }
      }
      for (const target of contactPhones) {
        const toks = await tokensForPhone(c.env.DB, target).catch(() => []);
        for (const tok of toks) {
          const alarmTitle = '🚨 EMERGENCY: Hardware SOS Alert';
          const alarmBody = `Hardware SOS Triggered (${deviceType} · ${zone})${battery !== null ? ` · Battery ${battery}%` : ''}`;
          const sent = await sendLoudAlarm(c.env.FCM_SERVICE_ACCOUNT, tok, alarmTitle, alarmBody, {
            incidentId,
            callerName: `${deviceType} (${deviceId || ownerPhone})`,
            callerNumber: ownerPhone,
            location: lat !== null && lng !== null ? `https://maps.google.com/?q=${lat},${lng}` : 'Hardware Panic Trigger',
            triggerSource: 'IOT_HARDWARE',
            ...(lat !== null ? { lat: String(lat) } : {}),
            ...(lng !== null ? { lng: String(lng) } : {}),
          }).catch(() => ({ ok: false, unregistered: false } as any));
          if (sent?.ok) fcmTriggered++;
          if (sent?.unregistered) await pruneDeviceToken(c.env.DB, tok).catch(() => {});
        }
      }
    }
  }

  return c.json({
    ok: true,
    incidentId,
    deviceId: deviceId || ownerPhone,
    deviceType,
    zone,
    coordinates: lat !== null && lng !== null ? { lat, lng } : null,
    fcmTriggered,
    receivedAt: new Date(now).toISOString(),
  }, 201 as any);
});

app.post('/api/profile/sync', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const outcome = await syncProfile(c.env, body, c.req.header('x-profile-token') || '');
  return c.json(outcome.json, outcome.status as any);
});

app.get('/api/pcm/gateway', (c) => c.json({ number: gatewayNumber(c.env) || null }));

app.post('/api/pcm/locate', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const outcome = await locatePcm(c.env, body);
  return c.json(outcome.json, outcome.status as any);
});

app.post('/api/pcm/retry', async (c) => {
  if (!(await adminAuthorised(c.env, c.req.raw))) return c.json({ error: 'Unauthorised' }, 401 as any);
  const outcome = await processPendingPcmRetries(c.env);
  return c.json({ ok: true, ...outcome });
});

app.post('/api/pcm/heartbeat', async (c) => {
  const expected = (c.env.PCM_WEBHOOK_TOKEN || '').trim();
  const hmacSecrets = [c.env.PCM_WEBHOOK_SECRET, c.env.PCM_WEBHOOK_TOKEN].map((v: any) => String(v || '').trim()).filter(Boolean);
  if (!expected && hmacSecrets.length === 0) return c.json({ error: 'PCM webhook not configured' }, 503 as any);
  const raw = await c.req.text();
  const givenTok = (c.req.query('token') || c.req.header('x-pcm-token') || '').trim();
  const signatureHeader = (c.req.header('X-Signature') || c.req.header('X-Hmac-Sha256') || '').trim();
  const tokenOk = !!expected && !!givenTok && safeEq(givenTok, expected);
  const sigOk = await verifyForwarderSignature(raw, signatureHeader, hmacSecrets);
  if (!tokenOk && !sigOk) return c.json({ error: 'Unauthorized' }, 401 as any);
  let body: any = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
  const outcome = await recordGatewayHeartbeat(c.env, body);
  return c.json(outcome.json, outcome.status as any);
});

app.get('/api/pcm/health', async (c) => {
  const outcome = await getGatewayHealth(c.env);
  return c.json(outcome.json, outcome.status as any);
});

// Isolated admin-only SMSGate live test (never dials Response Centre or VAPI)
app.post('/api/smsgate/test', async (c) => {
  if (!(await adminAuthorised(c.env, c.req.raw))) {
    return c.json({ ok: false, error: 'Unauthorised' }, 401 as any);
  }
  const sgCfg = resolveSmsGateConfig(c.env as any);
  if (!sgCfg.configured) {
    return c.json({ ok: false, state: 'UNCONFIGURED', error: 'SMSGATE_USERNAME / SMSGATE_PASSWORD not set on Worker.' }, 503 as any);
  }
  const body = (await c.req.json().catch(() => ({}))) as any;
  const to = normalizePhone(String(body.phone || body.to || '+27680079911'));
  if (!/^\+\d{9,15}$/.test(to)) {
    return c.json({ ok: false, error: 'Valid E.164 destination phone required (e.g. +27680079911).' }, 400 as any);
  }
  const requestedSim = /^[12]$/.test(String(body.simNumber || '')) ? Number(body.simNumber) : sgCfg.simNumber;
  const text = String(body.message || `SafetyLink live SMSGate test (${new Date().toISOString().slice(11, 19)} UTC).`).slice(0, 240);
  try {
    const sgRes = await fetch(sgCfg.messagesUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + btoa(`${sgCfg.username}:${sgCfg.password}`),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        textMessage: { text },
        phoneNumbers: [to],
        ...(sgCfg.deviceId ? { deviceId: sgCfg.deviceId } : {}),
        ...(requestedSim ? { simNumber: requestedSim } : {}),
        withDeliveryReport: false,
        ttl: 300,
        priority: 100,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const raw = await sgRes.text().catch(() => '');
    let parsed: any = {};
    try { parsed = raw ? JSON.parse(raw) : {}; } catch {}
    const msgId = parsed?.id || parsed?.messageId || null;
    if (sgRes.ok && msgId) {
      await recordSmsGateOutbox(c.env as any, {
        messageId: String(msgId),
        recipientPhone: to,
        smsBody: text,
        simNumber: requestedSim,
      }).catch(() => {});
    }
    return c.json({
      ok: sgRes.ok,
      state: sgRes.ok ? 'QUEUED' : 'FAILED',
      httpStatus: sgRes.status,
      messageId: msgId,
      to,
      simNumber: requestedSim ?? 'APP_DEFAULT',
      deviceId: sgCfg.deviceId || 'DEFAULT',
      detail: sgRes.ok
        ? 'Accepted by SMSGate Cloud (QUEUED). Handset delivery confirmation arrives via sms:sent / sms:delivered / sms:failed webhook.'
        : raw.slice(0, 220),
    }, (sgRes.ok ? 200 : 502) as any);
  } catch (err: any) {
    return c.json({ ok: false, state: 'FAILED', error: String(err?.message || err) }, 502 as any);
  }
});

const safeEq = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};
const hexHmac = async (secret: string, data: string): Promise<string> => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
};
const hexHmacSha512 = async (secret: string, data: string): Promise<string> => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
};

async function handlePcmWebhook(c: any) {
  try {
    return await handlePcmWebhookInner(c);
  } catch (e: any) {
    console.error('[PCM] crash', e);
    return c.json({ ok: false, error: 'temporary server error' }, 500 as any);
  }
}

async function handlePcmWebhookInner(c: any) {
  // AUTH: every request must carry the secret token (?token= or x-pcm-token header),
  // or a valid HMAC signature. Without this anyone could trigger alerts.
  const expected = (c.env.PCM_WEBHOOK_TOKEN || '').trim();
  // SMS Forwarder signs with HMAC. Some existing deployments stored the same
  // shared value as PCM_WEBHOOK_TOKEN, so accept either configured secret.
  const hmacSecrets = [
    c.env.SMS_GATEWAY_WEBHOOK_SIGNING_KEY,
    c.env.PCM_WEBHOOK_SECRET,
    c.env.PCM_WEBHOOK_TOKEN,
  ].map((v: string) => (v || '').trim()).filter(Boolean);
  if (!expected && hmacSecrets.length === 0) return c.json({ error: 'PCM webhook not configured' }, 503 as any);
  const raw = await c.req.text();
  const givenTok = (c.req.param('token') || c.req.query('token') || c.req.header('x-pcm-token') || '').trim();
  const signatureHeader = (c.req.header('X-Signature') || c.req.header('X-Hmac-Sha256') || '').trim();
  const timestampHeader = (c.req.header('X-Timestamp') || '').trim();
  const tokenOk = !!expected && !!givenTok && safeEq(givenTok, expected);
  const sigOk = await verifyForwarderSignature(raw, signatureHeader, hmacSecrets, timestampHeader);
  if (!tokenOk && !sigOk) {
    // Diagnostic metadata only. Never log secrets, signatures, or message contents.
    console.warn('[PCM] authentication rejected', {
      tokenConfigured: !!expected,
      hmacSecretCount: hmacSecrets.length,
      tokenProvided: !!givenTok,
      signatureProvided: !!signatureHeader,
      signatureLength: signatureHeader.length,
      signaturePrefix: /^sha256=/i.test(signatureHeader) ? 'sha256=' : 'none',
      bodyLength: raw.length,
    });
    return c.json({ error: 'Unauthorized' }, 401 as any);
  }
  let body: any = {};
  try { body = JSON.parse(raw); } catch { try { body = Object.fromEntries(new URLSearchParams(raw)); } catch { body = {}; } }

  // Support native SMSGate (sms-gate.app) webhook events cleanly without retry loops
  const webhookEvent = String(body.event || '').trim().toLowerCase();
  if (webhookEvent === 'system:ping') {
    const hb = await recordGatewayHeartbeat(c.env, {
      gatewayId: String(body.deviceId || body.payload?.deviceId || 'smsgate-1'),
      battery: body.payload?.battery ?? body.battery,
      network: body.payload?.network ?? body.network,
    }).catch(() => ({ json: { ok: true }, status: 200 }));
    return c.json({ ok: true, event: 'system:ping', heartbeat: hb.json }, 200);
  }
  if (webhookEvent === 'sms:sent' || webhookEvent === 'sms:delivered' || webhookEvent === 'sms:failed') {
    const deliveryOutcome = await handleSmsGateDeliveryWebhook(c.env, webhookEvent, body);
    return c.json(deliveryOutcome.json, deliveryOutcome.status as any);
  }
  if (webhookEvent && webhookEvent.startsWith('sms:') && webhookEvent !== 'sms:received') {
    return c.json({ ok: true, alerted: false, ignoredEvent: webhookEvent }, 200);
  }

  const nested = body && typeof body.payload === 'object' && body.payload ? body.payload : {};

  const rawText = String(
    body.rawMessage ||
    body.pcmText ||
    body.message ||
    body.text ||
    body.msg ||
    body.body ||
    body.content ||
    body.sms_body ||
    body.sms ||
    nested.message ||
    nested.text ||
    nested.body ||
    ''
  ).trim();

  const gatewaySender = String(
    body.callerMsisdn ||
    body.sender ||
    body.from ||
    body.phone ||
    body.phoneNumber ||
    body.address ||
    body.number ||
    body.sms_from ||
    body.originatingAddress ||
    body.from_number ||
    nested.phoneNumber ||
    nested.sender ||
    nested.from ||
    nested.phone ||
    ''
  ).trim();

  const extractedPhone = body.callerMsisdn
    ? normalizePhone(String(body.callerMsisdn))
    : extractMsisdn(rawText, gatewaySender);

  if (!extractedPhone) {
    return c.json({ ok: true, alerted: false, reason: 'No caller number in message (test or non-emergency SMS)' }, 200);
  }

  const cleanPhone = extractedPhone.replace(/[\s-]/g, '');
  const localMsisdn = cleanPhone.startsWith('+27')
    ? '0' + cleanPhone.slice(3)
    : cleanPhone.startsWith('27')
      ? '0' + cleanPhone.slice(2)
      : cleanPhone;

  const isDemo = localMsisdn.includes('60123456') || rawText.includes('[DEMO');
  if (isDemo) {
    return c.json({ ok: true, msisdn: localMsisdn, status: 'DISPATCHED_SIMULATED', isDemo: true });
  }

  // Authentication has already been completed against the raw request body above.
  const outcome = await inboundPcm(c.env, rawText, extractedPhone || gatewaySender);
  return c.json(outcome.json, outcome.status as any);
}

// ── USER HEARTBEAT ────────────────────────────────────────────────────────────
app.post('/api/user/heartbeat', async (c) => {
  const { userId, lat, lng, sosActive, appVersion, deviceModel } = (await c.req.json()) as any;
  if (!userId) return c.json({ error: 'Missing userId' }, 400);
  const now = Date.now();
  await c.env.DB!.prepare(
    'UPDATE users SET last_seen=?, lat=?, lng=?, sos_active=?, app_version=COALESCE(?, app_version), device_model=COALESCE(?, device_model) WHERE id=?'
  ).bind(now, lat || null, lng || null, sosActive ? 1 : 0, appVersion || null, deviceModel || null, userId).run().catch(() => {});
  return c.json({ ok: true });
});

// ── GLOBAL DEVICE FLEET REGISTRY & HEARTBEAT (D1 Persistent) ─────────────────
let fleetTableReady = false;
async function ensureFleetDevicesTable(db: D1Database | undefined): Promise<void> {
  if (!db || fleetTableReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS fleet_devices (
        node_key TEXT PRIMARY KEY,
        platform TEXT NOT NULL DEFAULT 'web_pwa',
        app_version TEXT NOT NULL DEFAULT '1.1.x',
        device_model TEXT,
        customer_email TEXT,
        customer_name TEXT,
        customer_phone TEXT,
        org_code TEXT,
        first_installed_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        ip_address TEXT,
        user_agent TEXT,
        status TEXT NOT NULL DEFAULT 'active'
      )`
    )
    .run()
    .catch(() => {});
  fleetTableReady = true;
}

async function isSuperAdminRequest(env: Env, req: Request): Promise<boolean> {
  if (await adminAuthorised(env, req)) return true;
  const auth = req.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const payload = await verifyToken(env, auth.slice(7));
    if (payload && String(payload.orgId || '').toUpperCase() === 'SL-ADMIN-0000') {
      return true;
    }
  }
  return false;
}

function normalizeFleetPhone(raw: unknown): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('27') && digits.length === 11) return '0' + digits.slice(2);
  if (digits.length === 9 && /^[678]/.test(digits)) return '0' + digits;
  return digits;
}

function inferPlatformFromMeta(platform: string | null | undefined, deviceModel: string | null | undefined, userAgent: string | null | undefined): string {
  if (platform && platform.trim()) return platform.trim().slice(0, 40);
  const combined = `${deviceModel || ''} ${userAgent || ''}`.toLowerCase();
  if (combined.includes('electron') || combined.includes('windows') || combined.includes('win32') || combined.includes('win64')) return 'windows_exe';
  if (combined.includes('android') || combined.includes('samsung') || combined.includes('huawei') || combined.includes('xiaomi') || combined.includes('oppo') || combined.includes('tecno') || combined.includes('mobile')) return 'android_apk';
  if (combined.includes('iphone') || combined.includes('ipad') || combined.includes('ios')) return 'ios_app';
  return 'web_pwa';
}

function computeFleetStatus(isoTs: string): 'online' | 'active' | 'idle' {
  const ms = Date.parse(isoTs);
  if (!Number.isFinite(ms)) return 'idle';
  const age = Date.now() - ms;
  if (age <= 15 * 60 * 1000) return 'online';
  if (age <= 7 * 24 * 60 * 60 * 1000) return 'active';
  return 'idle';
}

app.post('/api/fleet/register', async (c) => {
  try {
    if (!c.env.DB) return c.json({ error: 'database unavailable' }, 503);
    await ensureFleetDevicesTable(c.env.DB);
    const body = (await c.req.json().catch(() => ({}))) as any;
    const nodeKey = String(body.nodeKey || '').trim().slice(0, 120);
    if (!nodeKey) return c.json({ error: 'nodeKey required' }, 400);

    const now = new Date().toISOString();
    const platform = inferPlatformFromMeta(body.platform, body.deviceModel, body.userAgent);
    const appVersion = String(body.appVersion || '1.1.x').trim().slice(0, 48);
    const deviceModel = body.deviceModel ? String(body.deviceModel).trim().slice(0, 120) : null;
    const customerEmail = body.customerEmail ? String(body.customerEmail).trim().slice(0, 160) : null;
    const customerName = body.customerName ? String(body.customerName).trim().slice(0, 120) : null;
    const customerPhone = body.customerPhone ? String(body.customerPhone).trim().slice(0, 40) : null;
    const orgCode = body.orgCode ? String(body.orgCode).trim().slice(0, 64) : null;
    const firstInstalledAt = body.firstInstalledAt ? String(body.firstInstalledAt).trim().slice(0, 64) : now;
    const userAgent = body.userAgent ? String(body.userAgent).trim().slice(0, 240) : (c.req.header('User-Agent') || '').slice(0, 240);
    const ipAddress = (c.req.header('CF-Connecting-IP') || '').slice(0, 64);

    await c.env.DB.prepare(
      `INSERT INTO fleet_devices (
         node_key, platform, app_version, device_model,
         customer_email, customer_name, customer_phone, org_code,
         first_installed_at, last_seen_at, ip_address, user_agent, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online')
       ON CONFLICT(node_key) DO UPDATE SET
         platform = excluded.platform,
         app_version = excluded.app_version,
         device_model = COALESCE(excluded.device_model, fleet_devices.device_model),
         customer_email = COALESCE(excluded.customer_email, fleet_devices.customer_email),
         customer_name = COALESCE(excluded.customer_name, fleet_devices.customer_name),
         customer_phone = COALESCE(excluded.customer_phone, fleet_devices.customer_phone),
         org_code = COALESCE(excluded.org_code, fleet_devices.org_code),
         last_seen_at = excluded.last_seen_at,
         ip_address = COALESCE(excluded.ip_address, fleet_devices.ip_address),
         user_agent = COALESCE(excluded.user_agent, fleet_devices.user_agent),
         status = 'online'`
    )
      .bind(
        nodeKey,
        platform,
        appVersion,
        deviceModel,
        customerEmail,
        customerName,
        customerPhone,
        orgCode,
        firstInstalledAt,
        now,
        ipAddress || null,
        userAgent || null
      )
      .run();

    return c.json({ success: true, nodeKey, status: 'registered', persisted: 'd1', timestamp: now });
  } catch (err: any) {
    return c.json({ error: err?.message || 'Fleet registration failed' }, 500);
  }
});

app.post('/api/fleet/heartbeat', async (c) => {
  try {
    if (!c.env.DB) return c.json({ error: 'database unavailable' }, 503);
    await ensureFleetDevicesTable(c.env.DB);
    const body = (await c.req.json().catch(() => ({}))) as any;
    const nodeKey = String(body.nodeKey || '').trim().slice(0, 120);
    if (!nodeKey) return c.json({ error: 'nodeKey required' }, 400);

    const now = new Date().toISOString();
    const platform = inferPlatformFromMeta(body.platform, body.deviceModel, body.userAgent);
    const appVersion = String(body.appVersion || '1.1.x').trim().slice(0, 48);
    const deviceModel = body.deviceModel ? String(body.deviceModel).trim().slice(0, 120) : null;
    const customerEmail = body.customerEmail ? String(body.customerEmail).trim().slice(0, 160) : null;
    const customerName = body.customerName ? String(body.customerName).trim().slice(0, 120) : null;
    const customerPhone = body.customerPhone ? String(body.customerPhone).trim().slice(0, 40) : null;
    const orgCode = body.orgCode ? String(body.orgCode).trim().slice(0, 64) : null;
    const userAgent = body.userAgent ? String(body.userAgent).trim().slice(0, 240) : (c.req.header('User-Agent') || '').slice(0, 240);
    const ipAddress = (c.req.header('CF-Connecting-IP') || '').slice(0, 64);

    // Upsert so heartbeats from devices that booted offline still create a permanent record
    await c.env.DB.prepare(
      `INSERT INTO fleet_devices (
         node_key, platform, app_version, device_model,
         customer_email, customer_name, customer_phone, org_code,
         first_installed_at, last_seen_at, ip_address, user_agent, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online')
       ON CONFLICT(node_key) DO UPDATE SET
         platform = COALESCE(excluded.platform, fleet_devices.platform),
         app_version = COALESCE(excluded.app_version, fleet_devices.app_version),
         device_model = COALESCE(excluded.device_model, fleet_devices.device_model),
         customer_email = COALESCE(excluded.customer_email, fleet_devices.customer_email),
         customer_name = COALESCE(excluded.customer_name, fleet_devices.customer_name),
         customer_phone = COALESCE(excluded.customer_phone, fleet_devices.customer_phone),
         org_code = COALESCE(excluded.org_code, fleet_devices.org_code),
         last_seen_at = excluded.last_seen_at,
         ip_address = COALESCE(excluded.ip_address, fleet_devices.ip_address),
         user_agent = COALESCE(excluded.user_agent, fleet_devices.user_agent),
         status = 'online'`
    )
      .bind(
        nodeKey,
        platform,
        appVersion,
        deviceModel,
        customerEmail,
        customerName,
        customerPhone,
        orgCode,
        now,
        now,
        ipAddress || null,
        userAgent || null
      )
      .run();

    return c.json({ success: true, timestamp: now });
  } catch (err: any) {
    return c.json({ error: err?.message || 'Fleet heartbeat failed' }, 500);
  }
});

app.get('/api/fleet/devices', async (c) => {
  try {
    if (!c.env.DB) return c.json({ error: 'database unavailable' }, 503);
    if (!(await isSuperAdminRequest(c.env, c.req.raw))) {
      return c.json({ error: 'Unauthorised' }, 401);
    }
    await ensureFleetDevicesTable(c.env.DB);

    const [fleetRes, tokensRes, usersRes, profilesRes] = await Promise.all([
      c.env.DB.prepare('SELECT * FROM fleet_devices ORDER BY last_seen_at DESC LIMIT 1000')
        .all()
        .catch(() => ({ results: [] })),
      c.env.DB.prepare(
        `SELECT phone, COUNT(*) AS token_count, MIN(updated_at) AS first_seen, MAX(updated_at) AS last_seen
           FROM sl_device_tokens GROUP BY phone ORDER BY last_seen DESC LIMIT 1000`
      )
        .all()
        .catch(() => ({ results: [] })),
      c.env.DB.prepare(
        `SELECT id, username, email, phone, org_id, app_version, device_model, last_seen, created_at
           FROM users ORDER BY COALESCE(last_seen, created_at) DESC LIMIT 1000`
      )
        .all()
        .catch(() => ({ results: [] })),
      c.env.DB.prepare('SELECT phone, name, updated_at FROM sl_profiles LIMIT 1000')
        .all()
        .catch(() => ({ results: [] })),
    ]);

    const profileNameByPhone = new Map<string, string>();
    for (const p of (profilesRes?.results ?? []) as any[]) {
      const k = normalizeFleetPhone(p.phone);
      if (k && p.name) profileNameByPhone.set(k, String(p.name));
    }

    const userByPhone = new Map<string, any>();
    for (const u of (usersRes?.results ?? []) as any[]) {
      const k = normalizeFleetPhone(u.phone);
      if (k) userByPhone.set(k, u);
    }

    const devices: any[] = [];
    const seenPhones = new Set<string>();
    const seenEmails = new Set<string>();

    // 1. Live Fleet Registry records (direct APK / Lite / EXE / Web heartbeats)
    for (const row of (fleetRes?.results ?? []) as any[]) {
      const lastSeen = String(row.last_seen_at || row.first_installed_at || new Date().toISOString());
      const pKey = normalizeFleetPhone(row.customer_phone);
      const eKey = String(row.customer_email || '').trim().toLowerCase();
      if (pKey) seenPhones.add(pKey);
      if (eKey) seenEmails.add(eKey);
      devices.push({
        node_key: String(row.node_key),
        platform: String(row.platform || 'web_pwa'),
        app_version: String(row.app_version || '1.1.x'),
        device_model: row.device_model || null,
        customer_email: row.customer_email || null,
        customer_name: row.customer_name || (pKey ? profileNameByPhone.get(pKey) || null : null),
        customer_phone: row.customer_phone || null,
        org_code: row.org_code || null,
        first_installed_at: String(row.first_installed_at || lastSeen),
        last_seen_at: lastSeen,
        status: computeFleetStatus(lastSeen),
        source: 'fleet_heartbeat',
      });
    }

    // 2. Previously installed Android/FCM devices recorded in sl_device_tokens (even on older APK builds)
    for (const t of (tokensRes?.results ?? []) as any[]) {
      const pKey = normalizeFleetPhone(t.phone);
      if (!pKey || seenPhones.has(pKey)) continue;
      seenPhones.add(pKey);
      const linkedUser = userByPhone.get(pKey);
      if (linkedUser?.email) seenEmails.add(String(linkedUser.email).trim().toLowerCase());
      const lastMs = Number(t.last_seen || linkedUser?.last_seen || Date.now());
      const firstMs = Number(t.first_seen || linkedUser?.created_at || lastMs);
      const lastIso = new Date(lastMs).toISOString();
      const firstIso = new Date(firstMs).toISOString();
      devices.push({
        node_key: `FCM-APP-${pKey.slice(-6)}`,
        platform: inferPlatformFromMeta(null, linkedUser?.device_model, 'android'),
        app_version: String(linkedUser?.app_version || 'Legacy APK'),
        device_model: linkedUser?.device_model || `Android App (${Number(t.token_count || 1)} token${Number(t.token_count || 1) === 1 ? '' : 's'})`,
        customer_email: linkedUser?.email || null,
        customer_name: profileNameByPhone.get(pKey) || linkedUser?.username || null,
        customer_phone: String(t.phone || ''),
        org_code: linkedUser?.org_id || null,
        first_installed_at: firstIso,
        last_seen_at: lastIso,
        status: computeFleetStatus(lastIso),
        source: 'fcm_token',
      });
    }

    // 3. Previously installed user accounts with app telemetry in D1 users table
    for (const u of (usersRes?.results ?? []) as any[]) {
      const pKey = normalizeFleetPhone(u.phone);
      const eKey = String(u.email || '').trim().toLowerCase();
      if ((pKey && seenPhones.has(pKey)) || (eKey && seenEmails.has(eKey))) continue;
      if (!u.last_seen && !u.app_version && !u.device_model) continue;
      if (pKey) seenPhones.add(pKey);
      if (eKey) seenEmails.add(eKey);
      const lastMs = Number(u.last_seen || u.created_at || Date.now());
      const firstMs = Number(u.created_at || lastMs);
      const lastIso = new Date(lastMs).toISOString();
      const firstIso = new Date(firstMs).toISOString();
      devices.push({
        node_key: `USER-NODE-${String(u.id || '').slice(0, 12).toUpperCase()}`,
        platform: inferPlatformFromMeta(null, u.device_model, null),
        app_version: String(u.app_version || 'Legacy Install'),
        device_model: u.device_model || 'Registered Client Device',
        customer_email: u.email || null,
        customer_name: u.username || (pKey ? profileNameByPhone.get(pKey) || null : null),
        customer_phone: u.phone || null,
        org_code: u.org_id || null,
        first_installed_at: firstIso,
        last_seen_at: lastIso,
        status: computeFleetStatus(lastIso),
        source: 'account_telemetry',
      });
    }

    devices.sort((a, b) => Date.parse(b.last_seen_at || '0') - Date.parse(a.last_seen_at || '0'));

    const summary = {
      total: devices.length,
      online: devices.filter((d) => d.status === 'online').length,
      active: devices.filter((d) => d.status === 'online' || d.status === 'active').length,
      android: devices.filter((d) => String(d.platform).includes('android')).length,
      windows: devices.filter((d) => String(d.platform).includes('windows')).length,
      web: devices.filter((d) => String(d.platform).includes('web')).length,
      liveFleetCount: devices.filter((d) => d.source === 'fleet_heartbeat').length,
      recoveredLegacyCount: devices.filter((d) => d.source !== 'fleet_heartbeat').length,
    };

    return c.json({ success: true, count: devices.length, summary, devices });
  } catch (err: any) {
    return c.json({ error: err?.message || 'Failed to load fleet devices' }, 500);
  }
});

// ── APP VERSION POLICY (Minimum Version Gate) ─────────────────────────────────
app.get('/api/app/version-policy', async (c) => {
  const row: any = await c.env.DB?.prepare("SELECT value FROM app_config WHERE key = 'min_supported_version'").first().catch(() => null);
  const idxObj: any = await (c.env as any).RELEASES?.get('versions/index.json').catch(() => null);
  const list = idxObj ? await idxObj.json().catch(() => []) : [];
  const latestVer = Array.isArray(list) && list[0]?.version ? String(list[0].version) : '1.1.1211';
  return c.json({
    minSupportedVersion: row?.value || '1.0.0',
    latestVersion: latestVer,
    updateUrl: 'https://safetylink.online/#/download',
  });
});

app.post('/api/admin/version-policy', async (c) => {
  if (!(await adminAuthorised(c.env, c.req.raw))) return c.json({ error: 'Unauthorised' }, 401 as any);
  const { minSupportedVersion } = (await c.req.json().catch(() => ({}))) as any;
  if (!minSupportedVersion) return c.json({ error: 'minSupportedVersion required' }, 400);
  await c.env.DB?.prepare(
    "INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES ('min_supported_version', ?, ?)"
  ).bind(String(minSupportedVersion), Date.now()).run().catch(() => {});
  return c.json({ ok: true, minSupportedVersion: String(minSupportedVersion) });
});

// ── ORG MEMBERS & JOIN REQUESTS ───────────────────────────────────────────────
const isOrgAuthorized = (c: any, targetOrgId: string): boolean => {
  const tokenOrg = String(c.get('orgId') || '').trim().toUpperCase();
  const paramOrg = String(targetOrgId || '').trim().toUpperCase();
  return Boolean(tokenOrg && (tokenOrg === paramOrg || tokenOrg === 'SL-ADMIN-0000'));
};

app.get('/api/org/:orgId/members', authMiddleware, async (c) => {
  const orgId = c.req.param('orgId');
  if (!isOrgAuthorized(c, orgId)) return c.json({ error: 'Forbidden' }, 403);
  if (!c.env.DB) return c.json([]);
  await ensureAuthSchema(c.env.DB);
  const { results } = await c.env.DB.prepare(
    'SELECT id, username, full_name, email, phone, role, status, app_version, device_model, last_seen, lat, lng, sos_active FROM users WHERE UPPER(org_id)=UPPER(?) ORDER BY last_seen DESC LIMIT 200'
  ).bind(orgId).all().catch(() => ({ results: [] }));
  return c.json(results || []);
});

app.get('/api/org/:orgId/join-requests', authMiddleware, async (c) => {
  const orgId = c.req.param('orgId');
  if (!isOrgAuthorized(c, orgId)) return c.json({ error: 'Forbidden' }, 403);
  if (!c.env.DB) return c.json({ requests: [] });
  await ensureAuthSchema(c.env.DB);
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM org_join_requests WHERE UPPER(org_id)=UPPER(?) AND status='PENDING' ORDER BY created_at DESC LIMIT 100"
  ).bind(orgId).all().catch(() => ({ results: [] }));
  return c.json({ requests: results || [] });
});

app.post('/api/org/:orgId/join-requests', authMiddleware, async (c) => {
  if (c.env.DB) await ensureAuthSchema(c.env.DB);
  const orgId = c.req.param('orgId').trim().toUpperCase();
  if (!orgId) return c.json({ error: 'Organization code is required' }, 400);

  let orgRecord: any = null;
  if (c.env.DB) {
    orgRecord = await c.env.DB.prepare('SELECT id, name FROM organisations WHERE UPPER(id) = UPPER(?) LIMIT 1')
      .bind(orgId).first().catch(() => null);
    if (!orgRecord) {
      return c.json({ error: `Organization code "${orgId}" was not found. Please check the code with your organization administrator.` }, 404);
    }
  }

  const body: any = await c.req.json().catch(() => ({}));
  const authedUserId = String(c.get('userId') || '').trim();
  const isSuper = String(c.get('orgId') || '').toUpperCase() === 'SL-ADMIN-0000';
  const targetUserId = isSuper ? (String(body.userId || '').trim() || authedUserId || crypto.randomUUID()) : (authedUserId || crypto.randomUUID());
  const requestedRole = String(body.requestedRole || 'Community Member').trim() || 'Community Member';
  const now = Date.now();

  if (c.env.DB) {
    const existingPending: any = await c.env.DB.prepare(
      "SELECT id FROM org_join_requests WHERE UPPER(org_id)=UPPER(?) AND user_id=? AND status='PENDING' LIMIT 1"
    ).bind(orgId, targetUserId).first().catch(() => null);
    if (existingPending?.id) {
      await c.env.DB.prepare(
        'UPDATE org_join_requests SET requested_role=?, full_name=COALESCE(NULLIF(?, ""), full_name), phone=COALESCE(NULLIF(?, ""), phone), email=COALESCE(NULLIF(?, ""), email), created_at=? WHERE id=?'
      ).bind(requestedRole, body.fullName || '', body.phone || '', body.email || c.get('email') || '', now, existingPending.id).run().catch(() => {});
      return c.json({ ok: true, id: existingPending.id, status: 'PENDING', orgName: orgRecord?.name || orgId, notified: true, duplicate: true });
    }
  }

  const reqId = crypto.randomUUID();
  await c.env.DB?.prepare(
    `INSERT INTO org_join_requests (id, org_id, user_id, username, full_name, phone, email, requested_role, status, created_at) VALUES (?,?,?,?,?,?,?,?,'PENDING',?)`
  ).bind(reqId, orgId, targetUserId, body.username || '', body.fullName || '', body.phone || '', body.email || c.get('email') || '', requestedRole, now).run();

  await c.env.DB?.prepare('INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), targetUserId, 'ORG_JOIN_REQUEST', orgId, `${body.fullName || body.username || targetUserId} requested to join ${orgRecord?.name || orgId} as ${requestedRole}`, now)
    .run().catch(() => {});

  return c.json({ ok: true, id: reqId, status: 'PENDING', orgName: orgRecord?.name || orgId, notified: true });
});

app.post('/api/org/:orgId/join-requests/:requestId/approve', authMiddleware, async (c) => {
  const { orgId, requestId } = c.req.param();
  if (!isOrgAuthorized(c, orgId)) return c.json({ error: 'Forbidden' }, 403);
  if (c.env.DB) await ensureAuthSchema(c.env.DB);
  const reqRow: any = await c.env.DB?.prepare(
    "SELECT * FROM org_join_requests WHERE (id=? OR user_id=?) AND UPPER(org_id)=UPPER(?) ORDER BY CASE WHEN status='PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 1"
  ).bind(requestId, requestId, orgId).first().catch(() => null);
  if (!reqRow) return c.json({ error: 'Join request not found' }, 404);
  await c.env.DB?.prepare("UPDATE org_join_requests SET status='APPROVED' WHERE id=?").bind(reqRow.id).run();
  await c.env.DB?.prepare('UPDATE users SET org_id=?, role=? WHERE id=?').bind(orgId.toUpperCase(), reqRow.requested_role || 'Community Member', reqRow.user_id).run().catch(() => {});
  await c.env.DB?.prepare('INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), orgId.toUpperCase(), 'ORG_JOIN_APPROVED', reqRow.user_id, `Approved ${reqRow.full_name || reqRow.username || reqRow.user_id} as ${reqRow.requested_role || 'Community Member'}`, Date.now())
    .run().catch(() => {});
  return c.json({ ok: true, status: 'APPROVED', userId: reqRow.user_id });
});

app.post('/api/org/:orgId/join-requests/:requestId/reject', authMiddleware, async (c) => {
  const { orgId, requestId } = c.req.param();
  if (!isOrgAuthorized(c, orgId)) return c.json({ error: 'Forbidden' }, 403);
  if (c.env.DB) await ensureAuthSchema(c.env.DB);
  await c.env.DB?.prepare("UPDATE org_join_requests SET status='REJECTED' WHERE (id=? OR user_id=?) AND UPPER(org_id)=UPPER(?)").bind(requestId, requestId, orgId).run();
  await c.env.DB?.prepare('INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), orgId.toUpperCase(), 'ORG_JOIN_REJECTED', requestId, `Rejected join request ${requestId}`, Date.now())
    .run().catch(() => {});
  return c.json({ ok: true, status: 'REJECTED' });
});

app.post('/api/org/:orgId/members/:userId/status', authMiddleware, async (c) => {
  const { orgId, userId } = c.req.param();
  if (!isOrgAuthorized(c, orgId)) return c.json({ error: 'Forbidden' }, 403);
  if (c.env.DB) await ensureAuthSchema(c.env.DB);
  const body: any = await c.req.json().catch(() => ({}));
  const action = String(body.action || 'ACTIVATE').toUpperCase();
  const nextStatus = action === 'SUSPEND' ? 'suspended' : action === 'DEACTIVATE' ? 'deactivated' : 'active';
  await c.env.DB?.prepare('UPDATE users SET status=? WHERE id=? AND UPPER(org_id)=UPPER(?)').bind(nextStatus, userId, orgId).run();
  await c.env.DB?.prepare('INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), orgId.toUpperCase(), `ORG_MEMBER_${action}`, userId, body.reason || '', Date.now()).run().catch(() => {});
  return c.json({ ok: true, userId, status: nextStatus });
});

app.delete('/api/org/:orgId/members/:userId', authMiddleware, async (c) => {
  const { orgId, userId } = c.req.param();
  if (!isOrgAuthorized(c, orgId)) return c.json({ error: 'Forbidden' }, 403);
  if (c.env.DB) await ensureAuthSchema(c.env.DB);
  await c.env.DB?.prepare('UPDATE users SET org_id=NULL WHERE id=? AND UPPER(org_id)=UPPER(?)').bind(userId, orgId).run();
  await c.env.DB?.prepare("UPDATE org_join_requests SET status='DISCONNECTED' WHERE user_id=? AND UPPER(org_id)=UPPER(?)").bind(userId, orgId).run().catch(() => {});
  await c.env.DB?.prepare('INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), orgId.toUpperCase(), 'ORG_MEMBER_DISCONNECTED', userId, 'Member disconnected by Organization Admin', Date.now()).run().catch(() => {});
  return c.json({ ok: true, userId, disconnected: true });
});

app.post('/api/user/org/disconnect', authMiddleware, async (c) => {
  if (c.env.DB) await ensureAuthSchema(c.env.DB);
  const body: any = await c.req.json().catch(() => ({}));
  const authedUserId = String(c.get('userId') || '').trim();
  const isSuper = String(c.get('orgId') || '').toUpperCase() === 'SL-ADMIN-0000';
  const requestedUserId = String(body.userId || '').trim();
  const userId = isSuper ? (requestedUserId || authedUserId) : authedUserId;
  const email = String(c.get('email') || '').trim();
  if (!userId && !email) return c.json({ error: 'User identity required' }, 400);
  if (userId) {
    await c.env.DB?.prepare('UPDATE users SET org_id=NULL WHERE id=?').bind(userId).run();
  } else {
    await c.env.DB?.prepare('UPDATE users SET org_id=NULL WHERE LOWER(email)=LOWER(?)').bind(email).run();
  }
  return c.json({ ok: true, disconnected: true });
});

// ── INCIDENTS ─────────────────────────────────────────────────────────────────
app.get('/api/org/:orgId/incidents', authMiddleware, async (c) => {
  const orgId = c.req.param('orgId');
  if (!isOrgAuthorized(c, orgId)) return c.json({ error: 'Forbidden' }, 403);
  if (!c.env.DB) return c.json([]);
  await ensureAuthSchema(c.env.DB);
  const { results } = await c.env.DB.prepare(
    `SELECT i.*, u.username AS user_username, u.full_name AS user_full_name, u.phone AS user_phone
     FROM incidents i
     LEFT JOIN users u ON u.id = i.user_id
     WHERE UPPER(i.org_id)=UPPER(?)
     ORDER BY i.created_at DESC LIMIT 100`
  ).bind(orgId).all().catch(() => ({ results: [] }));
  return c.json(results || []);
});

app.post('/api/org/:orgId/incidents/:id/resolve', authMiddleware, async (c) => {
  const { orgId, id } = c.req.param();
  if (!isOrgAuthorized(c, orgId)) return c.json({ error: 'Forbidden' }, 403);
  if (c.env.DB) await ensureAuthSchema(c.env.DB);
  const row: any = await c.env.DB!.prepare('SELECT user_id FROM incidents WHERE id=? AND UPPER(org_id)=UPPER(?)').bind(id, orgId).first().catch(() => null);
  await c.env.DB!.prepare('UPDATE incidents SET resolved=1 WHERE id=? AND UPPER(org_id)=UPPER(?)').bind(id, orgId).run();
  if (row?.user_id) {
    await c.env.DB!.prepare('UPDATE users SET sos_active=0 WHERE id=? AND UPPER(org_id)=UPPER(?)').bind(row.user_id, orgId).run().catch(() => {});
  }
  return c.json({ ok: true });
});

// ── SUPERADMIN ────────────────────────────────────────────────────────────────
app.post('/api/admin/users/:id/status', async (c) => {
  if (!(await adminAuthorised(c.env, c.req.raw))) return c.json({ error: 'Unauthorised' }, 401 as any);
  const { id } = c.req.param();
  const body: any = await c.req.json().catch(() => ({}));
  const action = String(body.action || '').toUpperCase(); // ACTIVATE | DEACTIVATE | SUSPEND | REVOKE_SESSIONS
  if (action === 'REVOKE_SESSIONS') {
    await c.env.DB?.prepare('UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?').bind(id).run();
  } else {
    const nextStatus = action === 'SUSPEND' ? 'suspended' : action === 'DEACTIVATE' ? 'deactivated' : 'active';
    await c.env.DB?.prepare('UPDATE users SET status = ? WHERE id = ?').bind(nextStatus, id).run();
  }
  await c.env.DB?.prepare('INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), 'SUPERADMIN', action, id, body.reason || '', Date.now()).run().catch(() => {});
  return c.json({ ok: true, id, action });
});

app.get('/api/admin/audit-logs', async (c) => {
  if (!(await adminAuthorised(c.env, c.req.raw))) return c.json({ error: 'Unauthorised' }, 401 as any);
  const { results } = await c.env.DB!.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100').all().catch(() => ({ results: [] }));
  return c.json({ logs: results || [] });
});

app.get('/api/superadmin/orgs', authMiddleware, async (c) => {
  if (c.get('orgId') !== 'SL-ADMIN-0000') return c.json({ error: 'Forbidden' }, 403);
  const { results } = await c.env.DB!.prepare('SELECT id, name, contact_email, created_at FROM organisations').all();
  return c.json(results);
});

app.post('/api/superadmin/orgs/:id/unlock', authMiddleware, async (c) => {
  if (c.get('orgId') !== 'SL-ADMIN-0000') return c.json({ error: 'Forbidden' }, 403);
  await c.env.DB!.prepare('UPDATE organisations SET created_at=? WHERE id=?').bind(Date.now(), c.req.param('id')).run();
  return c.json({ ok: true });
});

// ── PAYFAST CHECKOUT & VERIFIED ITN ───────────────────────────────────────────
app.post('/api/payfast/checkout', async (c) => {
  const merchantId = (c.env.PAYFAST_MERCHANT_ID || '').trim();
  const merchantKey = (c.env.PAYFAST_MERCHANT_KEY || '').trim();
  if (!merchantId || !merchantKey) {
    return c.json({ error: 'PayFast merchant credentials are not configured on this server.' }, 503 as any);
  }
  const { plan_name, amount, email, orgId, userId } = (await c.req.json().catch(() => ({}))) as any;
  const parsedAmount = Number(amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    return c.json({ error: 'Valid payment amount is required.' }, 400 as any);
  }
  const pfData: Record<string, string> = {
    merchant_id: merchantId,
    merchant_key: merchantKey,
    return_url: 'https://safetylink.online/#/payment-success',
    cancel_url: 'https://safetylink.online/#/payment-cancel',
    notify_url: 'https://api.safetylink.online/api/payfast/notify',
    email_address: String(email || 'user@safetylink.online').trim(),
    m_payment_id: `SL-${Date.now()}`,
    amount: parsedAmount.toFixed(2),
    item_name: `SafetyLink ${String(plan_name || 'Plan').slice(0, 64)}`,
  };
  if (orgId) pfData.custom_str1 = String(orgId).trim().slice(0, 64);
  if (userId) pfData.custom_str2 = String(userId).trim().slice(0, 64);
  pfData.signature = buildPayfastSignature(pfData, c.env.PAYFAST_PASSPHRASE);
  const host = String(c.env.PAYFAST_SANDBOX || '').toLowerCase() === 'true'
    ? 'https://sandbox.payfast.co.za/eng/process'
    : 'https://www.payfast.co.za/eng/process';
  const query = new URLSearchParams(pfData).toString();
  return c.json({ success: true, url: `${host}?${query}` });
});

app.post('/api/payfast/notify', async (c) => {
  const merchantId = (c.env.PAYFAST_MERCHANT_ID || '').trim();
  if (!merchantId) return c.json({ error: 'PayFast not configured' }, 503 as any);
  const raw = await c.req.text();
  const params = new URLSearchParams(raw);
  const incoming: Record<string, string> = {};
  for (const [k, v] of params.entries()) incoming[k] = v;
  const givenSig = String(incoming.signature || '').trim().toLowerCase();
  if (!givenSig || incoming.merchant_id !== merchantId) {
    return c.json({ error: 'Invalid PayFast ITN merchant or signature' }, 401 as any);
  }
  const expectedSig = buildPayfastSignature(incoming, c.env.PAYFAST_PASSPHRASE);
  if (!safeEq(givenSig, expectedSig)) {
    return c.json({ error: 'PayFast ITN signature mismatch' }, 401 as any);
  }
  const paymentStatus = String(incoming.payment_status || '').toUpperCase();
  const orgId = String(incoming.custom_str1 || '').trim();
  const userId = String(incoming.custom_str2 || '').trim();
  const buyerEmail = String(incoming.email_address || '').trim().toLowerCase();
  if (paymentStatus === 'COMPLETE' && c.env.DB) {
    // Activate individual consumer subscription by userId or buyer email
    if (userId) {
      await c.env.DB.prepare(
        `UPDATE users SET status = 'active' WHERE id = ?`
      ).bind(userId).run().catch(() => {});
    } else if (buyerEmail) {
      await c.env.DB.prepare(
        `UPDATE users SET status = 'active' WHERE LOWER(email) = ?`
      ).bind(buyerEmail).run().catch(() => {});
    }
    const targetRef = userId || orgId || buyerEmail || incoming.m_payment_id || 'CONSUMER';
    await c.env.DB.prepare(
      'INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)'
    ).bind(
      crypto.randomUUID(),
      'PAYFAST_ITN',
      'PAYMENT_COMPLETE',
      targetRef,
      JSON.stringify({
        pf_payment_id: incoming.pf_payment_id,
        m_payment_id: incoming.m_payment_id,
        amount_gross: incoming.amount_gross,
        orgId: orgId || undefined,
        userId: userId || undefined,
        email: buyerEmail || undefined,
      }),
      Date.now()
    ).run().catch(() => {});
  }
  return c.json({ ok: true, payment_status: paymentStatus });
});

// ── PAYSTACK CHECKOUT INITIALIZE, VERIFY & SIGNED WEBHOOK ─────────────────────
app.post('/api/paystack/initialize', async (c) => {
  const secretKey = String(c.env.PAYSTACK_SECRET_KEY || '').trim();
  if (!secretKey) {
    return c.json({ error: 'Paystack credentials are not configured on this server.' }, 503 as any);
  }
  const body = (await c.req.json().catch(() => ({}))) as any;
  const email = String(body.email || '').trim();
  const amount = Math.round(Number(body.amount || 0));
  const planId = String(body.planId || 'individual_premium').trim().slice(0, 64);
  if (!email || !email.includes('@') || !Number.isFinite(amount) || amount < 100) {
    return c.json({ error: 'Valid email and amount (in cents) are required.' }, 400 as any);
  }
  const reference = `SL-${planId.toUpperCase()}-${Date.now()}`;
  const resp = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email,
      amount,
      currency: 'ZAR',
      reference,
      callback_url: 'https://safetylink.online/#/payment-success',
      metadata: {
        planId,
        userId: String(body.userId || body.metadata?.userId || '').trim().slice(0, 64),
        orgId: String(body.orgId || body.metadata?.orgId || '').trim().slice(0, 64),
        planName: String(body.metadata?.planName || planId).slice(0, 80),
      },
    }),
  });
  const data: any = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.status) {
    return c.json({ error: data?.message || 'Paystack initialization failed.' }, 502 as any);
  }
  return c.json({ status: true, data: data.data });
});

app.get('/api/paystack/verify/:reference', async (c) => {
  const secretKey = String(c.env.PAYSTACK_SECRET_KEY || '').trim();
  if (!secretKey) return c.json({ error: 'Paystack not configured' }, 503 as any);
  const reference = String(c.req.param('reference') || '').trim();
  if (!reference || !/^[A-Za-z0-9._-]{4,100}$/.test(reference)) {
    return c.json({ error: 'Invalid payment reference' }, 400 as any);
  }
  const resp = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  const data: any = await resp.json().catch(() => ({}));
  const tx = data?.data;
  const paid = resp.ok && data?.status === true && String(tx?.status || '').toLowerCase() === 'success';
  if (paid && c.env.DB) {
    const userId = String(tx?.metadata?.userId || '').trim();
    const email = String(tx?.customer?.email || '').trim().toLowerCase();
    if (userId) {
      await c.env.DB.prepare(`UPDATE users SET status = 'active' WHERE id = ?`).bind(userId).run().catch(() => {});
    } else if (email) {
      await c.env.DB.prepare(`UPDATE users SET status = 'active' WHERE LOWER(email) = ?`).bind(email).run().catch(() => {});
    }
  }
  return c.json({
    ok: paid,
    status: tx?.status || 'unknown',
    reference,
    amount: tx?.amount ?? 0,
    currency: tx?.currency || 'ZAR',
  });
});

app.post('/api/paystack/webhook', async (c) => {
  const secretKey = String(c.env.PAYSTACK_SECRET_KEY || '').trim();
  if (!secretKey) return c.json({ error: 'Paystack not configured' }, 503 as any);
  const raw = await c.req.text();
  const givenSig = String(c.req.header('x-paystack-signature') || '').trim().toLowerCase();
  if (!givenSig) return c.json({ error: 'Missing Paystack signature' }, 401 as any);
  const expectedSig = await hexHmacSha512(secretKey, raw);
  if (!safeEq(givenSig, expectedSig)) {
    return c.json({ error: 'Invalid Paystack signature' }, 401 as any);
  }
  let payload: any = {};
  try { payload = JSON.parse(raw); } catch { return c.json({ error: 'Invalid JSON' }, 400 as any); }
  const event = String(payload?.event || '');
  const tx = payload?.data || {};
  if (event === 'charge.success' && String(tx?.status || '').toLowerCase() === 'success' && c.env.DB) {
    const userId = String(tx?.metadata?.userId || '').trim();
    const orgId = String(tx?.metadata?.orgId || '').trim();
    const email = String(tx?.customer?.email || '').trim().toLowerCase();
    if (userId) {
      await c.env.DB.prepare(`UPDATE users SET status = 'active' WHERE id = ?`).bind(userId).run().catch(() => {});
    } else if (email) {
      await c.env.DB.prepare(`UPDATE users SET status = 'active' WHERE LOWER(email) = ?`).bind(email).run().catch(() => {});
    }
    await c.env.DB.prepare(
      'INSERT INTO audit_logs (id, actor, action, target_id, details, created_at) VALUES (?,?,?,?,?,?)'
    ).bind(
      crypto.randomUUID(),
      'PAYSTACK_WEBHOOK',
      'PAYMENT_COMPLETE',
      userId || orgId || email || String(tx?.reference || 'CONSUMER'),
      JSON.stringify({
        reference: tx?.reference,
        amount: tx?.amount,
        currency: tx?.currency || 'ZAR',
        planId: tx?.metadata?.planId,
        email: email || undefined,
      }),
      Date.now()
    ).run().catch(() => {});
  }
  return c.json({ ok: true, event });
});

// ── HEALTH CHECK ──────────────────────────────────────────────────────────────
app.get('/api/health', (c) => c.json({
  status: 'ok',
  service: 'SafetyLink API',
  version: '1.0.0',
  timestamp: new Date().toISOString(),
}));

// ── OFFLINE SYNC ──────────────────────────────────────────────────────────────
app.post('/api/sync/offline', async (c) => {
  const body = await c.req.json<any>().catch(() => ({}));
  const orgId = body.orgId || body.org_id || 'INDIVIDUAL';
  const items = Array.isArray(body.payload) ? body.payload : (Array.isArray(body.incidents) ? body.incidents : []);
  if (items.length === 0 && !Array.isArray(body.payload) && !Array.isArray(body.incidents)) {
    return c.json({ error: 'Invalid payload' }, 400);
  }
  const now = Date.now();
  const failedItems: any[] = [];
  for (const item of items) {
    try {
      await c.env.DB!.prepare(
        'INSERT OR IGNORE INTO incidents (id, org_id, user_id, type, lat, lng, created_at) VALUES (?,?,?,?,?,?,?)'
      ).bind(
        item.id || item.incidentId || crypto.randomUUID(),
        item.orgId || orgId || 'INDIVIDUAL',
        item.triggeredBy || item.userId || 'OFFLINE',
        'OFFLINE_SYNC',
        item.lat ?? item.latitude ?? null,
        item.lng ?? item.longitude ?? null,
        item.timestamp || now
      ).run();
    } catch {
      failedItems.push(item);
    }
  }
  return c.json({ ok: true, synced: items.length - failedItems.length, failedItems });
});

// ── GEMINI AI PROXY (FOR APK & PRODUCTION WEB) ────────────────────────────────
const wrapPcm16ToWavBase64 = (base64Pcm: string, sampleRate = 24000): string => {
  const binary = atob(base64Pcm);
  const pcmLen = binary.length;
  if (pcmLen >= 4 && binary.slice(0, 4) === 'RIFF') return base64Pcm;
  const wav = new Uint8Array(44 + pcmLen);
  const view = new DataView(wav.buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav[off + i] = s.charCodeAt(i);
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmLen, true);
  for (let i = 0; i < pcmLen; i++) wav[44 + i] = binary.charCodeAt(i);
  let out = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < wav.length; i += chunkSize) {
    out += String.fromCharCode(...wav.subarray(i, i + chunkSize));
  }
  return btoa(out);
};

const sanitizeWorkerChatContents = (history: unknown, message: string) => {
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  if (Array.isArray(history)) {
    for (const h of history.slice(-20)) {
      if (!h || typeof (h as any).text !== 'string') continue;
      const text = (h as any).text.trim();
      if (!text) continue;
      const role: 'user' | 'model' = (h as any).role === 'model' || (h as any).sender === 'bot' ? 'model' : 'user';
      if (contents.length === 0 && role === 'model') continue;
      const prev = contents[contents.length - 1];
      if (prev && prev.role === role) prev.parts[0].text += `\n${text}`;
      else contents.push({ role, parts: [{ text }] });
    }
  }
  if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
    contents.pop();
  }
  contents.push({ role: 'user', parts: [{ text: message.trim() }] });
  return contents;
};

app.get('/api/gemini/health', (c) => {
  return c.json({
    ok: true,
    configured: Boolean(c.env.GEMINI_API_KEY),
    defaultModel: 'gemini-2.5-flash',
    endpoints: ['chat', 'generate', 'tts', 'transcribe', 'analyze-image', 'safety-feed'],
  });
});

app.post('/api/gemini/chat', async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) return c.json({ error: 'Gemini AI key not configured on worker' }, 503 as any);
  const body = await c.req.json<any>().catch(() => ({}));
  const message = String(body?.message || '').trim();
  if (!message) return c.json({ error: 'message is required' }, 400 as any);

  const allowedModels: Record<string, string> = {
    'gemini-2.5-flash': 'gemini-2.5-flash',
    'gemini-2.5-flash-lite': 'gemini-2.5-flash-lite',
    'gemini-2.5-pro': 'gemini-2.5-pro',
    // Backward-compatible aliases from earlier APK/web builds
    'gemini-3.1-flash-lite': 'gemini-2.5-flash',
    'gemini-4-hydrogen': 'gemini-2.5-flash',
  };
  const model = body?.useFlashLite
    ? 'gemini-2.5-flash-lite'
    : (allowedModels[String(body?.model || '')] || 'gemini-2.5-flash');
  const sysText =
    body?.systemInstruction ||
    "You are Kleva (Lizzy), SafetyLink's calm, reassuring Post-Emergency Care Companion. Check if the user is physically safe, keep responses concise and practical, and share emergency numbers (10111 SAPS, 112 Emergency, 10177 Ambulance) when needed.";
  const fullSystem = body?.incidentContext ? `${sysText}\n\nRecent Incident Context:\n${body.incidentContext}` : sysText;

  const reqPayload: any = {
    system_instruction: { parts: [{ text: fullSystem }] },
    contents: sanitizeWorkerChatContents(body?.history, message),
  };
  if (body?.useSearch || body?.useMaps) {
    reqPayload.tools = [{ google_search: {} }];
  }

  let usedModel = model;
  let gRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${usedModel}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SafetyLink-Worker/1.0' },
      body: JSON.stringify(reqPayload),
    }
  );
  if (!gRes.ok && usedModel !== 'gemini-2.5-flash') {
    usedModel = 'gemini-2.5-flash';
    gRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${usedModel}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'SafetyLink-Worker/1.0' },
        body: JSON.stringify(reqPayload),
      }
    );
  }
  const data: any = await gRes.json().catch(() => ({}));
  if (!gRes.ok) {
    return c.json({ error: data?.error?.message || `Gemini error (${gRes.status})` }, gRes.status as any);
  }
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '')
    .join('')
    .trim();
  return c.json({ text, chunks: data?.candidates?.[0]?.groundingMetadata?.groundingChunks || [], model: usedModel });
});

app.post('/api/gemini/generate', async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) return c.json({ error: 'Gemini AI key not configured on worker' }, 503 as any);
  const body = await c.req.json<any>().catch(() => ({}));
  const prompt = String(body?.prompt || body?.message || '').trim();
  if (!prompt) return c.json({ error: 'prompt is required' }, 400 as any);

  const model = body?.useFlashLite ? 'gemini-2.5-flash-lite' : 'gemini-2.5-flash';
  const reqPayload: any = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
  };
  if (body?.systemInstruction) {
    reqPayload.system_instruction = { parts: [{ text: String(body.systemInstruction) }] };
  }
  if (body?.useSearch) {
    reqPayload.tools = [{ google_search: {} }];
  }

  const gRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SafetyLink-Worker/1.0' },
      body: JSON.stringify(reqPayload),
    }
  );
  const data: any = await gRes.json().catch(() => ({}));
  if (!gRes.ok) {
    return c.json({ error: data?.error?.message || `Gemini generate error (${gRes.status})` }, gRes.status as any);
  }
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '')
    .join('')
    .trim();
  return c.json({ text, chunks: data?.candidates?.[0]?.groundingMetadata?.groundingChunks || [], model });
});

app.post('/api/gemini/analyze-image', async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) return c.json({ error: 'Gemini AI key not configured on worker' }, 503 as any);
  const body = await c.req.json<any>().catch(() => ({}));
  if (!body?.imageBase64) return c.json({ error: 'imageBase64 is required' }, 400 as any);
  const prompt = String(body?.prompt || 'Analyze this safety evidence photo for hazards, security threats, or emergency indicators. Be concise and factual.');

  const gRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SafetyLink-Worker/1.0' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { data: String(body.imageBase64), mimeType: String(body.mimeType || 'image/jpeg') } },
            ],
          },
        ],
      }),
    }
  );
  const data: any = await gRes.json().catch(() => ({}));
  if (!gRes.ok) {
    return c.json({ error: data?.error?.message || `Gemini image analysis error (${gRes.status})` }, gRes.status as any);
  }
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '')
    .join('')
    .trim();
  return c.json({ text, model: 'gemini-2.5-flash' });
});

app.post('/api/gemini/safety-feed', async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) return c.json({ error: 'Gemini AI key not configured on worker' }, 503 as any);
  const body = await c.req.json<any>().catch(() => ({}));
  const locationName = String(body?.locationName || '').trim();
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  const areaLabel = locationName || (Number.isFinite(lat) && Number.isFinite(lng) ? `GPS ${lat.toFixed(4)}, ${lng.toFixed(4)}` : 'South Africa');

  const gRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SafetyLink-Worker/1.0' },
      body: JSON.stringify({
        tools: [{ google_search: {} }],
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Provide a concise, practical real-time public safety, traffic, and severe weather advisory for ${areaLabel} (focus on actionable safety tips and nearby emergency facilities like SAPS stations and hospitals). Keep it under 180 words.`,
              },
            ],
          },
        ],
      }),
    }
  );
  const data: any = await gRes.json().catch(() => ({}));
  if (!gRes.ok) {
    return c.json({ error: data?.error?.message || `Gemini safety-feed error (${gRes.status})` }, gRes.status as any);
  }
  const advisoryText = (data?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '')
    .join('')
    .trim();
  const searchChunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  return c.json({
    advisoryText,
    safeZonesText: '',
    searchChunks,
    mapsChunks: [],
    model: 'gemini-2.5-flash',
  });
});

app.post('/api/gemini/tts', async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) return c.json({ error: 'Gemini AI key not configured on worker' }, 503 as any);
  const body = await c.req.json<any>().catch(() => ({}));
  const text = String(body?.text || '').trim();
  if (!text) return c.json({ error: 'text is required' }, 400 as any);

  const gRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SafetyLink-Worker/1.0' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: text.slice(0, 1000) }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: body?.voiceName || 'Kore' } },
          },
        },
      }),
    }
  );
  const data: any = await gRes.json().catch(() => ({}));
  if (!gRes.ok) {
    return c.json({ error: data?.error?.message || `Gemini TTS error (${gRes.status})` }, gRes.status as any);
  }
  const inlineData = (data?.candidates?.[0]?.content?.parts || []).find((p: any) => p?.inlineData)?.inlineData;
  if (!inlineData?.data) return c.json({ error: 'No audio returned by TTS model' }, 502 as any);
  const rawMime = String(inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000');
  const rateMatch = rawMime.match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const audioBase64 = /pcm|l16|raw/i.test(rawMime)
    ? wrapPcm16ToWavBase64(inlineData.data, sampleRate)
    : inlineData.data;
  return c.json({ audioBase64, mimeType: 'audio/wav' });
});

app.post('/api/gemini/transcribe', async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) return c.json({ error: 'Gemini AI key not configured on worker' }, 503 as any);
  const body = await c.req.json<any>().catch(() => ({}));
  if (!body?.audioBase64) return c.json({ error: 'audioBase64 is required' }, 400 as any);

  const gRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SafetyLink-Worker/1.0' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: 'Transcribe this spoken audio accurately in English or the spoken language. Return plain transcript text only.' },
              { inlineData: { data: body.audioBase64, mimeType: body.mimeType || 'audio/webm' } },
            ],
          },
        ],
      }),
    }
  );
  const data: any = await gRes.json().catch(() => ({}));
  if (!gRes.ok) {
    return c.json({ error: data?.error?.message || `Gemini transcribe error (${gRes.status})` }, gRes.status as any);
  }
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '')
    .join('')
    .trim();
  return c.json({ text });
});

export default {
  fetch: app.fetch,
  scheduled(_controller: any, env: Env, ctx: any) {
    ctx.waitUntil(Promise.all([
      processPendingPcmRetries(env),
      checkGatewayStaleAlert(env),
    ]));
  },
};
