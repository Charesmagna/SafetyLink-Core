import { useState, useEffect } from 'react';

export interface ReleaseChannelEntry {
  channel: 'v1' | 'beta' | string;
  label: string;
  version: string;
  buildNumber: number | null;
  apkUrl: string;
  githubAssetUrl: string;
  sizeMb?: number | null;
  publishedAt: string;
  branch?: string;
}

export interface ReleaseHistoryItem {
  tag: string;
  buildNumber: number | null;
  channel: string;
  publishedAt: string;
  sizeMb: number | null;
  apkUrl: string;
  prerelease: boolean;
}

export interface ReleaseChannelsData {
  ok: boolean;
  loading: boolean;
  syncedAt: string;
  stable: ReleaseChannelEntry;
  lite: ReleaseChannelEntry;
  testing: ReleaseChannelEntry;
  sameBuildAsTesting: boolean;
  testingAhead: boolean;
  parityNotice: string;
  desktopExe: {
    version: string;
    buildNumber: number | null;
    url: string;
    x64Url: string;
    ia32Url: string;
    arm64Url: string;
  };
  recentReleases: ReleaseHistoryItem[];
}

const DEFAULT_CHANNELS: ReleaseChannelsData = {
  ok: true,
  loading: true,
  syncedAt: '',
  stable: {
    channel: 'v1',
    label: 'SafetyLink APK (Main)',
    version: 'v1.1.1249',
    buildNumber: 1249,
    apkUrl: 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/safetylink.apk',
    githubAssetUrl: 'https://github.com/Charesmagna/SafetyLink-Core/releases/download/v1.1.1249/SafetyLink-v1.1.1249-Signed.apk',
    sizeMb: 107.8,
    publishedAt: '2026-11-29T08:44:53Z',
    branch: 'main',
  },
  lite: {
    channel: 'lite',
    label: 'SafetyLink Lite APK',
    version: 'v1.1.1249',
    buildNumber: 1249,
    apkUrl: 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/lite/safetylink-lite.apk',
    githubAssetUrl: 'https://github.com/Charesmagna/SafetyLink-Core/releases',
    sizeMb: 14.5,
    publishedAt: '2026-11-29T08:44:53Z',
    branch: 'main',
  },
  testing: {
    channel: 'beta',
    label: 'SafetyLink Beta',
    version: 'v1.1.1251',
    buildNumber: 1251,
    apkUrl: 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/beta/safetylink.apk',
    githubAssetUrl: 'https://github.com/Charesmagna/SafetyLink-Core/releases/download/v1.1.1251/SafetyLink-v1.1.1251-Signed.apk',
    publishedAt: '2026-11-29T09:50:50Z',
    branch: 'beta',
  },
  sameBuildAsTesting: false,
  testingAhead: true,
  parityNotice: 'SafetyLink APK v1.1.1249 · Beta v1.1.1251',
  desktopExe: {
    version: 'v1.1.754',
    buildNumber: 754,
    url: 'https://github.com/Charesmagna/SafetyLink-Core/releases/download/v1.1.754/SafetyLink.Setup.1.1.754.exe',
    x64Url: 'https://api.safetylink.online/download/windows/x64',
    ia32Url: 'https://api.safetylink.online/download/windows/ia32',
    arm64Url: 'https://api.safetylink.online/download/windows/arm64',
  },
  recentReleases: [],
};

function extractBuild(tag?: string | null): number | null {
  const clean = String(tag || '').replace(/^v/i, '').trim();
  const parts = clean.split('.');
  if (parts.length >= 3) {
    const n = parseInt(parts[2].replace(/\D.*$/, ''), 10);
    if (Number.isFinite(n)) return n;
  }
  const m = clean.match(/(\d{3,6})/);
  return m ? parseInt(m[1], 10) : null;
}

function normTag(v?: string | null, fallback = 'v1.1.1249'): string {
  const s = String(v || '').trim();
  if (!s) return fallback;
  return s.startsWith('v') || s.startsWith('V') ? `v${s.slice(1)}` : `v${s}`;
}

let cachedChannels: ReleaseChannelsData | null = null;
let cachedAt = 0;
let inflightPromise: Promise<ReleaseChannelsData> | null = null;
const CACHE_TTL_MS = 30_000;
const subscribers = new Set<(data: ReleaseChannelsData) => void>();

function notifySubscribers(data: ReleaseChannelsData) {
  subscribers.forEach((cb) => {
    try { cb(data); } catch {}
  });
}

