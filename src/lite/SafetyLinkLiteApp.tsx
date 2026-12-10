import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  Activity,
  Bluetooth,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  HeartPulse,
  KeyRound,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  Plus,
  Radio,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAppStore } from '../utils/store';
import { SLShieldLogo } from '../components/SLShieldLogo';
import { ForcedCountdownOverlay } from '../components/ForcedCountdownOverlay';
import { LizzyPopup } from '../components/LizzyPopup';
import { useEmergencyListener } from '../hooks/useEmergencyListener';
import { geolocationService } from '../services/GeolocationService';
import { ITagPluginService } from '../services/ITagPluginService';
import { unlockWebAudioAndSpeech } from '../utils/localKlevaResponder';
import { LiteAuthScreen } from './LiteAuthScreen';

type LiteTab = 'sos' | 'circle' | 'shield' | 'me';

interface SafetyLinkLiteAppProps {
  isStandaloneLite?: boolean;
  onSwitchToCore?: () => void;
}

const BLOOD_TYPES = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];
const CARRIERS: Array<{ id: 'AUTO' | 'VODACOM' | 'MTN' | 'CELL_C' | 'TELKOM'; label: string }> = [
  { id: 'AUTO', label: 'Auto' },
  { id: 'VODACOM', label: 'Vodacom' },
  { id: 'MTN', label: 'MTN' },
  { id: 'CELL_C', label: 'Cell C' },
  { id: 'TELKOM', label: 'Telkom' },
];

