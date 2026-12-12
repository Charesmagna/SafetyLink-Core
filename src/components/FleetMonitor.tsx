import React, { useCallback, useEffect, useState } from 'react';
import {
  Smartphone,
  Monitor,
  Globe,
  Shield,
  Download,
  RefreshCw,
  Radio,
  CheckCircle,
  AlertTriangle,
  Wifi,
  Clock,
} from 'lucide-react';
import {
  getDeviceModelLabel,
  getOrCreateDeviceNodeKey,
  getRuntimePlatform,
  registerDeviceWithServer,
} from '../services/FleetService';
import { CURRENT_VERSION } from '../services/UpdateService';
import { useAppStore } from '../utils/store';

interface DeviceItem {
  id?: number;
  node_key: string;
  platform: string;
  app_version: string;
  device_model?: string | null;
  customer_email?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  org_code?: string | null;
  first_installed_at: string;
  last_seen_at: string;
  status: 'online' | 'active' | 'idle' | string;
  source?: 'fleet_heartbeat' | 'fcm_token' | 'account_telemetry' | 'local_server' | string;
}

interface FleetMonitorProps {
  authToken?: string;
  localToken?: string;
}

const PROD_ORIGINS = [
  'https://api.safetylink.online',
  'https://safetylink-api.tshilidzi-mukwevho54.workers.dev',
];

function isLocalDevHost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h.endsWith('.run.app');
}

