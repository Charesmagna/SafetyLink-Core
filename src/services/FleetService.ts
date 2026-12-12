import { Capacitor } from '@capacitor/core';
import { CURRENT_VERSION } from './UpdateService';
import { useAppStore } from '../utils/store';

export interface DeviceFleetInfo {
  nodeKey: string;
  platform: 'android_apk' | 'android_apk_lite' | 'windows_exe' | 'web_pwa' | 'ios_app';
  appVersion: string;
  deviceModel: string;
  firstInstalledAt: string;
  lastHeartbeat: string;
  userAgent: string;
  customerEmail?: string;
  customerName?: string;
  customerPhone?: string;
  orgCode?: string;
  isRegistered: boolean;
}

const STORAGE_KEY_NODE = 'sl_fleet_node_key';
const STORAGE_KEY_INSTALL_DATE = 'sl_fleet_first_install';
const PROD_FLEET_ORIGINS = [
  ((import.meta as any).env?.VITE_API_URL || '').replace(/\/$/, ''),
  'https://api.safetylink.online',
  'https://safetylink-api.tshilidzi-mukwevho54.workers.dev',
].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);

function isLocalExpressOrigin(): boolean {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return false;
  const host = window.location.hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.run.app')
  );
}

/**
 * Generates or retrieves the unique, immutable installation key for this client.
 * This key persists across app updates on the same device.
 */
export function getOrCreateDeviceNodeKey(): string {
  try {
    let key = localStorage.getItem(STORAGE_KEY_NODE);
    if (!key) {
      const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(4)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
      key = `SL-NODE-${randomHex}-${Date.now().toString(36).toUpperCase()}`;
      localStorage.setItem(STORAGE_KEY_NODE, key);
    }
    return key;
  } catch {
    return `SL-NODE-TEMP-${Date.now().toString(36).toUpperCase()}`;
  }
}

/**
 * Detects current runtime platform: Android APK, Android Lite APK, Windows Desktop EXE, iOS, or Web PWA.
 */
