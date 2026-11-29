import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { useAppStore } from '../utils/store';
import { biometricService, type BiometricCheckResult } from '../services/BiometricService';

interface SecurityPinHubProps {
  onOpenVault?: () => void;
}

const FINGERPRINT_KEY = 'sl_biometric_fingerprint_enabled';
const FACE_KEY = 'sl_biometric_face_enabled';

const readStoredBool = (key: string, fallback: boolean): boolean => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {
    return fallback;
  }
};

export const SecurityPinHub: React.FC<SecurityPinHubProps> = ({ onOpenVault }) => {
  const {
    userPin,
    duressPin,
    setUserPin,
    setDuressPin,
    unlockMethod,
    setUnlockMethod,
    addToast,
  } = useAppStore();

  const [safePinInput, setSafePinInput] = useState(userPin || '');
  const [duressPinInput, setDuressPinInput] = useState(duressPin || '');
  const [showSafePin, setShowSafePin] = useState(false);
  const [showDuressPin, setShowDuressPin] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const [fingerprintEnabled, setFingerprintEnabled] = useState<boolean>(() =>
    readStoredBool(FINGERPRINT_KEY, unlockMethod === 'BIOMETRIC')
  );
  const [faceEnabled, setFaceEnabled] = useState<boolean>(() =>
    readStoredBool(FACE_KEY, false)
  );
  const [bioStatus, setBioStatus] = useState<BiometricCheckResult | null>(null);
  const [testingBio, setTestingBio] = useState(false);
  const [bioVerifyMsg, setBioVerifyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setSafePinInput(userPin || '');
  }, [userPin]);

  useEffect(() => {
    setDuressPinInput(duressPin || '');
  }, [duressPin]);

  useEffect(() => {
    let alive = true;
    biometricService
      .checkAvailability()
      .then((res) => {
        if (alive) setBioStatus(res);
      })
      .catch(() => {
        if (alive) {
          setBioStatus({ isAvailable: false, biometryType: 'NONE', hasHardware: false });
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleSavePins = (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setSavedBanner(null);

    const cleanSafe = safePinInput.replace(/\D/g, '').slice(0, 4);
    const cleanDuress = duressPinInput.replace(/\D/g, '').slice(0, 4);

    if (cleanSafe.length !== 4) {
      setPinError('Safe PIN must be exactly 4 digits.');
      return;
    }
    if (cleanDuress.length > 0 && cleanDuress.length !== 4) {
      setPinError('Duress PIN must be 4 digits (or leave empty to disable).');
      return;
    }
    if (cleanDuress.length === 4 && cleanDuress === cleanSafe) {
      setPinError('Duress PIN cannot be the same as your Safe PIN.');
      return;
    }

    setUserPin(cleanSafe);
    setDuressPin(cleanDuress);
    setSafePinInput(cleanSafe);
    setDuressPinInput(cleanDuress);
    setSavedBanner('Security PINs saved & synced to lock-screen SOS guard.');
    addToast('Safe PIN & Duress PIN updated and synced to device.', 'success');
  };

  const toggleFingerprint = () => {
    const next = !fingerprintEnabled;
    setFingerprintEnabled(next);
    try {
      localStorage.setItem(FINGERPRINT_KEY, String(next));
    } catch {}
    if (next || faceEnabled) {
      setUnlockMethod('BIOMETRIC');
    } else {
      setUnlockMethod('PIN');
    }
    addToast(
      next ? 'Fingerprint biometrics enabled.' : 'Fingerprint biometrics turned off.',
      'info'
    );
  };

  const toggleFaceRecognition = () => {
    const next = !faceEnabled;
    setFaceEnabled(next);
    try {
      localStorage.setItem(FACE_KEY, String(next));
    } catch {}
    if (next || fingerprintEnabled) {
      setUnlockMethod('BIOMETRIC');
    } else {
      setUnlockMethod('PIN');
    }
    addToast(
      next ? 'Face Recognition unlock enabled.' : 'Face Recognition unlock turned off.',
      'info'
    );
  };

  const handleTestBiometric = async () => {
    setTestingBio(true);
    setBioVerifyMsg(null);
    try {
      const ok = await biometricService.authenticate({
        title: 'SafetyLink Biometric Check',
        subtitle: 'Verify Fingerprint or Face Recognition',
        description: 'Confirm your device biometric sensor is ready for SafetyLink.',
        negativeButtonText: 'Use Safe PIN',
      });
      if (ok) {
        setBioVerifyMsg({ ok: true, text: 'Biometric identity verified on this device.' });
        addToast('Biometric verification succeeded.', 'success');
      } else {
        setBioVerifyMsg({
          ok: false,
          text: 'Biometric prompt cancelled or not enrolled on this browser/device. Your 4-digit Safe PIN remains active.',
        });
      }
    } catch {
      setBioVerifyMsg({
        ok: false,
        text: 'Biometric hardware unavailable here. Your 4-digit Safe PIN protects SOS cancellation.',
      });
    } finally {
      setTestingBio(false);
    }
  };

  const hasCustomSafePin = Boolean(userPin && userPin.trim().length === 4);
  const hasDuressPin = Boolean(duressPin && duressPin.trim().length === 4);

  return (
    <div className="w-full max-w-2xl mx-auto space-y-5 text-left pb-8 animate-fadeIn">
      {/* Header */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-violet-500/15 border border-violet-400/35 flex items-center justify-center text-violet-400 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Security, Duress PIN &amp; Biometrics
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Control SOS countdown disarmament, silent duress escalation, fingerprint, and face recognition.
            </p>
          </div>
        </div>
      </div>

      {/* Status Summary Strip */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Safe PIN
          </div>
          <div className={`text-sm font-bold mt-0.5 ${hasCustomSafePin ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
            {hasCustomSafePin ? 'Custom Set' : 'Default 0000'}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Duress PIN
          </div>
          <div className={`text-sm font-bold mt-0.5 ${hasDuressPin ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
            {hasDuressPin ? 'Armed' : 'Not Set'}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Biometrics
          </div>
          <div className={`text-sm font-bold mt-0.5 ${fingerprintEnabled || faceEnabled ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-500 dark:text-slate-400'}`}>
            {fingerprintEnabled || faceEnabled ? 'Enabled' : 'PIN Only'}
          </div>
        </div>
      </div>

      {/* Safe PIN & Duress PIN Form */}
      <form
        onSubmit={handleSavePins}
        className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/75 backdrop-blur-md p-5 space-y-4 shadow-sm"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              SOS Disarm &amp; Duress PINs
            </h3>
          </div>
          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
            Synced to Android Lock Screen
          </span>
        </div>

        {/* Safe PIN */}
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
            Safe Disarm PIN (4 digits)
          </label>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Required every time an SOS countdown is cancelled — whether inside SafetyLink, on another app, or on the locked screen.
          </p>
          <div className="relative flex items-center">
            <input
              type={showSafePin ? 'text' : 'password'}
              inputMode="numeric"
              maxLength={4}
              value={safePinInput}
              onChange={(e) => setSafePinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="e.g. 2580"
              className="w-full min-h-[48px] px-4 pr-12 rounded-2xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-lg tracking-[0.45em] focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <button
              type="button"
              onClick={() => setShowSafePin((v) => !v)}
              aria-label={showSafePin ? 'Hide Safe PIN' : 'Show Safe PIN'}
              className="absolute right-2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              {showSafePin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Duress PIN */}
        <div className="space-y-1.5 pt-1">
          <label className="flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400">
            <ShieldAlert className="w-3.5 h-3.5" />
            Duress / Coercion PIN (4 digits)
          </label>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            If forced to cancel SOS under threat, entering this PIN immediately hides the countdown to look disarmed while silently dispatching a covert alert to responders.
          </p>
          <div className="relative flex items-center">
            <input
              type={showDuressPin ? 'text' : 'password'}
              inputMode="numeric"
              maxLength={4}
              value={duressPinInput}
              onChange={(e) => setDuressPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Different 4 digits (e.g. 9110)"
              className="w-full min-h-[48px] px-4 pr-12 rounded-2xl border border-rose-300/70 dark:border-rose-500/35 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-lg tracking-[0.45em] focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
            <button
              type="button"
              onClick={() => setShowDuressPin((v) => !v)}
              aria-label={showDuressPin ? 'Hide Duress PIN' : 'Show Duress PIN'}
              className="absolute right-2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              {showDuressPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {pinError && (
          <div className="p-3 rounded-xl border border-red-400/40 bg-red-500/10 text-xs text-red-500 dark:text-red-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{pinError}</span>
          </div>
        )}

        {savedBanner && (
          <div className="p-3 rounded-xl border border-emerald-400/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{savedBanner}</span>
          </div>
        )}

        <button
          type="submit"
          className="w-full min-h-[48px] rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-bold text-sm transition-all shadow-lg shadow-emerald-600/20 cursor-pointer"
        >
          Save Safe &amp; Duress PINs
        </button>
      </form>

      {/* Biometrics & Face Recognition Card */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/75 backdrop-blur-md p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Fingerprint className="w-4 h-4 text-cyan-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Biometrics &amp; Face Recognition
            </h3>
          </div>
          <span
            className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md ${
              bioStatus?.isAvailable
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
            }`}
          >
            {bioStatus === null
              ? 'Checking...'
              : bioStatus.isAvailable
              ? `Sensor Ready (${bioStatus.biometryType})`
              : 'Device Hardware Optional'}
          </span>
        </div>

        {/* Fingerprint Toggle */}
        <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-500 flex items-center justify-center shrink-0">
              <Fingerprint className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Fingerprint Biometrics
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Use device fingerprint sensor for fast secure access &amp; vault unlock
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={fingerprintEnabled}
            onClick={toggleFingerprint}
            className={`w-12 h-7 rounded-full relative transition-colors shrink-0 cursor-pointer ${
              fingerprintEnabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
                fingerprintEnabled ? 'left-6' : 'left-1'
              }`}
            />
          </button>
        </div>

        {/* Face Recognition Toggle */}
        <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-violet-500/15 text-violet-400 flex items-center justify-center shrink-0">
              <ScanFace className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Face Recognition
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Use Android Face Unlock / Face ID when supported by your device
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={faceEnabled}
            onClick={toggleFaceRecognition}
            className={`w-12 h-7 rounded-full relative transition-colors shrink-0 cursor-pointer ${
              faceEnabled ? 'bg-violet-500' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
                faceEnabled ? 'left-6' : 'left-1'
              }`}
            />
          </button>
        </div>

        <button
          type="button"
          disabled={testingBio}
          onClick={handleTestBiometric}
          className="w-full min-h-[46px] rounded-2xl border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          <ScanFace className="w-4 h-4" />
          {testingBio ? 'Prompting Device Sensor...' : 'Verify Fingerprint / Face Now'}
        </button>

        {bioVerifyMsg && (
          <div
            className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
              bioVerifyMsg.ok
                ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-400/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
          >
            {bioVerifyMsg.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{bioVerifyMsg.text}</span>
          </div>
        )}
      </div>

      {/* Secondary Link to Encrypted Password Vault */}
      {onOpenVault && (
        <button
          type="button"
          onClick={onOpenVault}
          className="w-full p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/50 hover:border-slate-400 dark:hover:border-slate-600 transition-all flex items-center justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div className="text-left min-w-0">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Encrypted Password Vault
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Open your AES-256 saved logins &amp; recovery notes
              </div>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
        </button>
      )}
    </div>
  );
};