export const SafetyLinkLiteApp: React.FC<SafetyLinkLiteAppProps> = ({
  isStandaloneLite = false,
  onSwitchToCore,
}) => {
  const {
    currentUser,
    activeSOSState,
    userLocation,
    contacts,
    addContact,
    removeContact,
    bleDevices,
    auditLogs,
    dispatchLogs,
    dispatchSettings,
    setDispatchSettings,
    userPin,
    duressPin,
    setUserPin,
    setDuressPin,
    medicalPassport,
    setMedicalPassport,
    watchMeTimerSeconds,
    startWatchMeTimer,
    cancelWatchMeTimer,
    startMultiStagePanic,
    resolvePanic,
    currentPanicEvent,
    checkInSafe,
    logout,
    toasts,
    removeToast,
    addToast,
  } = useAppStore();

  const [tab, setTab] = useState<LiteTab>('sos');
  const [holdProgress, setHoldProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const holdTimerRef = useRef<number | null>(null);

  // Sheets & Modals
  const [showWalkSheet, setShowWalkSheet] = useState(false);
  const [showActivitySheet, setShowActivitySheet] = useState(false);
  const [showAddContact, setShowAddContact] = useState(false);
  const [showWalkPinPrompt, setShowWalkPinPrompt] = useState(false);
  const [walkPinInput, setWalkPinInput] = useState('');

  // Contact form
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cRelation, setCRelation] = useState('');
  const [cChannel, setCChannel] = useState<'SMS' | 'WHATSAPP' | 'CALL'>('SMS');

  // Shield PIN form
  const [safePinDraft, setSafePinDraft] = useState(userPin || '');
  const [duressPinDraft, setDuressPinDraft] = useState(duressPin || '');
  const [scanningBle, setScanningBle] = useState(false);
  const [foundTags, setFoundTags] = useState<Array<{ name: string; address: string; rssi: number }>>([]);

  // Medical ICE inline form
  const [allergiesText, setAllergiesText] = useState((medicalPassport?.allergies || []).join(', '));
  const [conditionsText, setConditionsText] = useState((medicalPassport?.conditions || []).join(', '));

  // Connect canonical native Android PanicService listener
  useEmergencyListener((info) => {
    const store = useAppStore.getState();
    const status = String(info?.status || '').toUpperCase();
    if (status === 'TRIGGERED' || status === 'COUNTDOWN') {
      const remaining = typeof info.countdownSeconds === 'number' ? info.countdownSeconds : 10;
      useAppStore.setState({ panicCountdown: remaining });
    } else if (status === 'DURESS_SILENT') {
      useAppStore.setState({ panicCountdown: null, activeSOSState: 'IDLE' });
    } else if (status === 'CANCELLED') {
      useAppStore.setState({ panicCountdown: null, activeSOSState: 'IDLE' });
      store.addToast('Emergency alert disarmed.', 'info');
    } else if (status === 'DISPATCHING') {
      if (store.dispatchSettings.aiCheckInEnabled !== false && !store.showLizzyPopup) {
        unlockWebAudioAndSpeech();
        store.setShowLizzyPopup(true);
      }
    } else if (status === 'DISPATCHED' || status === 'PARTIAL_SUCCESS') {
      useAppStore.setState({ panicCountdown: null, activeSOSState: 'DISPATCHED' });
      if (store.dispatchSettings.aiCheckInEnabled !== false && !store.showLizzyPopup) {
        unlockWebAudioAndSpeech();
        store.setShowLizzyPopup(true);
      }
      store.addToast('Emergency alert dispatched to your circle.', 'success');
    } else if (status === 'FAILED') {
      useAppStore.setState({ panicCountdown: null, activeSOSState: 'IDLE' });
      store.addToast('Dispatch queued offline — Please Call Me backup ready.', 'warn');
    }
  });

  // Maintain live GPS lock while signed in
  useEffect(() => {
    if (!currentUser) return;
    const unsubscribe = geolocationService.subscribe((coords) => {
      if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
        useAppStore.setState({
          userLocation: { lat: coords.latitude, lng: coords.longitude },
        });
      }
    });
    return () => {
      unsubscribe();
    };
  }, [currentUser]);

  // Cleanup hold interval
  useEffect(() => {
    return () => {
      if (holdTimerRef.current) clearInterval(holdTimerRef.current);
    };
  }, []);

  const latestFeed = useMemo(() => {
    const entries: Array<{ id: string; time: number; label: string; title: string; details?: string; severe?: boolean }> = [];
    for (const d of dispatchLogs || []) {
      const ch = String(d.channel || 'Alert').toUpperCase();
      const isUssd = ch.includes('USSD') || ch.includes('PCM');
      entries.push({
        id: `d-${d.id}`,
        time: d.timestamp,
        label: isUssd ? 'Please Call Me' : d.channel,
        title: `${d.target} · ${d.status}`,
        details: d.details,
        severe: d.status === 'FAILED',
      });
    }
    for (const a of auditLogs || []) {
      entries.push({
        id: `a-${a.id}`,
        time: a.timestamp,
        label: a.category === 'DISPATCH' ? 'Alert' : a.category === 'BLE' ? 'iTAG' : a.category === 'GPS' ? 'Location' : 'Status',
        title: a.message,
        details: a.details,
        severe: a.severity === 'SEVERE',
      });
    }
    entries.sort((a, b) => b.time - a.time);
    return entries.slice(0, 20);
  }, [auditLogs, dispatchLogs]);

  const connectedTagsCount = (bleDevices || []).filter((d: any) => d.connectionState === 'CONNECTED').length;

  const readinessScore = useMemo(() => {
    let count = 0;
    if ((contacts || []).length > 0) count++;
    if (userPin && userPin.length >= 4) count++;
    if (dispatchSettings?.ussdEnabled !== false) count++;
    if (connectedTagsCount > 0) count++;
    return count;
  }, [contacts, userPin, dispatchSettings?.ussdEnabled, connectedTagsCount]);

  if (!currentUser) {
    return (
      <LiteAuthScreen
        isStandaloneLite={isStandaloneLite}
        onSwitchToCore={onSwitchToCore}
      />
    );
  }

  // Hold-to-SOS gesture (1.2s smooth radial sweep)
  const beginSosHold = (e: React.PointerEvent) => {
    e.preventDefault();
    if (activeSOSState !== 'IDLE') return;
    unlockWebAudioAndSpeech();
    setIsHolding(true);
    setHoldProgress(0);
    const start = Date.now();
    holdTimerRef.current = window.setInterval(() => {
      const pct = Math.min((Date.now() - start) / 1200, 1);
      setHoldProgress(pct);
      if (pct >= 1) {
        if (holdTimerRef.current) clearInterval(holdTimerRef.current);
        holdTimerRef.current = null;
        setIsHolding(false);
        setHoldProgress(0);
        if (navigator.vibrate) navigator.vibrate([120, 60, 180]);
        startMultiStagePanic('Emergency SOS triggered via SafetyLink Lite dial.');
      }
    }, 24);
  };

  const endSosHold = () => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setIsHolding(false);
    setHoldProgress(0);
  };

  const handleShareLocation = async () => {
    const loc = userLocation;
    const url = loc
      ? `https://maps.google.com/?q=${loc.lat.toFixed(6)},${loc.lng.toFixed(6)}`
      : 'https://safetylink.online';
    const text = loc
      ? `SafetyLink Live Pin from ${currentUser.fullName || currentUser.username}: ${url}`
      : `SafetyLink Live Check-In from ${currentUser.fullName || currentUser.username}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'SafetyLink Live Pin', text, url });
        addToast('Live location shared.', 'success');
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        addToast('Live location link copied to clipboard.', 'success');
      } else {
        addToast(text, 'info');
      }
    } catch {
      // User dismissed share sheet
    }
  };

  const handleSaveContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cName.trim() || !cPhone.trim()) {
      addToast('Enter both name and phone number.', 'warn');
      return;
    }
    addContact({
      label: cName.trim(),
      name: cName.trim(),
      phone: cPhone.trim(),
      relation: cRelation.trim() || 'Emergency Contact',
      channelType: cChannel,
      hasWhatsApp: cChannel === 'WHATSAPP',
      priority: (contacts?.length || 0) + 1,
    });
    setCName('');
    setCPhone('');
    setCRelation('');
    setCChannel('SMS');
    setShowAddContact(false);
    addToast('Added to your Safety Circle.', 'success');
  };

  const handleSavePins = () => {
    const cleanSafe = safePinDraft.replace(/\D/g, '').slice(0, 4);
    const cleanDuress = duressPinDraft.replace(/\D/g, '').slice(0, 4);
    if (cleanSafe.length === 4) setUserPin(cleanSafe);
    if (cleanDuress.length === 4 && cleanDuress !== cleanSafe) setDuressPin(cleanDuress);
    else if (cleanDuress.length === 4 && cleanDuress === cleanSafe) {
      addToast('Duress PIN must differ from your Safe PIN.', 'warn');
      return;
    }
    addToast('Security PINs updated.', 'success');
  };

  const handleScanItag = async () => {
    if (!Capacitor.isNativePlatform()) {
      addToast('Pair your physical iTAG keyfob inside the SafetyLink Lite Android APK.', 'info');
      return;
    }
    setScanningBle(true);
    setFoundTags([]);
    try {
      const ok = await ITagPluginService.init();
      if (!ok) {
        addToast('Bluetooth permission is needed to pair an iTAG.', 'warn');
        setScanningBle(false);
        return;
      }
      await ITagPluginService.startScanning((dev) => {
        setFoundTags((prev) => (prev.some((d) => d.address === dev.address) ? prev : [...prev, dev]));
      });
      window.setTimeout(() => setScanningBle(false), 12000);
    } catch {
      setScanningBle(false);
      addToast('Could not start Bluetooth scan.', 'warn');
    }
  };

  const handleConnectTag = async (address: string) => {
    const ok = await ITagPluginService.connectDevice(address);
    if (ok) {
      addToast('iTAG linked in Low-Power Battery Saver mode.', 'success');
      setFoundTags([]);
    } else {
      addToast('Could not connect to that iTAG. Press its button once and retry.', 'warn');
    }
  };

  const handleWalkCancel = () => {
    const ok = cancelWatchMeTimer(walkPinInput || userPin || '0000');
    if (ok) {
      setWalkPinInput('');
      setShowWalkPinPrompt(false);
      addToast('Safety Walk completed — marked safe.', 'success');
    } else {
      addToast('Incorrect Safe PIN.', 'error');
    }
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const ringRadius = 96;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - holdProgress);

  const initials = (currentUser.fullName || currentUser.username || 'SL')
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-[100dvh] h-[100dvh] w-full bg-[#020617] text-slate-100 flex flex-col overflow-hidden select-none relative">
      {/* Mandatory 4-Digit PIN SOS Countdown & Immediate Kleva AI Voice */}
      <ForcedCountdownOverlay />
      <LizzyPopup />

      {/* Subtle architectural background vignette */}
      <div
        className={`pointer-events-none fixed inset-0 transition-opacity duration-700 ${
          activeSOSState !== 'IDLE'
            ? 'bg-[radial-gradient(circle_at_50%_42%,rgba(239,68,68,0.16),transparent_60%)]'
            : 'bg-[radial-gradient(circle_at_50%_36%,rgba(16,185,129,0.06),transparent_58%)]'
        }`}
      />

      {/* Minimal Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed top-[calc(0.75rem+env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[120000] w-[92%] max-w-sm space-y-2 pointer-events-none">
          {toasts.slice(0, 2).map((toast) => (
            <div
              key={toast.id}
              className="pointer-events-auto flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900/95 border border-white/10 shadow-2xl text-xs text-slate-100 backdrop-blur-md"
            >
              <span className="leading-snug">{toast.message}</span>
              <button
                type="button"
                onClick={() => removeToast(toast.id)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* TOP HORIZON BAR */}
      <header className="relative z-20 shrink-0 w-full max-w-md mx-auto px-5 pt-[calc(0.85rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <SLShieldLogo className="w-7 h-7 shrink-0" />
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold tracking-tight text-white">SafetyLink</span>
              <span className="text-[9px] font-mono uppercase tracking-[0.18em] text-slate-400">
                Lite
              </span>
            </div>
            <span
              className={`text-[11px] font-medium leading-none mt-0.5 ${
                activeSOSState !== 'IDLE' ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {activeSOSState !== 'IDLE' ? 'Emergency Alert Active' : 'Armed & Ready'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.03] border border-white/[0.07] text-[10.5px] font-mono tabular-nums text-amber-400">
            <MapPin className="w-3 h-3 shrink-0" />
            <span>
              {userLocation
                ? `${userLocation.lat.toFixed(3)}, ${userLocation.lng.toFixed(3)}`
                : 'GPS…'}
            </span>
          </div>
          {connectedTagsCount > 0 && (
            <div
              title="iTAG Connected (Low-Power)"
              className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-400/30 flex items-center justify-center text-emerald-400"
            >
              <Bluetooth className="w-3.5 h-3.5" />
            </div>
          )}
          {!isStandaloneLite && onSwitchToCore && (
            <button
              type="button"
              onClick={onSwitchToCore}
              className="px-2.5 py-1 min-h-[28px] rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[10.5px] font-medium text-slate-300 transition-colors cursor-pointer"
            >
              Full
            </button>
          )}
        </div>
      </header>

      {/* MAIN CONTENT VIEWPORT */}
      <main className="relative z-10 flex-1 w-full max-w-md mx-auto overflow-y-auto px-5 pb-4 flex flex-col">
        {/* ================= TAB 1: SOS HOME ================= */}
        {tab === 'sos' && (
          <div className="flex-1 flex flex-col justify-between py-2 gap-4">
            {/* Active Safety Walk Banner (only appears when timer running) */}
            {watchMeTimerSeconds !== null && (
              <div className="w-full rounded-2xl bg-amber-500/10 border border-amber-400/30 px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-amber-200">Safety Walk Active</p>
                    <p className="text-[11px] font-mono tabular-nums text-amber-400">
                      Auto-SOS in {formatTimer(watchMeTimerSeconds)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowWalkPinPrompt(true)}
                  className="px-3 py-1.5 min-h-[36px] rounded-xl bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  Check In
                </button>
              </div>
            )}

            {/* CENTERPIECE: PRECISION TACTILE HOLD-TO-SOS DIAL */}
            <div className="flex-1 flex flex-col items-center justify-center py-2">
              <div className="relative w-[228px] h-[228px] flex items-center justify-center">
                {/* Chronograph SVG Bezel & Radial Hold Progress */}
                <svg
                  viewBox="0 0 228 228"
                  className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
                >
                  {/* Subtle hairline outer track */}
                  <circle
                    cx="114"
                    cy="114"
                    r={ringRadius}
                    fill="none"
                    stroke="rgba(255,255,255,0.08)"
                    strokeWidth="2"
                  />
                  {/* Precision tick marks around perimeter */}
                  {Array.from({ length: 24 }).map((_, i) => {
                    const angle = (i * 15 * Math.PI) / 180;
                    const x1 = 114 + Math.cos(angle) * 105;
                    const y1 = 114 + Math.sin(angle) * 105;
                    const x2 = 114 + Math.cos(angle) * (i % 6 === 0 ? 111 : 108);
                    const y2 = 114 + Math.sin(angle) * (i % 6 === 0 ? 111 : 108);
                    return (
                      <line
                        key={i}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={i % 6 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)'}
                        strokeWidth={i % 6 === 0 ? '1.5' : '1'}
                      />
                    );
                  })}
                  {/* Active crimson progress arc */}
                  <circle
                    cx="114"
                    cy="114"
                    r={ringRadius}
                    fill="none"
                    stroke={activeSOSState !== 'IDLE' ? '#ef4444' : '#ef4444'}
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={activeSOSState !== 'IDLE' ? 0 : ringOffset}
                    className="transition-[stroke-dashoffset] duration-75"
                  />
                </svg>

                {/* Sculpted Tactile Center Button */}
                <button
                  type="button"
                  data-testid="lite-sos-dial"
                  onPointerDown={beginSosHold}
                  onPointerUp={endSosHold}
                  onPointerLeave={endSosHold}
                  onPointerCancel={endSosHold}
                  onClick={() => {
                    if (activeSOSState !== 'IDLE' && currentPanicEvent?.id) {
                      resolvePanic(currentPanicEvent.id);
                    }
                  }}
                  style={{ touchAction: 'none' }}
                  className={`relative w-[172px] h-[172px] rounded-full flex flex-col items-center justify-center transition-transform duration-150 cursor-pointer focus:outline-none ${
                    activeSOSState !== 'IDLE'
                      ? 'bg-gradient-to-b from-red-600 to-red-800 border-2 border-red-400/70 shadow-[0_0_48px_rgba(239,68,68,0.45)]'
                      : isHolding
                        ? 'scale-[0.96] bg-gradient-to-b from-red-600 to-red-900 border-2 border-red-400/80 shadow-[0_0_40px_rgba(239,68,68,0.4)]'
                        : 'bg-gradient-to-b from-slate-900 to-[#060b18] border border-red-500/45 shadow-[inset_0_1px_1px_rgba(255,255,255,0.08),0_16px_40px_rgba(0,0,0,0.6)] hover:border-red-500/70'
                  }`}
                >
                  <div
                    className={`w-12 h-12 rounded-full flex items-center justify-center mb-1.5 ${
                      activeSOSState !== 'IDLE' || isHolding
                        ? 'bg-white/15 text-white'
                        : 'bg-red-500/15 text-red-400'
                    }`}
                  >
                    <ShieldAlert className="w-6 h-6" strokeWidth={1.9} />
                  </div>
                  <span className="text-2xl font-bold tracking-[0.14em] text-white leading-none">
                    {activeSOSState !== 'IDLE' ? 'ACTIVE' : 'SOS'}
                  </span>
                  <span className="text-[10.5px] font-mono uppercase tracking-[0.14em] text-slate-300 mt-1.5">
                    {activeSOSState !== 'IDLE'
                      ? 'Tap to Resolve'
                      : isHolding
                        ? 'Keep Holding...'
                        : 'Hold 1.2s'}
                  </span>
                </button>
              </div>

              <p className="text-xs text-slate-400 mt-4 text-center max-w-[260px] leading-relaxed">
                {activeSOSState !== 'IDLE'
                  ? 'Your emergency alert is active. Responders and your circle have your coordinates.'
                  : (contacts || []).length > 0
                    ? `Alerts ${contacts.length} trusted ${contacts.length === 1 ? 'contact' : 'contacts'} via SMS, Push & offline Please Call Me.`
                    : 'Add at least 1 contact in Circle so alerts reach someone you trust.'}
              </p>
            </div>

            {/* THUMB-ZONE QUIET ACTION TRIO */}
            <div className="space-y-3 shrink-0">
              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowWalkSheet(true)}
                  className="min-h-[72px] rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.08] px-2.5 py-3 flex flex-col items-center justify-center gap-1.5 transition-colors active:scale-[0.98] cursor-pointer"
                >
                  <Clock className="w-[18px] h-[18px] text-amber-400" strokeWidth={1.75} />
                  <span className="text-[11px] font-medium text-slate-200">Safety Walk</span>
                </button>

                <button
                  type="button"
                  onClick={handleShareLocation}
                  className="min-h-[72px] rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.08] px-2.5 py-3 flex flex-col items-center justify-center gap-1.5 transition-colors active:scale-[0.98] cursor-pointer"
                >
                  <Navigation className="w-[18px] h-[18px] text-sky-400" strokeWidth={1.75} />
                  <span className="text-[11px] font-medium text-slate-200">Share Pin</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    checkInSafe();
                    addToast('Safe check-in logged.', 'success');
                  }}
                  className="min-h-[72px] rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.08] px-2.5 py-3 flex flex-col items-center justify-center gap-1.5 transition-colors active:scale-[0.98] cursor-pointer"
                >
                  <CheckCircle2 className="w-[18px] h-[18px] text-emerald-400" strokeWidth={1.75} />
                  <span className="text-[11px] font-medium text-slate-200">I&apos;m Safe</span>
                </button>
              </div>

              {/* WHISPER-QUIET LIVE STATUS STRIP */}
              <button
                type="button"
                onClick={() => setShowActivitySheet(true)}
                className="w-full min-h-[48px] rounded-2xl bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Activity className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.8} />
                  <div className="min-w-0">
                    <p className="text-[11.5px] font-medium text-slate-200 truncate">
                      {latestFeed[0]?.title || 'Ready for next trigger'}
                    </p>
                    <p className="text-[10px] text-slate-500 truncate">
                      {dispatchSettings?.ussdEnabled !== false
                        ? 'Offline Please Call Me ready · Tap for live log'
                        : 'SMS & App Push ready · Tap for live log'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            </div>
          </div>
        )}

        {/* ================= TAB 2: SAFETY CIRCLE (CONTACTS) ================= */}
        {tab === 'circle' && (
          <div className="py-3 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-white">Safety Circle</h2>
                <p className="text-xs text-slate-400">
                  Notified in priority order when you trigger SOS.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddContact(true)}
                className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add</span>
              </button>
            </div>

            {(contacts || []).length === 0 ? (
              <div className="rounded-2xl bg-white/[0.025] border border-white/[0.08] p-7 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center mx-auto text-slate-400">
                  <Users className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-white">No contacts yet</p>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
                    Add family, a close friend, or your security control room so they receive your location immediately.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddContact(true)}
                  className="min-h-[44px] px-4 rounded-xl bg-emerald-500 text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  Add First Contact
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {contacts.map((c, idx) => (
                  <div
                    key={c.id}
                    className="rounded-2xl bg-white/[0.03] border border-white/[0.08] px-3.5 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-slate-900 border border-white/[0.09] flex items-center justify-center text-xs font-semibold text-emerald-400 shrink-0">
                        #{idx + 1}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">
                          {c.name || c.label}
                        </p>
                        <p className="text-xs font-mono text-slate-400 truncate">{c.phone}</p>
                        <p className="text-[10.5px] text-slate-500 mt-0.5">
                          {c.relation || 'Trusted Contact'} · {c.channelType || 'SMS'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={`tel:${c.phone}`}
                        aria-label={`Call ${c.name || c.label}`}
                        className="w-10 h-10 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-400/25 flex items-center justify-center text-emerald-400 transition-colors"
                      >
                        <Phone className="w-4 h-4" />
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          removeContact(c.id);
                          addToast('Contact removed.', 'info');
                        }}
                        aria-label={`Remove ${c.name || c.label}`}
                        className="w-10 h-10 rounded-xl bg-white/[0.03] hover:bg-red-500/15 border border-white/[0.07] flex items-center justify-center text-slate-400 hover:text-red-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 3: SHIELD (PIN, ITAG & OFFLINE BACKUP) ================= */}
        {tab === 'shield' && (
          <div className="py-3 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-white">Shield Readiness</h2>
                <p className="text-xs text-slate-400">
                  Essential protections — zero unnecessary extras.
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-emerald-400">
                {readinessScore}/4 Ready
              </span>
            </div>

            {/* Safe PIN & Duress PIN */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">Disarm &amp; Duress PIN</h3>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Your Safe PIN cancels an alert cleanly. Your Duress PIN looks cancelled on screen while silently dispatching help.
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Safe PIN (4 digits)</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder={userPin ? '••••' : '0000'}
                    value={safePinDraft}
                    onChange={(e) => setSafePinDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-slate-950 border border-white/[0.09] text-sm font-mono tracking-[0.35em] text-center text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Duress PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder={duressPin ? '••••' : 'Optional'}
                    value={duressPinDraft}
                    onChange={(e) => setDuressPinDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-slate-950 border border-white/[0.09] text-sm font-mono tracking-[0.35em] text-center text-white focus:outline-none focus:border-red-400"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleSavePins}
                className="w-full min-h-[42px] rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/[0.08] text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                Save Security PINs
              </button>
            </div>

            {/* iTAG Battery-Saver Hardware Trigger */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bluetooth className="w-4 h-4 text-sky-400" />
                  <h3 className="text-sm font-semibold text-white">iTAG Keyfob</h3>
                </div>
                <span className="text-[10.5px] font-medium text-emerald-400">
                  Battery-Saver BLE
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Uses low-power connection intervals and silences idle link-loss beeping so coin cells last months.
              </p>
              <button
                type="button"
                onClick={handleScanItag}
                disabled={scanningBle}
                className="w-full min-h-[44px] rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.09] text-xs font-semibold text-slate-100 transition-colors cursor-pointer"
              >
                {scanningBle ? 'Scanning nearby iTAGs...' : connectedTagsCount > 0 ? `${connectedTagsCount} iTAG Linked · Scan Another` : 'Scan & Pair iTAG'}
              </button>
              {foundTags.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {foundTags.map((tag) => (
                    <button
                      key={tag.address}
                      type="button"
                      onClick={() => handleConnectTag(tag.address)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-950 border border-white/[0.08] flex items-center justify-between text-xs text-white cursor-pointer"
                    >
                      <span>{tag.name}</span>
                      <span className="text-emerald-400 font-semibold">Pair</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Offline Please Call Me & Kleva AI Voice */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4 space-y-3.5">
              <div className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-white">Offline &amp; Voice Backup</h3>
              </div>

              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <p className="text-xs font-medium text-slate-200">Zero-Data Please Call Me (USSD)</p>
                  <p className="text-[11px] text-slate-400">Automatically fires when mobile data is unavailable.</p>
                </div>
                <input
                  type="checkbox"
                  checked={dispatchSettings?.ussdEnabled !== false}
                  onChange={(e) => setDispatchSettings({ ussdEnabled: e.target.checked })}
                  className="w-5 h-5 accent-emerald-500 cursor-pointer"
                />
              </label>

              {dispatchSettings?.ussdEnabled !== false && (
                <div className="flex flex-wrap gap-1.5">
                  {CARRIERS.map((c) => {
                    const active = (dispatchSettings?.carrierPreset || 'AUTO') === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setDispatchSettings({ carrierPreset: c.id })}
                        className={`px-3 py-1.5 min-h-[34px] rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                            : 'bg-slate-950 border-white/[0.08] text-slate-400 hover:text-white'
                        }`}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <label className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.06] cursor-pointer">
                <div>
                  <p className="text-xs font-medium text-slate-200">Immediate Kleva AI Voice Check-In</p>
                  <p className="text-[11px] text-slate-400">Hands-free &ldquo;Are you okay?&rdquo; voice support right after SOS.</p>
                </div>
                <input
                  type="checkbox"
                  checked={dispatchSettings?.aiCheckInEnabled !== false}
                  onChange={(e) => setDispatchSettings({ aiCheckInEnabled: e.target.checked })}
                  className="w-5 h-5 accent-emerald-500 cursor-pointer"
                />
              </label>
            </div>
          </div>
        )}

        {/* ================= TAB 4: ME (PROFILE & MEDICAL ICE) ================= */}
        {tab === 'me' && (
          <div className="py-3 space-y-4">
            {/* Identity Card */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4 flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-sm font-bold text-emerald-300 shrink-0">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-white truncate">
                  {currentUser.fullName || currentUser.username}
                </p>
                <p className="text-xs text-slate-400 truncate">{currentUser.email}</p>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                  {currentUser.phone || 'No mobile linked'}
                  {currentUser.orgCode ? ` · ${currentUser.orgCode}` : ''}
                </p>
              </div>
            </div>

            {/* Medical ICE Card */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center gap-2">
                <HeartPulse className="w-4 h-4 text-red-400" />
                <h3 className="text-sm font-semibold text-white">Medical ICE Passport</h3>
              </div>
              <p className="text-xs text-slate-400">
                Vital details for paramedics if you are unable to speak.
              </p>

              <div>
                <label className="text-[11px] text-slate-400 block mb-1.5">Blood Type</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {BLOOD_TYPES.map((bt) => {
                    const selected = (medicalPassport?.bloodType || 'O+') === bt;
                    return (
                      <button
                        key={bt}
                        type="button"
                        onClick={() => setMedicalPassport({ bloodType: bt })}
                        className={`min-h-[36px] rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-red-500/20 border-red-400/60 text-red-200'
                            : 'bg-slate-950 border-white/[0.08] text-slate-400 hover:text-white'
                        }`}
                      >
                        {bt}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Allergies</label>
                  <input
                    type="text"
                    placeholder="e.g. Penicillin, Peanuts, None"
                    value={allergiesText}
                    onChange={(e) => setAllergiesText(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-white/[0.09] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Medical Conditions / Aid</label>
                  <input
                    type="text"
                    placeholder="e.g. Asthma, Discovery Medical Aid #..."
                    value={conditionsText}
                    onChange={(e) => setConditionsText(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-950 border border-white/[0.09] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMedicalPassport({
                      allergies: allergiesText.split(',').map((s) => s.trim()).filter(Boolean),
                      conditions: conditionsText.split(',').map((s) => s.trim()).filter(Boolean),
                    });
                    addToast('Medical ICE card saved.', 'success');
                  }}
                  className="w-full min-h-[42px] rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/[0.08] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Save Medical ICE</span>
                </button>
              </div>
            </div>

            {!isStandaloneLite && onSwitchToCore && (
              <button
                type="button"
                onClick={onSwitchToCore}
                className="w-full min-h-[46px] rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-slate-200 flex items-center justify-between px-4 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-400" />
                  Switch to Full SafetyLink Core
                </span>
                <ChevronRight className="w-4 h-4 text-slate-500" />
              </button>
            )}

            <button
              type="button"
              onClick={logout}
              className="w-full min-h-[46px] rounded-2xl bg-red-950/30 hover:bg-red-950/50 border border-red-500/25 text-xs font-semibold text-red-300 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        )}
      </main>

      {/* FLOATING ARCHITECTURAL 4-TAB BOTTOM DOCK */}
      <nav
        aria-label="SafetyLink Lite navigation"
        className="relative z-20 shrink-0 w-full bg-slate-950/90 backdrop-blur-xl border-t border-white/[0.08] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="max-w-md mx-auto grid grid-cols-4 px-2 py-1.5">
          {[
            { id: 'sos' as LiteTab, label: 'SOS', icon: ShieldAlert },
            { id: 'circle' as LiteTab, label: 'Circle', icon: Users },
            { id: 'shield' as LiteTab, label: 'Shield', icon: SlidersHorizontal },
            { id: 'me' as LiteTab, label: 'Me', icon: User },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`lite-tab-${item.id}`}
                onClick={() => setTab(item.id)}
                className={`min-h-[52px] rounded-xl flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                <Icon
                  className={`w-5 h-5 ${
                    active
                      ? item.id === 'sos'
                        ? 'text-red-400'
                        : 'text-emerald-400'
                      : ''
                  }`}
                  strokeWidth={active ? 2 : 1.7}
                />
                <span className="text-[10.5px] font-medium leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* ========= SLIDE-UP SHEET: SAFETY WALK TIMER ========= */}
      {showWalkSheet && (
        <div className="fixed inset-0 z-[90000] bg-black/70 backdrop-blur-sm flex items-end justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-slate-950 border border-white/10 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-white">Safety Walk Timer</h3>
                <p className="text-xs text-slate-400">
                  If you don&apos;t check in before time runs out, SOS triggers automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWalkSheet(false)}
                className="p-2 rounded-xl bg-white/[0.05] text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {[10, 20, 30, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    startWatchMeTimer(mins);
                    setShowWalkSheet(false);
                    addToast(`Safety Walk armed for ${mins} minutes.`, 'info');
                  }}
                  className="min-h-[54px] rounded-2xl bg-white/[0.04] hover:bg-amber-400/15 border border-white/[0.08] hover:border-amber-400/40 text-sm font-semibold text-white transition-colors cursor-pointer"
                >
                  {mins} minutes
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ========= SLIDE-UP SHEET: WALK CHECK-IN PIN ========= */}
      {showWalkPinPrompt && (
        <div className="fixed inset-0 z-[90000] bg-black/70 backdrop-blur-sm flex items-end justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-slate-950 border border-white/10 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Enter Safe PIN to Check In</h3>
              <button
                type="button"
                onClick={() => setShowWalkPinPrompt(false)}
                className="p-2 rounded-xl bg-white/[0.05] text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              placeholder="4-digit Safe PIN"
              value={walkPinInput}
              onChange={(e) => setWalkPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="w-full min-h-[48px] px-4 rounded-xl bg-slate-900 border border-white/10 text-center text-lg font-mono tracking-[0.4em] text-white focus:outline-none focus:border-emerald-400"
            />
            <button
              type="button"
              onClick={handleWalkCancel}
              className="w-full min-h-[48px] rounded-xl bg-emerald-500 text-slate-950 text-sm font-semibold cursor-pointer"
            >
              Confirm I&apos;m Safe
            </button>
          </div>
        </div>
      )}

      {/* ========= SLIDE-UP SHEET: LIVE ACTIVITY LOG ========= */}
      {showActivitySheet && (
        <div className="fixed inset-0 z-[90000] bg-black/70 backdrop-blur-sm flex items-end justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-slate-950 border border-white/10 p-5 space-y-3 max-h-[75dvh] flex flex-col">
            <div className="flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-white">Live Activity &amp; USSD Status</h3>
                <p className="text-xs text-slate-400">Real-time alerts, Please Call Me &amp; checks</p>
              </div>
              <button
                type="button"
                onClick={() => setShowActivitySheet(false)}
                className="p-2 rounded-xl bg-white/[0.05] text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {latestFeed.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">No recent activity yet.</p>
              ) : (
                latestFeed.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-white/[0.03] border border-white/[0.06] px-3 py-2.5 space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={`font-semibold ${item.severe ? 'text-red-400' : 'text-emerald-400'}`}>
                        {item.label}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {new Date(item.time).toLocaleTimeString([], {
                          hour12: false,
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-slate-100">{item.title}</p>
                    {item.details && <p className="text-[11px] text-slate-400">{item.details}</p>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========= SLIDE-UP SHEET: ADD CONTACT ========= */}
      {showAddContact && (
        <div className="fixed inset-0 z-[90000] bg-black/70 backdrop-blur-sm flex items-end justify-center p-4">
          <form
            onSubmit={handleSaveContact}
            className="w-full max-w-md rounded-3xl bg-slate-950 border border-white/10 p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Add Trusted Contact</h3>
              <button
                type="button"
                onClick={() => setShowAddContact(false)}
                className="p-2 rounded-xl bg-white/[0.05] text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              placeholder="Contact name (e.g. Mom, Security Desk)"
              value={cName}
              onChange={(e) => setCName(e.target.value)}
              className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-900 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
            <input
              type="tel"
              placeholder="Phone number (e.g. +27...)"
              value={cPhone}
              onChange={(e) => setCPhone(e.target.value)}
              className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-900 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
            <input
              type="text"
              placeholder="Relationship (optional, e.g. Family, Partner)"
              value={cRelation}
              onChange={(e) => setCRelation(e.target.value)}
              className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-900 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
            <div className="grid grid-cols-3 gap-2">
              {(['SMS', 'WHATSAPP', 'CALL'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setCChannel(ch)}
                  className={`min-h-[40px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    cChannel === ch
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-300'
                      : 'bg-slate-900 border-white/[0.08] text-slate-400'
                  }`}
                >
                  {ch === 'WHATSAPP' ? 'WhatsApp' : ch === 'CALL' ? 'Voice Call' : 'SMS / PCM'}
                </button>
              ))}
            </div>
            <button
              type="submit"
              className="w-full min-h-[48px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-semibold cursor-pointer"
            >
              Save to Safety Circle
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

export default SafetyLinkLiteApp;