export function getRuntimePlatform(): 'android_apk' | 'android_apk_lite' | 'windows_exe' | 'web_pwa' | 'ios_app' {
  const isLite = (import.meta as any).env?.VITE_APP_FLAVOR === 'lite';
  const capPlatform = Capacitor.getPlatform();
  if (capPlatform === 'android') return isLite ? 'android_apk_lite' : 'android_apk';
  if (capPlatform === 'ios') return 'ios_app';
  if (typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron')) return 'windows_exe';
  return 'web_pwa';
}

/**
 * Parses a clean human-readable device model from the user agent.
 */
export function getDeviceModelLabel(): string {
  if (typeof navigator === 'undefined') return 'Unknown Device';
  const ua = navigator.userAgent || '';
  const androidMatch = ua.match(/Android\s([\d.]+);\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
  if (androidMatch) {
    return `Android ${androidMatch[1]} · ${androidMatch[2].trim()}`;
  }
  if (/Electron/i.test(ua)) {
    const arch = /ARM64|aarch64/i.test(ua) ? 'ARM64' : /WOW64|Win64|x64/i.test(ua) ? 'x64' : '32-bit';
    return `Windows Desktop (${arch})`;
  }
  if (/iPhone/i.test(ua)) return 'Apple iPhone (iOS)';
  if (/iPad/i.test(ua)) return 'Apple iPad (iPadOS)';
  if (/Android/i.test(ua)) return 'Android Mobile Device';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return 'Web Client';
}

/**
 * Gets or sets the original installation timestamp.
 */
export function getFirstInstallTimestamp(): string {
  try {
    let date = localStorage.getItem(STORAGE_KEY_INSTALL_DATE);
    if (!date) {
      date = new Date().toISOString();
      localStorage.setItem(STORAGE_KEY_INSTALL_DATE, date);
    }
    return date;
  } catch {
    return new Date().toISOString();
  }
}

function getActiveAccountIdentity() {
  let storeUser: any = null;
  let storeOrg: any = null;
  try {
    const st = useAppStore.getState();
    storeUser = st.currentUser;
    storeOrg = st.currentOrg;
  } catch {}

  const email =
    storeUser?.email ||
    storeOrg?.contactEmail ||
    localStorage.getItem('sl_user_email') ||
    undefined;
  const name =
    storeUser?.fullName ||
    storeUser?.name ||
    storeUser?.username ||
    storeOrg?.name ||
    localStorage.getItem('sl_user_name') ||
    undefined;
  const phone =
    storeUser?.phone ||
    localStorage.getItem('sl_user_phone') ||
    undefined;
  const orgCode =
    storeUser?.orgCode ||
    storeOrg?.code ||
    localStorage.getItem('sl_org_code') ||
    undefined;

  return { email, name, phone, orgCode };
}

/**
 * Returns complete device identity object.
 */
export function getDeviceFleetSnapshot(): DeviceFleetInfo {
  const acct = getActiveAccountIdentity();
  return {
    nodeKey: getOrCreateDeviceNodeKey(),
    platform: getRuntimePlatform(),
    appVersion: CURRENT_VERSION,
    deviceModel: getDeviceModelLabel(),
    firstInstalledAt: getFirstInstallTimestamp(),
    lastHeartbeat: new Date().toISOString(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    customerEmail: acct.email,
    customerName: acct.name,
    customerPhone: acct.phone,
    orgCode: acct.orgCode,
    isRegistered: localStorage.getItem('sl_fleet_registered') === 'true',
  };
}

async function postFleetPayload(endpointPath: '/api/fleet/register' | '/api/fleet/heartbeat', payload: Record<string, unknown>): Promise<boolean> {
  let deliveredToProd = false;

  for (const origin of PROD_FLEET_ORIGINS) {
    try {
      const res = await fetch(`${origin}${endpointPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        deliveredToProd = true;
        break;
      }
    } catch {
      // Try next production origin
    }
  }

  // Mirror to local Express server when running inside local dev / AI Studio preview
  if (isLocalExpressOrigin()) {
    try {
      const localRes = await fetch(endpointPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (localRes.ok && !deliveredToProd) {
        deliveredToProd = true;
      }
    } catch {
      // Ignore local mirror errors
    }
  }

  return deliveredToProd;
}

/**
 * Alerts the live SafetyLink server about an installation, update, or user login.
 */
export async function registerDeviceWithServer(customerOverride?: {
  email?: string;
  name?: string;
  phone?: string;
  orgCode?: string;
}): Promise<boolean> {
  try {
    const info = getDeviceFleetSnapshot();
    if (customerOverride?.email) info.customerEmail = customerOverride.email;
    if (customerOverride?.name) info.customerName = customerOverride.name;
    if (customerOverride?.phone) info.customerPhone = customerOverride.phone;
    if (customerOverride?.orgCode) info.orgCode = customerOverride.orgCode;

    const ok = await postFleetPayload('/api/fleet/register', info as unknown as Record<string, unknown>);
    if (ok) {
      try {
        localStorage.setItem('sl_fleet_registered', 'true');
      } catch {}
    }
    return ok;
  } catch (err) {
    console.warn('[FleetService] Registration ping deferred (offline mode):', err);
    return false;
  }
}

/**
 * Sends periodic heartbeat ping to maintain live presence and app version telemetry.
 */
export async function sendFleetHeartbeat(): Promise<void> {
  try {
    const info = getDeviceFleetSnapshot();
    await postFleetPayload('/api/fleet/heartbeat', {
      nodeKey: info.nodeKey,
      platform: info.platform,
      appVersion: info.appVersion,
      deviceModel: info.deviceModel,
      timestamp: new Date().toISOString(),
      customerEmail: info.customerEmail,
      customerName: info.customerName,
      customerPhone: info.customerPhone,
      orgCode: info.orgCode,
      userAgent: info.userAgent,
    });
  } catch {
    // Silent fail if offline
  }
}

let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let telemetryBound = false;
let lastBoundIdentityKey = '';

/**
 * Initializes fleet telemetry upon app launch and re-syncs automatically on login,
 * network reconnect, and app foreground resume.
 */
export function startFleetTelemetry(): void {
  void registerDeviceWithServer();

  if (!heartbeatInterval) {
    heartbeatInterval = setInterval(() => {
      void sendFleetHeartbeat();
    }, 5 * 60 * 1000);
  }

  if (!telemetryBound && typeof window !== 'undefined') {
    telemetryBound = true;

    // Re-register when the user signs in or switches organization/account
    useAppStore.subscribe((state) => {
      const identityKey = [
        state.currentUser?.id || '',
        state.currentUser?.email || '',
        state.currentUser?.phone || '',
        state.currentOrg?.code || '',
      ].join('|');
      if (identityKey !== '|||' && identityKey !== lastBoundIdentityKey) {
        lastBoundIdentityKey = identityKey;
        void registerDeviceWithServer({
          email: state.currentUser?.email || state.currentOrg?.contactEmail || undefined,
          name: state.currentUser?.fullName || state.currentUser?.username || state.currentOrg?.name || undefined,
          phone: state.currentUser?.phone || undefined,
          orgCode: state.currentUser?.orgCode || state.currentOrg?.code || undefined,
        });
      }
    });

    // Sync immediately when device regains internet or returns to foreground
    window.addEventListener('online', () => {
      void registerDeviceWithServer();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void sendFleetHeartbeat();
      }
    });
  }
}