async function fetchReleaseChannels(forceRefresh = false): Promise<ReleaseChannelsData> {
  // 1. Try server-side proxy first (caches GitHub Releases + Worker versions)
  try {
    const url = forceRefresh ? '/api/releases/channels?refresh=1' : '/api/releases/channels';
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (data?.stable?.version) {
          return {
            ...DEFAULT_CHANNELS,
            ...data,
            lite: { ...DEFAULT_CHANNELS.lite, ...(data.lite || {}) },
            desktopExe: { ...DEFAULT_CHANNELS.desktopExe, ...(data.desktopExe || {}) },
            loading: false,
          };
        }
      }
    }
  } catch {
    // Fallback to direct public endpoints (e.g. static Pages / APK webview)
  }

  // 2. Fallback: fetch GitHub Releases + Worker /api/app/latest directly
  const next: ReleaseChannelsData = {
    ...DEFAULT_CHANNELS,
    lite: { ...DEFAULT_CHANNELS.lite },
    desktopExe: { ...DEFAULT_CHANNELS.desktopExe },
    loading: false,
    syncedAt: new Date().toISOString(),
  };

  const [ghRes, wvRes] = await Promise.allSettled([
    fetch('https://api.github.com/repos/Charesmagna/SafetyLink-Core/releases?per_page=20', {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(7000),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch('https://safetylink-api.tshilidzi-mukwevho54.workers.dev/api/app/latest', {
      signal: AbortSignal.timeout(5000),
    }).then((r) => (r.ok ? r.json() : null)),
  ]);

  let foundGhTesting = false;

  if (ghRes.status === 'fulfilled' && Array.isArray(ghRes.value)) {
    let foundStable = false;
    let foundLite = false;
    let foundExeX64 = false;
    let foundExeIa32 = false;
    let foundExeArm64 = false;
    const recent: ReleaseHistoryItem[] = [];

    for (const rel of ghRes.value as any[]) {
      if (!rel || rel.draft || !Array.isArray(rel.assets)) continue;
      const apkAssets = rel.assets.filter((a: any) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk'));
      const exeAssets = rel.assets.filter((a: any) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.exe'));

      for (const exe of exeAssets) {
        const lower = String(exe.name || '').toLowerCase();
        const tag = normTag(rel.tag_name, next.desktopExe.version);
        if (/(ia32|win32|x86|32bit|32-bit)/i.test(lower)) {
          if (!foundExeIa32) {
            foundExeIa32 = true;
            next.desktopExe.ia32Url = String(exe.browser_download_url);
          }
        } else if (/(arm64|aarch64)/i.test(lower)) {
          if (!foundExeArm64) {
            foundExeArm64 = true;
            next.desktopExe.arm64Url = String(exe.browser_download_url);
          }
        } else if (!foundExeX64) {
          foundExeX64 = true;
          next.desktopExe.version = tag;
          next.desktopExe.buildNumber = extractBuild(tag);
          next.desktopExe.url = String(exe.browser_download_url);
          next.desktopExe.x64Url = String(exe.browser_download_url);
        }
      }

      const apk = apkAssets[0];
      if (apk?.browser_download_url) {
        const rawTag = String(rel.tag_name || '');
        const isLite = /lite/i.test(rawTag) || /lite/i.test(String(apk.name || ''));
        const tag = normTag(rawTag.replace(/^lite-/i, ''), next.stable.version);
        const buildNumber = extractBuild(tag);
        const sizeMb = typeof apk.size === 'number' ? Math.round((apk.size / (1024 * 1024)) * 10) / 10 : null;
        const isPre = Boolean(rel.prerelease) || /beta|rc|alpha|test/i.test(tag);

        if (isLite) {
          if (!foundLite) {
            foundLite = true;
            next.lite = {
              ...next.lite,
              version: tag,
              buildNumber,
              apkUrl: String(apk.browser_download_url),
              githubAssetUrl: String(apk.browser_download_url),
              sizeMb: sizeMb ?? next.lite.sizeMb,
              publishedAt: String(rel.published_at || next.lite.publishedAt),
            };
          }
          continue;
        }

        recent.push({
          tag,
          buildNumber,
          channel: isPre ? 'beta' : 'official',
          publishedAt: String(rel.published_at || ''),
          sizeMb,
          apkUrl: String(apk.browser_download_url),
          prerelease: isPre,
        });
        if (!isPre && !foundStable) {
          foundStable = true;
          next.stable = {
            ...next.stable,
            version: tag,
            buildNumber,
            githubAssetUrl: String(apk.browser_download_url),
            sizeMb: sizeMb ?? next.stable.sizeMb,
            publishedAt: String(rel.published_at || next.stable.publishedAt),
          };
        }
        if (isPre && !foundGhTesting) {
          foundGhTesting = true;
          next.testing = {
            ...next.testing,
            version: tag,
            buildNumber,
            githubAssetUrl: String(apk.browser_download_url),
            publishedAt: String(rel.published_at || next.testing.publishedAt),
          };
        }
      }
    }
    next.recentReleases = recent.slice(0, 6);
  }

  let hasWorkerBeta = false;
  if (wvRes.status === 'fulfilled' && wvRes.value && typeof wvRes.value === 'object') {
    const wv = wvRes.value as any;
    const workerOfficial = wv?.version || wv?.v1?.version;
    if (workerOfficial) {
      const tag = normTag(workerOfficial, next.stable.version);
      const b = extractBuild(tag) || 0;
      if (b >= (next.stable.buildNumber || 0)) {
        next.stable = { ...next.stable, version: tag, buildNumber: b, publishedAt: String(wv?.date || next.stable.publishedAt) };
      }
    }
    if (wv?.liteVersion) {
      const lTag = normTag(wv.liteVersion, next.lite.version);
      next.lite = { ...next.lite, version: lTag, buildNumber: extractBuild(lTag) };
    }
    const workerBeta = wv?.betaVersion || wv?.beta?.version;
    if (workerBeta) {
      hasWorkerBeta = true;
      const tag = normTag(workerBeta, next.testing.version);
      const b = extractBuild(tag) || 0;
      if (!foundGhTesting || b >= (next.testing.buildNumber || 0)) {
        next.testing = { ...next.testing, version: tag, buildNumber: b };
      }
    }
  }

  if (!hasWorkerBeta && !foundGhTesting) {
    next.testing = {
      ...next.testing,
      version: next.stable.version,
      buildNumber: next.stable.buildNumber,
      githubAssetUrl: next.stable.githubAssetUrl,
      publishedAt: next.stable.publishedAt,
    };
  }

  const same =
    (next.stable.buildNumber !== null &&
      next.testing.buildNumber !== null &&
      next.stable.buildNumber === next.testing.buildNumber) ||
    next.stable.version.toLowerCase() === next.testing.version.toLowerCase();

  const ahead =
    !same &&
    next.stable.buildNumber !== null &&
    next.testing.buildNumber !== null &&
    next.testing.buildNumber > next.stable.buildNumber;

  next.sameBuildAsTesting = same;
  next.testingAhead = ahead;
  next.parityNotice = same
    ? `SafetyLink APK ${next.stable.version}`
    : ahead
      ? `SafetyLink APK ${next.stable.version} · Beta ${next.testing.version}`
      : `SafetyLink APK ${next.stable.version}`;

  return next;
}

export async function refreshReleaseChannels(): Promise<ReleaseChannelsData> {
  cachedChannels = null;
  cachedAt = 0;
  inflightPromise = fetchReleaseChannels(true)
    .then((resolved) => {
      cachedChannels = resolved;
      cachedAt = Date.now();
      notifySubscribers(resolved);
      return resolved;
    })
    .finally(() => {
      inflightPromise = null;
    });
  return inflightPromise;
}

export function useReleaseChannels(): ReleaseChannelsData {
  const [data, setData] = useState<ReleaseChannelsData>(() => cachedChannels || DEFAULT_CHANNELS);

  useEffect(() => {
    let active = true;
    const listener = (resolved: ReleaseChannelsData) => {
      if (active) setData(resolved);
    };
    subscribers.add(listener);

    const isFresh = cachedChannels && Date.now() - cachedAt < CACHE_TTL_MS;
    if (isFresh && cachedChannels) {
      setData(cachedChannels);
    } else {
      if (!inflightPromise) {
        inflightPromise = fetchReleaseChannels(false)
          .then((resolved) => {
            cachedChannels = resolved;
            cachedAt = Date.now();
            notifySubscribers(resolved);
            return resolved;
          })
          .finally(() => {
            inflightPromise = null;
          });
      }
      inflightPromise.then((resolved) => {
        if (active) setData(resolved);
      });
    }
    return () => {
      active = false;
      subscribers.delete(listener);
    };
  }, []);

  return data;
}
