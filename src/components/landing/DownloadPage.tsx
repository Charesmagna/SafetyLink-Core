import React, { useState, useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  Check,
  Cpu,
  Download,
  Feather,
  Globe,
  Layers,
  Monitor,
  Package,
  Search,
  Share,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { ASSETS, ACTION_VIDEOS, vid, vidPoster } from '../../utils/cloudinary';
import { useReleaseChannels } from '../../hooks/useReleaseChannels';

interface Props {
  onLogin?: () => void;
  onRegisterUser?: () => void;
  onRegisterOrg?: () => void;
  navigate?: (p: string) => void;
}

interface ReleaseItem {
  version: string;
  name: string;
  publishedAt: string;
  sizeMb: string;
  apkUrl: string;
  exeUrl?: string;
  isLatest?: boolean;
  isLite?: boolean;
}

type DetectedWinArch = 'ia32' | 'x64' | 'arm64' | null;
type DownloadTab = 'main' | 'other';

function detectWindowsArch(): DetectedWinArch {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  if (!/Windows/i.test(ua)) return null;
  if (/ARM64|Windows ARM|aarch64/i.test(ua)) return 'arm64';
  if (/WOW64|Win64|x64|amd64/i.test(ua)) return 'x64';
  return 'ia32';
}

export function DownloadPage({ onLogin }: Props) {
  const channels = useReleaseChannels();
  const [activeTab, setActiveTab] = useState<DownloadTab>(() => {
    try {
      const saved = sessionStorage.getItem('sl_download_tab');
      if (saved === 'other') {
        sessionStorage.removeItem('sl_download_tab');
        return 'other';
      }
    } catch {}
    return 'main';
  });
  const [releases, setReleases] = useState<ReleaseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [latestRelease, setLatestRelease] = useState<ReleaseItem | null>(null);
  const [searchFilter, setSearchFilter] = useState('');
  const [showIosGuide, setShowIosGuide] = useState(true);
  const detectedWinArch = useMemo(() => detectWindowsArch(), []);

  useEffect(() => {
    const onTabEvent = (evt: Event) => {
      const detail = (evt as CustomEvent).detail;
      if (detail === 'other' || detail === 'main') {
        setActiveTab(detail);
      }
    };
    window.addEventListener('sl-open-download-tab', onTabEvent);
    return () => window.removeEventListener('sl-open-download-tab', onTabEvent);
  }, []);

  useEffect(() => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'https://api.github.com/repos/Charesmagna/SafetyLink-Core/releases?per_page=35', true);
    xhr.setRequestHeader('Accept', 'application/vnd.github.v3+json');
    xhr.timeout = 10000;
    xhr.onload = () => {
      try {
        const rawList = JSON.parse(xhr.responseText);
        if (Array.isArray(rawList)) {
          const qualified: ReleaseItem[] = [];

          rawList.forEach((r, idx) => {
            if (!r.assets || !Array.isArray(r.assets)) return;
            const apkAsset = r.assets.find((a: { name?: string; size?: number }) => {
              if (!a.name || !a.name.endsWith('.apk')) return false;
              const isLiteAsset = /lite/i.test(a.name) || /lite/i.test(String(r.tag_name || ''));
              return isLiteAsset || (a.size || 0) > 80 * 1024 * 1024;
            });
            const exeAsset = r.assets.find((a: { name?: string }) => a.name && a.name.endsWith('.exe'));

            if (apkAsset) {
              const rawTag = String(r.tag_name || 'v1.1');
              const isLiteTag = /lite/i.test(rawTag) || /lite/i.test(String(apkAsset.name || ''));
              const isBetaTag =
                Boolean(r.prerelease) ||
                /beta|exp|v2/i.test(rawTag) ||
                /beta|experimental/i.test(String(r.name || ''));
              const cleanName = isLiteTag
                ? `SafetyLink Lite APK (${rawTag})`
                : isBetaTag
                  ? `SafetyLink Beta (${rawTag})`
                  : `SafetyLink APK (${rawTag})`;
              qualified.push({
                version: rawTag,
                name: cleanName,
                publishedAt: r.published_at
                  ? new Date(r.published_at).toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' })
                  : 'Verified Build',
                sizeMb: (apkAsset.size / (1024 * 1024)).toFixed(1),
                apkUrl: apkAsset.browser_download_url,
                exeUrl: exeAsset?.browser_download_url,
                isLatest: idx === 0,
                isLite: isLiteTag,
              });
            }
          });

          if (qualified.length > 0) {
            setReleases(qualified);
            setLatestRelease(qualified[0]);
          } else {
            const fallback: ReleaseItem = {
              version: 'v1.1.1249',
              name: 'SafetyLink APK',
              publishedAt: 'Verified Release',
              sizeMb: '107.8',
              apkUrl: 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev/download/safetylink.apk',
              isLatest: true,
            };
            setReleases([fallback]);
            setLatestRelease(fallback);
          }
        }
      } catch (e) {
        console.warn('Error reading release list:', e);
      }
      setLoading(false);
    };
    xhr.onerror = () => setLoading(false);
    xhr.ontimeout = () => setLoading(false);
    xhr.send();
  }, []);

  const filteredReleases = releases.filter(
    (r) =>
      r.version.toLowerCase().includes(searchFilter.toLowerCase()) ||
      r.name.toLowerCase().includes(searchFilter.toLowerCase())
  );

  const v1ApkUrl = channels.stable.apkUrl;
  const liteApkUrl = channels.lite.apkUrl;
  const betaApkUrl = channels.testing.apkUrl;
  const winX64Url = channels.desktopExe.x64Url || latestRelease?.exeUrl || channels.desktopExe.url;
  const winIa32Url = channels.desktopExe.ia32Url;
  const winArm64Url = channels.desktopExe.arm64Url;
  const recommendedExeUrl =
    detectedWinArch === 'ia32'
      ? winIa32Url
      : detectedWinArch === 'arm64'
        ? winArm64Url
        : winX64Url;
  const recommendedExeLabel =
    detectedWinArch === 'ia32'
      ? '32-bit'
      : detectedWinArch === 'arm64'
        ? 'ARM64'
        : '64-bit';

  const stableTag = channels.stable.version;
  const liteTag = channels.lite.version;
  const testingTag = channels.testing.version;
  const exeTag = channels.desktopExe.version;

  const windowsBuilds: Array<{
    id: 'ia32' | 'x64' | 'arm64';
    title: string;
    archBadge: string;
    subtitle: string;
    description: string;
    url: string;
    filename: string;
  }> = [
    {
      id: 'ia32',
      title: 'Windows 32-bit',
      archBadge: '32-BIT · x86',
      subtitle: 'Windows 7 / 10 (32-bit PCs)',
      description: 'Dedicated 32-bit (ia32) installer built specifically for 32-bit Windows computers.',
      url: winIa32Url,
      filename: `SafetyLink-Setup-${exeTag}-win-ia32.exe`,
    },
    {
      id: 'x64',
      title: 'Windows 64-bit',
      archBadge: '64-BIT · x64',
      subtitle: 'Windows 10 / 11 (64-bit PCs)',
      description: 'Standard desktop console for modern 64-bit Intel and AMD Windows computers.',
      url: winX64Url,
      filename: `SafetyLink-Setup-${exeTag}-win-x64.exe`,
    },
    {
      id: 'arm64',
      title: 'Windows ARM',
      archBadge: 'ARM64',
      subtitle: 'Snapdragon / Surface ARM PCs',
      description: 'Native ARM64 installer for Windows on ARM laptops, Copilot+ PCs, and Surface devices.',
      url: winArm64Url,
      filename: `SafetyLink-Setup-${exeTag}-win-arm64.exe`,
    },
  ];

  return (
    <div className="min-h-screen bg-white dark:bg-[#071124] text-slate-900 dark:text-slate-100 transition-colors">
      {/* ── HEADER WITH UNIVERSAL SAFETYLINK LOGO & LIVE VISUAL ACTION PREVIEW ── */}
      <section className="py-10 sm:py-14 px-4 sm:px-6 bg-gradient-to-b from-emerald-50/70 to-white dark:from-[#0d1b34]/85 dark:to-[#071124] border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7">
            <div className="flex items-center gap-3 mb-4">
              <img
                src={ASSETS.logo}
                alt="SafetyLink Logo"
                className="h-10 w-auto object-contain drop-shadow-[0_4px_12px_rgba(16,185,129,0.3)]"
              />
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Download App · {stableTag}
              </span>
            </div>
            <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight mb-4">
              Download SafetyLink for your device.
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              Grab <strong>APK</strong>, <strong>APK Lite</strong>, <strong>EXE</strong>, or <strong>PWA</strong> below — or switch to <strong>Other Versions</strong> for 32-bit / 64-bit / ARM PC builds, Tablets, iOS, and archived releases.
            </p>

            {/* Primary Download App / Other Versions Tab Switcher */}
            <div className="mt-6 inline-flex p-1.5 rounded-2xl bg-slate-200/80 dark:bg-slate-900/90 border border-slate-300/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setActiveTab('main')}
                className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition-all cursor-pointer ${
                  activeTab === 'main'
                    ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/25'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Download size={15} />
                <span>Download App</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('other')}
                className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition-all cursor-pointer ${
                  activeTab === 'other'
                    ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/25'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Layers size={15} />
                <span>Other Versions</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="relative rounded-2xl overflow-hidden border border-emerald-500/30 bg-slate-950 shadow-2xl">
              <video
                src={vid(ACTION_VIDEOS.liveActionShowcase)}
                poster={vidPoster(ACTION_VIDEOS.liveActionShowcase)}
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                className="w-full h-52 sm:h-56 object-cover block"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent" />
              <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950/80 backdrop-blur-md border border-emerald-400/35">
                <img src={ASSETS.logo} alt="SafetyLink" className="h-4 w-auto object-contain" />
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  SAFETYLINK LIVE
                </span>
              </div>
              <div className="pointer-events-none absolute bottom-3 left-3 right-3 text-xs font-semibold text-white">
                Pocket BLE · Zero-Airtime USSD · Instant Dispatch
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── TAB 1: DOWNLOAD APP (4 CLEAN PRIMARY OPTIONS: APK, APK LITE, EXE, PWA) ── */}
      {activeTab === 'main' && (
        <section className="py-14 px-4 sm:px-6 bg-slate-50/70 dark:bg-[#050d1c] border-b border-slate-200 dark:border-slate-800">
          <div className="max-w-6xl mx-auto space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
                  Primary Downloads
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
                  APK · APK Lite · EXE · PWA
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('other')}
                className="self-start sm:self-auto px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0d1b34] text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:border-emerald-500 flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Layers size={14} />
                <span>Need 32-bit PC, ARM, Tablet or iOS? Open Other Versions →</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
              {/* 1. APK (Main) */}
              <div className="p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border-2 border-emerald-600 dark:border-emerald-500 shadow-lg shadow-emerald-950/10 flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                      <Smartphone size={22} />
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-mono text-[10px] font-bold uppercase">
                      MAIN
                    </span>
                  </div>
                  <div>
                    <h3 className="font-display text-xl font-extrabold text-slate-900 dark:text-white">APK</h3>
                    <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                      Android Full · {stableTag}
                    </p>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Complete flagship Android app with native SOS engine, BLE iTAG, offline USSD, live maps, CCTV, vault &amp; responder tools.
                  </p>
                  <ul className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    {['Full Responder & Admin Suite', 'Native SMS, USSD & FCM Ring', 'BLE Keyfob & Live Maps'].map((f) => (
                      <li key={f} className="flex items-center gap-1.5">
                        <Check size={12} className="text-emerald-500 shrink-0" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <a
                  href={v1ApkUrl}
                  download={`SafetyLink-${stableTag}.apk`}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-extrabold flex items-center justify-center gap-2 no-underline shadow-md shadow-emerald-600/20 transition-all"
                >
                  <Download size={15} />
                  <span>Download APK</span>
                </a>
              </div>

              {/* 2. APK Lite */}
              <div className="p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border border-teal-500/45 shadow-sm flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center">
                      <Feather size={22} />
                    </div>
                    <span className="px-2 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 font-mono text-[10px] font-bold uppercase">
                      LIGHTWEIGHT
                    </span>
                  </div>
                  <div>
                    <h3 className="font-display text-xl font-extrabold text-slate-900 dark:text-white">APK Lite</h3>
                    <p className="text-xs font-mono text-teal-600 dark:text-teal-400 mt-0.5">
                      SafetyLink Lite · {liteTag}
                    </p>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Ultra-light personal safety APK built for speed and low storage — Hold-to-SOS, Safety Walk, Contacts, Duress PIN &amp; BLE iTAG.
                  </p>
                  <ul className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    {['Much smaller APK footprint', 'Clean Hold-to-SOS & Safety Walk', 'Native PanicService & Offline USSD'].map((f) => (
                      <li key={f} className="flex items-center gap-1.5">
                        <Check size={12} className="text-teal-500 shrink-0" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-2">
                  <a
                    href={liteApkUrl}
                    download={`SafetyLink-Lite-${liteTag}.apk`}
                    className="w-full py-3 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 no-underline transition-colors"
                  >
                    <Download size={15} />
                    <span>Download APK Lite</span>
                  </a>
                </div>
              </div>

              {/* 3. EXE (Windows Desktop) */}
              <div className="p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                      <Monitor size={22} />
                    </div>
                    <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 font-mono text-[10px] font-bold uppercase">
                      WINDOWS {recommendedExeLabel}
                    </span>
                  </div>
                  <div>
                    <h3 className="font-display text-xl font-extrabold text-slate-900 dark:text-white">EXE</h3>
                    <p className="text-xs font-mono text-sky-600 dark:text-sky-400 mt-0.5">
                      Desktop Console · {exeTag}
                    </p>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Windows Control Room &amp; Security Desk desktop app with multi-screen alert monitor, live maps, and CCTV views.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('other')}
                    className="text-[11px] font-mono text-sky-600 dark:text-sky-400 hover:underline cursor-pointer text-left"
                  >
                    32-bit, 64-bit &amp; ARM PCs in Other Versions →
                  </button>
                </div>
                <a
                  href={recommendedExeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full py-3 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 no-underline transition-colors"
                >
                  <Monitor size={15} />
                  <span>Download EXE ({recommendedExeLabel})</span>
                </a>
              </div>

              {/* 4. PWA (Web App) */}
              <div className="p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                      <Globe size={22} />
                    </div>
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] font-bold uppercase">
                      INSTANT WEB
                    </span>
                  </div>
                  <div>
                    <h3 className="font-display text-xl font-extrabold text-slate-900 dark:text-white">PWA</h3>
                    <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">
                      iOS Safari · Chrome · Edge
                    </p>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Run SafetyLink directly in any browser with offline caching, home-screen install, and zero app-store downloads.
                  </p>
                  <ul className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    {['Works on iPhone, iPad & Desktop', 'Instant updates — no sideloading', 'Full & Lite modes supported'].map((f) => (
                      <li key={f} className="flex items-center gap-1.5">
                        <Check size={12} className="text-indigo-500 shrink-0" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => onLogin?.()}
                  className="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Globe size={15} />
                  <span>Open PWA</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ── TAB 2: OTHER VERSIONS (WINDOWS 32-BIT/64-BIT/ARM, TABLETS, iOS, LITE/MAIN, BETA & ARCHIVE) ── */}
      {activeTab === 'other' && (
        <>
          <section className="py-14 px-4 sm:px-6 bg-slate-50/70 dark:bg-[#050d1c] border-b border-slate-200 dark:border-slate-800">
            <div className="max-w-6xl mx-auto space-y-12">
              {/* 1. Windows Multi-Architecture Section (32-bit, 64-bit, ARM) */}
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400 mb-1">
                      Windows PC Multi-Architecture · {exeTag}
                    </p>
                    <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2.5">
                      <Monitor size={24} className="text-sky-600 dark:text-sky-400 shrink-0" />
                      <span>Windows (32-bit, 64-bit &amp; ARM)</span>
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
                      Download the exact Windows installer for your computer&apos;s processor architecture.
                    </p>
                  </div>
                  {detectedWinArch && (
                    <span className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-700 dark:text-sky-300 font-mono text-[11px] font-bold">
                      Detected PC:{' '}
                      {detectedWinArch === 'ia32'
                        ? 'Windows 32-bit (ia32)'
                        : detectedWinArch === 'arm64'
                          ? 'Windows ARM (ARM64)'
                          : 'Windows 64-bit (x64)'}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {windowsBuilds.map((win) => {
                    const isRecommended = detectedWinArch ? detectedWinArch === win.id : win.id === 'x64';
                    return (
                      <div
                        key={win.id}
                        className={`p-6 rounded-2xl bg-white dark:bg-[#0d1b34] flex flex-col justify-between gap-5 transition-all ${
                          isRecommended
                            ? 'border-2 border-sky-500 shadow-lg shadow-sky-950/10'
                            : 'border border-slate-200 dark:border-slate-800 shadow-sm'
                        }`}
                      >
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                              {win.id === 'arm64' ? <Cpu size={21} /> : <Monitor size={21} />}
                            </div>
                            <div className="flex items-center gap-1.5">
                              {isRecommended && (
                                <span className="px-2 py-0.5 rounded bg-sky-600 text-white font-mono text-[9px] font-bold uppercase">
                                  {detectedWinArch ? 'For This PC' : 'Popular'}
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 font-mono text-[10px] font-bold uppercase">
                                {win.archBadge}
                              </span>
                            </div>
                          </div>
                          <div>
                            <h3 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                              {win.title}
                            </h3>
                            <p className="text-xs font-mono text-sky-600 dark:text-sky-400 mt-0.5">
                              {win.subtitle}
                            </p>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {win.description}
                          </p>
                        </div>
                        <a
                          href={win.url}
                          download={win.filename}
                          target="_blank"
                          rel="noreferrer"
                          className={`w-full py-3 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 no-underline transition-colors ${
                            isRecommended
                              ? 'bg-sky-600 hover:bg-sky-700 text-white'
                              : 'bg-slate-900 dark:bg-slate-800 hover:bg-sky-600 text-white'
                          }`}
                        >
                          <Download size={14} />
                          <span>Download {win.title} EXE</span>
                        </a>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 2. Android Multi-Editions, Tablets & iOS */}
              <div className="space-y-5 pt-4 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
                    Mobile, Tablet &amp; Apple Formats
                  </p>
                  <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
                    Android Editions, Tablets &amp; iOS
                  </h2>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* APK Lite */}
                  <div className="p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border border-emerald-500/35 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 font-display text-lg font-extrabold text-slate-900 dark:text-white">
                          <Feather size={19} className="text-emerald-600 dark:text-emerald-400" />
                          APK Lite (SafetyLink Lite)
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-bold">
                          {liteTag}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Minimalist, lightweight APK (~15 MB) with Hold-to-SOS, Safety Walk, Contacts, Safe/Duress PIN, BLE iTAG &amp; Offline USSD.
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <a
                        href={liteApkUrl}
                        download={`SafetyLink-Lite-${liteTag}.apk`}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 no-underline"
                      >
                        <Download size={14} />
                        <span>Download APK Lite</span>
                      </a>
                      <a
                        href="/lite"
                        className="py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500 text-xs font-bold no-underline"
                      >
                        Web Lite
                      </a>
                    </div>
                  </div>

                  {/* APK Main */}
                  <div className="p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 font-display text-lg font-extrabold text-slate-900 dark:text-white">
                          <Smartphone size={19} className="text-teal-600 dark:text-teal-400" />
                          APK (Main Full Edition)
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[10px] font-bold">
                          {stableTag}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Full-featured Android APK with Responder Console, Organization War Room, CCTV, Evidence Vault, and Live Maps.
                      </p>
                    </div>
                    <a
                      href={v1ApkUrl}
                      download={`SafetyLink-${stableTag}.apk`}
                      className="w-full py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 text-xs font-bold flex items-center justify-center gap-2 no-underline"
                    >
                      <Download size={14} />
                      <span>Download APK (Main)</span>
                    </a>
                  </div>

                  {/* Android Tablets & Foldables */}
                  <div className="p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 font-display text-lg font-extrabold text-slate-900 dark:text-white">
                          <Tablet size={19} className="text-cyan-600 dark:text-cyan-400" />
                          Tablets &amp; Foldables
                        </span>
                        <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 font-mono text-[10px] font-bold">
                          7&Prime;–14&Prime; LANDSCAPE
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Universal multi-screen Android APK for Samsung Tab, Lenovo, Huawei &amp; patrol vehicle tablets (Full dashboard or low-RAM Lite).
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <a
                        href={v1ApkUrl}
                        download={`SafetyLink-Tablet-${stableTag}.apk`}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 no-underline"
                      >
                        <Download size={13} />
                        <span>Tablet Full APK</span>
                      </a>
                      <a
                        href={liteApkUrl}
                        download={`SafetyLink-Tablet-Lite-${liteTag}.apk`}
                        className="py-2.5 px-3.5 rounded-xl border border-cyan-500/40 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/10 text-xs font-bold no-underline"
                      >
                        Tablet Lite
                      </a>
                    </div>
                  </div>

                  {/* iOS (iPhone & iPad) */}
                  <div className="p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 font-display text-lg font-extrabold text-slate-900 dark:text-white">
                          <Smartphone size={19} className="text-slate-800 dark:text-slate-200" />
                          iOS (iPhone &amp; iPad)
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[10px] font-bold">
                          SAFARI PWA
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Install SafetyLink directly to your iPhone or iPad Home Screen via Safari (Apple iOS blocks Android APKs).
                      </p>
                      {showIosGuide && (
                        <ol className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-700 dark:text-slate-300 space-y-1 list-decimal list-inside">
                          <li>Open <strong>safetylink.online</strong> in Apple Safari.</li>
                          <li>Tap <Share size={11} className="inline mx-0.5" /> <strong>Share</strong> → <strong>Add to Home Screen</strong>.</li>
                          <li>Launch full-screen on iPhone or iPad.</li>
                        </ol>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => onLogin?.()}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Globe size={13} />
                        <span>Open iOS App</span>
                      </button>
                      <a
                        href="/lite"
                        className="py-2.5 px-3 rounded-xl border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 text-xs font-bold no-underline"
                      >
                        iOS Lite
                      </a>
                      <button
                        type="button"
                        onClick={() => setShowIosGuide((v) => !v)}
                        className="py-2.5 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        {showIosGuide ? 'Hide' : 'Steps'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Beta Testing Strip */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <AlertTriangle size={14} className="text-amber-500 shrink-0" />
                    <span>
                      <strong>SafetyLink Beta ({testingTag})</strong> — Pre-release testing build for early verification.
                    </span>
                  </div>
                  <a
                    href={betaApkUrl}
                    download={`SafetyLink-Beta-${testingTag}.apk`}
                    className="shrink-0 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500 text-xs font-mono font-bold no-underline text-center"
                  >
                    Download Beta APK
                  </a>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Verified Production Release Archive */}
          <section className="py-14 px-4 sm:px-6 bg-white dark:bg-[#071124] border-b border-slate-200 dark:border-slate-800">
            <div className="max-w-6xl mx-auto">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
                    Verified Production Archive
                  </p>
                  <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
                    Previous &amp; Archived Releases
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                    Download any verified SafetyLink Main or Lite release directly from GitHub Releases.
                  </p>
                </div>

                <div className="relative w-full sm:w-72">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search releases (e.g. v1.1 or Lite)..."
                    value={searchFilter}
                    onChange={(e) => setSearchFilter(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {loading ? (
                <div className="py-16 text-center text-slate-500 dark:text-slate-400">
                  <div className="w-8 h-8 border-2 border-emerald-500/20 border-t-emerald-600 rounded-full animate-spin mx-auto mb-3" />
                  <p className="font-mono text-xs">Loading verified release manifest...</p>
                </div>
              ) : filteredReleases.length === 0 ? (
                <div className="p-10 text-center rounded-2xl bg-slate-50 dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800">
                  <p className="text-sm text-slate-500 dark:text-slate-400">No production releases matching &ldquo;{searchFilter}&rdquo;.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredReleases.map((rel, idx) => (
                    <div
                      key={rel.version + idx}
                      className={`p-4 sm:p-5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                        rel.isLatest
                          ? 'bg-emerald-50/50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30'
                          : 'bg-slate-50/60 dark:bg-[#0d1b34] border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#071124] border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-emerald-700 dark:text-emerald-400">
                          {rel.isLite ? <Feather size={18} /> : <Package size={18} />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-white truncate">
                              {rel.name}
                            </span>
                            {rel.isLatest && (
                              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-emerald-600 text-white">
                                Latest
                              </span>
                            )}
                            {rel.isLite && (
                              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-teal-600/20 text-teal-700 dark:text-teal-300">
                                Lite
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 tabular-nums">
                            Released: {rel.publishedAt} · Size: {rel.sizeMb} MB · Signed APK
                          </div>
                        </div>
                      </div>

                      <a
                        href={rel.apkUrl}
                        download
                        className={`px-4 py-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-2 no-underline shrink-0 transition-colors ${
                          rel.isLatest
                            ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90'
                        }`}
                      >
                        <Download size={14} />
                        <span>Download APK</span>
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {/* ── INSTALLATION GUIDE ── */}
      <section className="py-14 px-4 sm:px-6 bg-slate-50/70 dark:bg-[#050d1c]">
        <div className="max-w-6xl mx-auto">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
            Installation Guide
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-6">
            How to install SafetyLink
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              { step: '01', title: 'Choose Your Edition', desc: 'Pick APK, APK Lite, EXE, or PWA — or open Other Versions for 32-bit PC, ARM, Tablet, or iOS.' },
              { step: '02', title: 'Allow Installation', desc: 'On Android enable "Allow from this source"; on Windows click "More info → Run anyway" if SmartScreen prompts.' },
              { step: '03', title: 'Sign In or Register', desc: 'Sign in with your SafetyLink account or link your organization code.' },
              { step: '04', title: 'Grant Safety Permissions', desc: 'Allow Location, Bluetooth, SMS, and Notifications for reliable emergency alerts.' },
            ].map((s) => (
              <div
                key={s.step}
                className="p-5 rounded-2xl bg-white dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800"
              >
                <div className="font-mono text-sm font-extrabold text-emerald-700 dark:text-emerald-400 mb-2">
                  {s.step}
                </div>
                <h4 className="font-display text-base font-bold text-slate-900 dark:text-white mb-1">{s.title}</h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>

          <div className="mt-8 p-6 rounded-2xl bg-white dark:bg-[#0d1b34] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Need assistance deploying to a security company or estate fleet?
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Our team supports MDM rollout, custom APK branding, and BLE iTag hardware pairing.
              </p>
            </div>
            <a
              href="https://wa.me/message/YIEA73M7H3P5M1?text=Hi+I+need+help+installing+SafetyLink"
              target="_blank"
              rel="noreferrer"
              className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold no-underline text-center shrink-0 transition-colors"
            >
              Chat with Support →
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
