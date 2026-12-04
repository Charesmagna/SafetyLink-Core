import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertTriangle,
  Radio,
} from 'lucide-react';
import { useAppStore } from '../utils/store';

type LedgerFilter = 'ALL' | 'DISPATCH' | 'USSD' | 'BLE' | 'GPS' | 'SECURITY';

interface UnifiedLedgerEntry {
  id: string;
  timestamp: number;
  category: 'DISPATCH' | 'USSD' | 'BLE' | 'GPS' | 'SECURITY' | 'SYSTEM';
  severity: 'INFO' | 'WARN' | 'SEVERE';
  title: string;
  details?: string;
  statusTag?: string;
}

const CATEGORY_LABELS: Record<UnifiedLedgerEntry['category'], string> = {
  USSD: 'Please Call Me / USSD',
  DISPATCH: 'Alert Dispatch',
  BLE: 'iTAG Button',
  GPS: 'Location',
  SECURITY: 'Security',
  SYSTEM: 'System',
};

const FILTER_LABELS: Record<LedgerFilter, string> = {
  ALL: 'All Updates',
  DISPATCH: 'Alerts',
  USSD: 'Please Call Me',
  BLE: 'iTAG',
  GPS: 'Location',
  SECURITY: 'Security',
};

export const HomeStatusLedger: React.FC = () => {
  const auditLogs = useAppStore((s) => s.auditLogs);
  const dispatchLogs = useAppStore((s) => s.dispatchLogs);
  const dispatchSettings = useAppStore((s) => s.dispatchSettings);
  const activeSOSState = useAppStore((s) => s.activeSOSState);
  const contacts = useAppStore((s) => s.contacts);
  const bleDevices = useAppStore((s) => s.bleDevices);

  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<LedgerFilter>('ALL');

  const selectedChannels = useMemo(() => {
    if (dispatchSettings?.dispatchPreset === 'CUSTOM' && dispatchSettings.customChannels?.length) {
      return dispatchSettings.customChannels;
    }
    const channels: string[] = [];
    if (dispatchSettings?.preferFcmOnline !== false) channels.push('App Push');
    if (dispatchSettings?.dispatchPreset === 'VIP_TWILIO_CLOUD') {
      channels.push('SMS', 'Voice Call');
    } else {
      channels.push('SMS');
    }
    if (dispatchSettings?.ussdEnabled !== false) {
      const modeLabel =
        dispatchSettings?.offlineUssdMode === 'REVERSE_CHARGE_CALL'
          ? 'Reverse-Charge Call'
          : 'Please Call Me (USSD)';
      channels.push(modeLabel);
    }
    if (dispatchSettings?.aiCheckInEnabled !== false) channels.push('Kleva AI Voice');
    return channels.length > 0 ? channels : ['SMS', 'Please Call Me (USSD)'];
  }, [dispatchSettings]);

  const unifiedEntries = useMemo<UnifiedLedgerEntry[]>(() => {
    const items: UnifiedLedgerEntry[] = [];

    for (const d of dispatchLogs || []) {
      const chUpper = String(d.channel || 'DISPATCH').toUpperCase();
      const isUssd =
        chUpper.includes('USSD') ||
        chUpper.includes('PCM') ||
        String(d.details || '').toLowerCase().includes('please call me') ||
        String(d.details || '').toLowerCase().includes('ussd');

      items.push({
        id: `d-${d.id}`,
        timestamp: d.timestamp,
        category: isUssd ? 'USSD' : 'DISPATCH',
        severity: d.status === 'FAILED' ? 'SEVERE' : d.status === 'INITIATED' ? 'WARN' : 'INFO',
        title: `${isUssd ? 'Please Call Me' : d.channel} → ${d.target}`,
        details: d.details,
        statusTag:
          d.status === 'SENT'
            ? 'Sent'
            : d.status === 'DELIVERED'
              ? 'Delivered'
              : d.status === 'INITIATED'
                ? 'Sending'
                : d.status === 'FAILED'
                  ? 'Failed'
                  : d.status,
      });
    }

    for (const a of auditLogs || []) {
      const text = `${a.message || ''} ${a.details || ''}`.toLowerCase();
      const isUssd =
        text.includes('ussd') ||
        text.includes('please call me') ||
        text.includes('pcm');
      const cat = isUssd
        ? 'USSD'
        : a.category === 'DISPATCH' ||
            a.category === 'BLE' ||
            a.category === 'GPS' ||
            a.category === 'SECURITY'
          ? a.category
          : 'SYSTEM';

      items.push({
        id: `a-${a.id}`,
        timestamp: a.timestamp,
        category: cat,
        severity: a.severity,
        title: a.message,
        details: a.details,
      });
    }

    items.sort((a, b) => b.timestamp - a.timestamp);
    return items;
  }, [auditLogs, dispatchLogs]);

  const filteredEntries = useMemo(() => {
    if (filter === 'ALL') return unifiedEntries;
    return unifiedEntries.filter((e) => e.category === filter);
  }, [unifiedEntries, filter]);

  const visibleEntries = expanded ? filteredEntries.slice(0, 25) : filteredEntries.slice(0, 2);
  const connectedTags = (bleDevices || []).filter((d: any) => d.connectionState === 'CONNECTED').length;
  const contactCount = contacts?.length || 0;
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

  const triggerStatusText =
    activeSOSState === 'DISPATCHED'
      ? 'Emergency alert sent — tracking live updates'
      : activeSOSState === 'ESCALATING' || activeSOSState === 'ACQUIRING_GPS'
        ? 'Sending alert across your selected channels...'
        : isOnline
          ? `Ready for next trigger · ${contactCount} ${contactCount === 1 ? 'contact' : 'contacts'}${connectedTags > 0 ? ` · ${connectedTags} iTAG linked` : ''}`
          : 'Offline mode · Please Call Me & USSD ready';

  return (
    <div
      data-testid="home-live-status-ledger"
      className="w-full bg-white/80 dark:bg-slate-950/60 backdrop-blur-md border border-slate-200/80 dark:border-white/[0.08] rounded-2xl px-3.5 py-3 text-left transition-all"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" strokeWidth={1.9} />
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            Live Activity &amp; Alert Status
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            ({unifiedEntries.length})
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-lg text-[11px] font-medium text-cyan-700 dark:text-cyan-300 hover:bg-slate-900/5 dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
        >
          <span>{expanded ? 'Show Less' : 'View All'}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Plain-Language Readiness & Active Channels */}
      <div className="mt-1.5 space-y-1 border-b border-slate-200/70 dark:border-white/[0.06] pb-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700 dark:text-slate-200">
          {activeSOSState !== 'IDLE' ? (
            <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          )}
          <span className="truncate">{triggerStatusText}</span>
        </div>
        <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500 dark:text-slate-400">
          <Radio className="w-3 h-3 text-cyan-600 dark:text-cyan-400 shrink-0" />
          <span className="truncate">Active channels: {selectedChannels.join(' · ')}</span>
        </div>
      </div>

      {/* Friendly Filter Tabs (shown when expanded) */}
      {expanded && (
        <div className="flex items-center gap-1.5 overflow-x-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(['ALL', 'DISPATCH', 'USSD', 'BLE', 'GPS', 'SECURITY'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`px-2.5 py-1 min-h-[30px] rounded-lg text-[11px] font-medium border transition-colors shrink-0 cursor-pointer ${
                filter === cat
                  ? 'bg-cyan-600 border-cyan-500 text-white'
                  : 'bg-slate-100/80 dark:bg-white/[0.04] border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {FILTER_LABELS[cat]}
            </button>
          ))}
        </div>
      )}

      {/* Live Updates Feed */}
      <div
        className={`mt-2 space-y-2 ${
          expanded ? 'max-h-56 overflow-y-auto pr-1' : ''
        }`}
      >
        {visibleEntries.length === 0 ? (
          <p className="text-[11.5px] text-slate-500 dark:text-slate-400 py-1">
            All quiet here — your next alert, USSD, or Please Call Me update will appear live.
          </p>
        ) : (
          visibleEntries.map((entry) => {
            const timeStr = new Date(entry.timestamp).toLocaleTimeString([], {
              hour12: false,
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
            const accentClass =
              entry.severity === 'SEVERE'
                ? 'text-red-600 dark:text-red-400'
                : entry.severity === 'WARN'
                  ? 'text-amber-600 dark:text-amber-400'
                  : entry.category === 'USSD' || entry.category === 'DISPATCH'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-cyan-700 dark:text-cyan-400';

            return (
              <div
                key={entry.id}
                className="flex flex-col gap-0.5 py-1 border-b border-slate-200/50 dark:border-white/[0.05] last:border-0 last:pb-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`text-[10.5px] font-semibold shrink-0 ${accentClass}`}>
                      {CATEGORY_LABELS[entry.category]}
                    </span>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500">·</span>
                    <span className="text-[11.5px] font-medium text-slate-800 dark:text-slate-100 truncate">
                      {entry.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {entry.statusTag && (
                      <span
                        className={`text-[10px] font-semibold ${
                          entry.statusTag === 'Failed'
                            ? 'text-red-500'
                            : entry.statusTag === 'Sent' || entry.statusTag === 'Delivered'
                              ? 'text-emerald-500'
                              : 'text-amber-500'
                        }`}
                      >
                        {entry.statusTag}
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                      {timeStr}
                    </span>
                  </div>
                </div>
                {entry.details && (
                  <p
                    className={`text-[11px] text-slate-500 dark:text-slate-400 leading-snug ${
                      expanded ? 'whitespace-normal break-words' : 'truncate'
                    }`}
                  >
                    {entry.details}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