function formatLastSeen(iso: string | undefined): string {
  if (!iso) return 'Unknown';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function inferPlatformFromRow(deviceModel?: string | null, source?: string): string {
  const m = String(deviceModel || '').toLowerCase();
  if (m.includes('windows') || m.includes('electron') || m.includes('desktop')) return 'windows_exe';
  if (m.includes('iphone') || m.includes('ipad') || m.includes('ios')) return 'ios_app';
  if (m.includes('android') || m.includes('samsung') || m.includes('huawei') || m.includes('mobile') || source === 'fcm_token') {
    return 'android_apk';
  }
  return 'web_pwa';
}

export const FleetMonitor: React.FC<FleetMonitorProps> = ({ authToken, localToken }) => {
  const storeToken = useAppStore((s) => s.token);
  const storeLocalToken = useAppStore((s) => s.localAdminToken);
  const effectiveProdToken = (authToken || storeToken || '').trim();
  const effectiveLocalToken = (localToken || storeLocalToken || effectiveProdToken || '').trim();

  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [dataSourceLabel, setDataSourceLabel] = useState<string>('Checking live cloud registry...');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [platformFilter, setPlatformFilter] = useState<'all' | 'android' | 'windows' | 'web'>('all');

  const myNodeKey = getOrCreateDeviceNodeKey();
  const myPlatform = getRuntimePlatform();
  const myDeviceModel = getDeviceModelLabel();

  const fetchFleet = useCallback(async () => {
    setLoading(true);
    setStatusNotice(null);

    const merged = new Map<string, DeviceItem>();
    let loadedFromProdFleet = false;
    let workerNeedsDeploy = false;
    let prodUnauthorized = false;

    // 1. Query live production Cloudflare Worker D1 (/api/fleet/devices)
    if (effectiveProdToken) {
      for (const origin of PROD_ORIGINS) {
        try {
          const res = await fetch(`${origin}/api/fleet/devices`, {
            headers: {
              Authorization: `Bearer ${effectiveProdToken}`,
              Accept: 'application/json',
            },
          });
          if (res.status === 404) {
            workerNeedsDeploy = true;
            break;
          }
          if (res.status === 401 || res.status === 403) {
            prodUnauthorized = true;
            continue;
          }
          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            if (Array.isArray(data.devices)) {
              for (const d of data.devices) {
                if (d?.node_key) merged.set(String(d.node_key), d);
              }
              loadedFromProdFleet = true;
              setDataSourceLabel('Live Production D1 Cloud Fleet (api.safetylink.online)');
              break;
            }
          }
        } catch {
          // Try fallback Worker origin
        }
      }

      // 2. Fallback while Worker /api/fleet/devices awaits deploy: recover devices from live /api/admin/users
      if (!loadedFromProdFleet && workerNeedsDeploy) {
        for (const origin of PROD_ORIGINS) {
          try {
            const res = await fetch(`${origin}/api/admin/users`, {
              headers: {
                Authorization: `Bearer ${effectiveProdToken}`,
                Accept: 'application/json',
              },
            });
            if (res.ok) {
              const data = await res.json().catch(() => ({}));
              const users = Array.isArray(data.users) ? data.users : [];
              for (const u of users) {
                const isProfile = u.source === 'pcm_profile';
                const lastMs = u.lastSeen
                  ? Number(u.lastSeen)
                  : u.lastSync
                  ? Date.parse(String(u.lastSync).replace(' ', 'T') + 'Z')
                  : Date.now();
                const lastIso = Number.isFinite(lastMs) ? new Date(lastMs).toISOString() : new Date().toISOString();
                const ageMs = Date.now() - Date.parse(lastIso);
                const status = ageMs <= 15 * 60 * 1000 ? 'online' : ageMs <= 7 * 24 * 60 * 60 * 1000 ? 'active' : 'idle';
                const nodeKey = isProfile
                  ? `FCM-APP-${String(u.id || '').replace(/[^0-9]/g, '').slice(-6) || 'NODE'}`
                  : `USER-NODE-${String(u.id || '').slice(0, 12).toUpperCase()}`;
                merged.set(nodeKey, {
                  node_key: nodeKey,
                  platform: inferPlatformFromRow(u.deviceModel, u.appRegistered ? 'fcm_token' : 'account_telemetry'),
                  app_version: u.appVersion || (u.appRegistered ? 'Installed APK' : 'Legacy'),
                  device_model: u.deviceModel || (u.appRegistered ? 'Android App (FCM Registered)' : 'SafetyLink Client'),
                  customer_email: u.email || null,
                  customer_name: u.name || u.username || null,
                  customer_phone: u.phone || null,
                  org_code: u.orgCode || null,
                  first_installed_at: u.createdAt ? new Date(Number(u.createdAt)).toISOString() : lastIso,
                  last_seen_at: lastIso,
                  status,
                  source: u.appRegistered ? 'fcm_token' : 'account_telemetry',
                });
              }
              setDataSourceLabel('Production D1 Accounts & App Tokens (Worker Fleet Update Pending)');
              setStatusNotice(
                'Showing previously installed devices recovered from production D1 accounts & FCM tokens. Publish the Worker API from GitHub Publisher to enable real-time /api/fleet/devices heartbeat tracking for all APK/EXE/Web installs.'
              );
              break;
            }
          } catch {
            // Try fallback origin
          }
        }
      }
    } else {
      setStatusNotice(
        'Unlock your Super Admin server session in the Updates & Publisher tab (or sign in via Super Admin) to load live production devices from api.safetylink.online.'
      );
    }

    // 3. Also query local Express /api/fleet/devices when running in dev / AI Studio preview
    if (isLocalDevHost()) {
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (effectiveLocalToken) headers.Authorization = `Bearer ${effectiveLocalToken}`;
        if (effectiveProdToken) headers['X-Prod-Authorization'] = `Bearer ${effectiveProdToken}`;
        const localRes = await fetch('/api/fleet/devices', { headers });
        const ct = (localRes.headers.get('content-type') || '').toLowerCase();
        if (localRes.ok && ct.includes('application/json')) {
          const localData = await localRes.json().catch(() => ({}));
          if (Array.isArray(localData.devices)) {
            for (const d of localData.devices) {
              if (d?.node_key && !merged.has(String(d.node_key))) {
                merged.set(String(d.node_key), d);
              }
            }
          }
          if (!loadedFromProdFleet && localData.prodSource === 'production_d1') {
            loadedFromProdFleet = true;
            setDataSourceLabel('Live Production D1 Cloud Fleet (via Local Proxy)');
            setStatusNotice(null);
          } else if (!loadedFromProdFleet && merged.size > 0 && !statusNotice) {
            setDataSourceLabel('Local Server + Production Snapshot');
          }
        }
      } catch {
        // Ignore local proxy errors
      }
    }

    if (prodUnauthorized && !loadedFromProdFleet) {
      setDataSourceLabel('Super Admin Cloud Auth Required');
      setStatusNotice(
        'Your Super Admin session token was not accepted by api.safetylink.online. Sign out and sign back in with your Super Admin password to refresh the live cloud session.'
      );
    }

    const sorted = Array.from(merged.values()).sort(
      (a, b) => Date.parse(b.last_seen_at || '0') - Date.parse(a.last_seen_at || '0')
    );
    setDevices(sorted);
    setLoading(false);
  }, [effectiveProdToken, effectiveLocalToken]);

  useEffect(() => {
    void fetchFleet();
    const iv = setInterval(() => {
      void fetchFleet();
    }, 30000);
    return () => clearInterval(iv);
  }, [fetchFleet]);

  const handleRegisterThisDevice = async () => {
    setPinging(true);
    try {
      await registerDeviceWithServer();
      await fetchFleet();
    } finally {
      setPinging(false);
    }
  };

  const filteredDevices = devices.filter((d) => {
    const p = String(d.platform || '').toLowerCase();
    if (platformFilter === 'android') return p.includes('android');
    if (platformFilter === 'windows') return p.includes('windows') || p.includes('exe');
    if (platformFilter === 'web') return p.includes('web') || p.includes('ios');
    return true;
  });

  const exportCSV = () => {
    const headers = [
      'Device Key,Platform,Device Model,App Version,Customer Name,Customer Email,Customer Phone,Org Code,Source,Installed At,Last Seen,Status',
    ];
    const rows = filteredDevices.map(
      (d) =>
        `"${d.node_key}","${d.platform}","${d.device_model || ''}","${d.app_version}","${d.customer_name || ''}","${d.customer_email || ''}","${d.customer_phone || ''}","${d.org_code || ''}","${d.source || 'fleet'}","${d.first_installed_at}","${d.last_seen_at}","${d.status}"`
    );
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers, ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `SafetyLink_Fleet_Devices_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getPlatformIcon = (platform: string) => {
    const p = String(platform || '').toLowerCase();
    if (p.includes('android')) return <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />;
    if (p.includes('windows') || p.includes('exe')) return <Monitor className="w-4 h-4 text-blue-400 shrink-0" />;
    return <Globe className="w-4 h-4 text-amber-400 shrink-0" />;
  };

  const getSourceBadge = (source?: string) => {
    if (source === 'fleet_heartbeat') {
      return (
        <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-950/80 text-emerald-300 border border-emerald-500/30">
          LIVE FLEET
        </span>
      );
    }
    if (source === 'fcm_token') {
      return (
        <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-cyan-950/80 text-cyan-300 border border-cyan-500/30">
          FCM APP
        </span>
      );
    }
    if (source === 'account_telemetry') {
      return (
        <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-950/80 text-amber-300 border border-amber-500/30">
          LEGACY INSTALL
        </span>
      );
    }
    return (
      <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-slate-800 text-slate-300 border border-slate-700">
        LOCAL
      </span>
    );
  };

  const onlineCount = devices.filter((d) => d.status === 'online').length;
  const androidCount = devices.filter((d) => String(d.platform || '').includes('android')).length;
  const windowsCount = devices.filter((d) => String(d.platform || '').includes('windows')).length;
  const webCount = devices.filter((d) => !String(d.platform || '').includes('android') && !String(d.platform || '').includes('windows')).length;

  return (
    <div id="fleet-monitor-panel" className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-white space-y-6 shadow-xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <Radio className="w-5 h-5 text-emerald-400 animate-pulse" />
            <h2 className="text-xl font-bold tracking-tight">Active Fleet &amp; Installed Device Registry</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Live cloud telemetry across Android APKs, SafetyLink Lite, Windows EXEs, Web PWAs, and recovered legacy app installs.
          </p>
          <p className="text-[10px] font-mono text-emerald-400/90 mt-1 flex items-center gap-1.5">
            <Wifi className="w-3 h-3" /> {dataSourceLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void handleRegisterThisDevice()}
            disabled={pinging}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 text-xs font-bold px-3 py-2 rounded-lg transition-colors border border-emerald-500/30 disabled:opacity-50"
            title="Send immediate registration heartbeat from this device"
          >
            <Radio className={`w-3.5 h-3.5 ${pinging ? 'animate-spin' : ''}`} />
            <span>{pinging ? 'Syncing...' : 'Ping This Device'}</span>
          </button>
          <button
            onClick={() => void fetchFleet()}
            disabled={loading}
            className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors border border-slate-700"
            title="Refresh Fleet"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={exportCSV}
            disabled={filteredDevices.length === 0}
            id="btn-export-customers-csv"
            className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold px-4 py-2 rounded-lg transition-all shadow-md hover:shadow-emerald-500/20"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV ({filteredDevices.length})</span>
          </button>
        </div>
      </div>

      {statusNotice && (
        <div className="bg-amber-950/50 border border-amber-500/40 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{statusNotice}</p>
        </div>
      )}

      {/* Stats row */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Total Devices Found</div>
          <div className="text-2xl font-black text-white mt-1">{devices.length}</div>
          <div className="text-[11px] text-emerald-400 mt-1 flex items-center gap-1">
            <CheckCircle className="w-3 h-3" /> {onlineCount} online in last 15m
          </div>
        </div>
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Platform Breakdown</div>
          <div className="text-sm font-bold text-slate-200 mt-2 space-y-0.5 font-mono">
            <div>Android: <span className="text-emerald-400">{androidCount}</span></div>
            <div>Windows: <span className="text-blue-400">{windowsCount}</span> · Web: <span className="text-amber-400">{webCount}</span></div>
          </div>
        </div>
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold">This Device Key</div>
          <div className="text-xs font-mono text-emerald-400 mt-1 truncate" title={myNodeKey}>{myNodeKey}</div>
          <div className="text-[11px] text-slate-400 mt-1 truncate" title={myDeviceModel}>
            {myDeviceModel} • v{CURRENT_VERSION}
          </div>
        </div>
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Cloud Persistence</div>
          <div className="text-sm font-bold text-emerald-400 mt-1 flex items-center gap-1.5">
            <Shield className="w-4 h-4" /> Cloudflare D1 Registry
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Survives APK &amp; Web updates</div>
        </div>
      </div>

      {/* Platform Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
        {([
          { id: 'all', label: `All (${devices.length})` },
          { id: 'android', label: `Android APK / Lite (${androidCount})` },
          { id: 'windows', label: `Windows EXE (${windowsCount})` },
          { id: 'web', label: `Web / iOS (${webCount})` },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setPlatformFilter(tab.id)}
            className={`px-3 py-1.5 rounded-lg border transition-colors ${
              platformFilter === tab.id
                ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300 font-bold'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Devices List Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/40">
        <table className="w-full text-left text-xs text-slate-300">
          <thead className="bg-slate-950/80 uppercase text-[10px] text-slate-400 font-semibold border-b border-slate-800">
            <tr>
              <th className="py-3 px-4">Device Node / Model</th>
              <th className="py-3 px-4">Platform</th>
              <th className="py-3 px-4">Version</th>
              <th className="py-3 px-4">Account / Contact</th>
              <th className="py-3 px-4">Source</th>
              <th className="py-3 px-4">Last Seen</th>
              <th className="py-3 px-4 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {filteredDevices.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 px-4 text-center text-slate-400">
                  {loading
                    ? 'Fetching registered SafetyLink devices from Cloudflare D1...'
                    : 'No devices matched this filter yet. Click "Ping This Device" above or open SafetyLink on an installed phone/PC.'}
                </td>
              </tr>
            ) : (
              filteredDevices.map((d, i) => (
                <tr key={d.node_key || i} className="hover:bg-slate-900/40 transition-colors">
                  <td className="py-3.5 px-4">
                    <div className="font-mono text-emerald-400 font-semibold">{d.node_key}</div>
                    {d.device_model && (
                      <div className="text-[11px] text-slate-400 truncate max-w-[220px]" title={d.device_model}>
                        {d.device_model}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-2">
                      {getPlatformIcon(d.platform)}
                      <span className="capitalize">{String(d.platform || 'web_pwa').replace(/_/g, ' ')}</span>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 font-mono text-slate-200">{d.app_version}</td>
                  <td className="py-3.5 px-4">
                    <div className="text-slate-200 font-medium">
                      {d.customer_name || d.customer_email || d.customer_phone || 'Unassigned Device'}
                    </div>
                    {(d.customer_email || d.customer_phone || d.org_code) && (
                      <div className="text-[10px] font-mono text-slate-400">
                        {[d.customer_phone, d.customer_email, d.org_code].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4">{getSourceBadge(d.source)}</td>
                  <td className="py-3.5 px-4 text-slate-400 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1" title={d.last_seen_at}>
                      <Clock className="w-3 h-3 text-slate-500" />
                      {formatLastSeen(d.last_seen_at)}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    {d.status === 'online' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" /> Online
                      </span>
                    ) : d.status === 'active' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" /> Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
                        Idle
                      </span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
