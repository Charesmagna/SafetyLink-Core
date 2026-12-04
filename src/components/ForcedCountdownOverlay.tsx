import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useAppStore } from '../utils/store';
import { ShieldAlert, Volume2, VolumeX, AlertTriangle, Lock } from 'lucide-react';
import { Capacitor } from '@capacitor/core';

/**
 * ForcedCountdownOverlay (Canonical Unbypassable SOS Countdown & PIN Gate)
 *
 * Mounted at the root of App.tsx above every dashboard, tab, modal, and panel.
 * Strictly requires a 4-digit Safe PIN to disarm (default "0000" if not yet customized)
 * or a configured 4-digit Duress PIN to visually disarm while silently dispatching.
 * Never resets typed PIN digits on countdown ticks.
 */
export const ForcedCountdownOverlay: React.FC = () => {
  const {
    panicCountdown,
    attemptCancelSOS,
    userLocation,
    currentUser,
    silenceAlerts,
    userPin,
    duressPin,
  } = useAppStore();

  const setSilenceAlerts = useAppStore((state) => state.setSilenceAlerts);
  const [wakeLock, setWakeLock] = useState<any>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);
  const [pinErrorMsg, setPinErrorMsg] = useState('');

  const audioContextRef = useRef<AudioContext | null>(null);
  const oscillatorRef = useRef<OscillatorNode | null>(null);
  const sweepIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isCountdownActive = panicCountdown !== null;
  const hasCustomSafePin = Boolean(userPin && userPin.trim().length >= 4);
  const effectiveSafePin = hasCustomSafePin ? userPin.trim() : '0000';

  const requestScreenWakeLock = async () => {
    try {
      if ('wakeLock' in navigator) {
        const lock = await navigator.wakeLock.request('screen');
        setWakeLock(lock);
      }
      if (Capacitor.isNativePlatform()) {
        import('../services/NativeDispatchService')
          .then(({ NativeDispatchService }) => NativeDispatchService.forceUnlockAndWake())
          .catch(() => {});
      }
    } catch (err) {
      console.warn('SafetyLink WakeLock note:', err);
    }
  };

  const releaseScreenWakeLock = async () => {
    if (wakeLock) {
      try {
        await wakeLock.release();
        setWakeLock(null);
      } catch {}
    }
  };

  const triggerHapticFeedback = async () => {
    if (Capacitor.isPluginAvailable('Haptics')) {
      try {
        const hapticsModule = await import('@capacitor/haptics');
        await hapticsModule.Haptics.vibrate({ duration: 350 });
      } catch {
        navigator.vibrate?.([180, 80, 180]);
      }
    } else {
      navigator.vibrate?.([180, 80, 180]);
    }
  };

  const stopSirenOscillator = () => {
    if (sweepIntervalRef.current) {
      clearInterval(sweepIntervalRef.current);
      sweepIntervalRef.current = null;
    }
    if (oscillatorRef.current) {
      try {
        oscillatorRef.current.stop();
        oscillatorRef.current.disconnect();
      } catch {}
      oscillatorRef.current = null;
    }
    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
    }
  };

  const startSirenOscillator = () => {
    stopSirenOscillator();
    if (silenceAlerts) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      audioContextRef.current = ctx;

      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(880, ctx.currentTime + 0.5);
      osc.frequency.linearRampToValueAtTime(440, ctx.currentTime + 1.0);
      gainNode.gain.setValueAtTime(0.28, ctx.currentTime);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start();
      oscillatorRef.current = osc;

      sweepIntervalRef.current = setInterval(() => {
        if (!oscillatorRef.current || !audioContextRef.current) {
          if (sweepIntervalRef.current) clearInterval(sweepIntervalRef.current);
          return;
        }
        const now = audioContextRef.current.currentTime;
        oscillatorRef.current.frequency.setValueAtTime(440, now);
        oscillatorRef.current.frequency.linearRampToValueAtTime(880, now + 0.4);
        oscillatorRef.current.frequency.linearRampToValueAtTime(440, now + 0.8);
      }, 800);
    } catch (e) {
      console.warn('AudioContext note:', e);
    }
  };

  // CRITICAL: Only reset PIN input when the countdown opens/closes — NEVER on each 1-second tick!
  useEffect(() => {
    if (isCountdownActive) {
      setPinInput('');
      setPinError(false);
      setPinErrorMsg('');
      requestScreenWakeLock();
    } else {
      stopSirenOscillator();
      releaseScreenWakeLock();
      setPinInput('');
      setPinError(false);
      setPinErrorMsg('');
    }
    return () => {
      if (!isCountdownActive) {
        stopSirenOscillator();
        releaseScreenWakeLock();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCountdownActive]);

  // Separate effect for audio siren mute toggling without clearing PIN input
  useEffect(() => {
    if (isCountdownActive && !silenceAlerts) {
      startSirenOscillator();
    } else {
      stopSirenOscillator();
    }
    return () => {
      stopSirenOscillator();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCountdownActive, silenceAlerts]);

  // Subtle haptic pulse on each second tick
  useEffect(() => {
    if (panicCountdown !== null) {
      triggerHapticFeedback();
    }
  }, [panicCountdown]);

  const submitPinCandidate = (candidate: string) => {
    const cleanDuress = (duressPin || '').trim();
    const isDuressMatch = cleanDuress.length >= 4 && candidate === cleanDuress;
    const isSafeMatch = candidate === effectiveSafePin;

    const accepted = attemptCancelSOS(candidate);
    if (accepted) {
      stopSirenOscillator();
      setPinInput('');
      setPinError(false);
      setPinErrorMsg('');
      if (isSafeMatch && !isDuressMatch) {
        useAppStore.getState().addToast('SOS Disarmed cleanly with verified Safe PIN.', 'info');
      }
      // If Duress PIN matched, deliberately show ZERO alert toast so coercive actor sees a calm screen
      return;
    }

    setPinError(true);
    setPinErrorMsg('Incorrect PIN — countdown continues');
    navigator.vibrate?.([220, 90, 220]);
    window.setTimeout(() => {
      setPinInput('');
      setPinError(false);
    }, 520);
  };

  const handlePinKey = (digit: string) => {
    if (pinInput.length >= 4) return;
    const next = pinInput + digit;
    setPinInput(next);
    setPinError(false);
    setPinErrorMsg('');

    if (next.length === 4) {
      submitPinCandidate(next);
    }
  };

  // Support keyboard digits and block Escape dismissal while countdown is active
  useEffect(() => {
    if (!isCountdownActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPinError(true);
        setPinErrorMsg('4-digit PIN required to disarm');
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handlePinKey(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setPinInput((p) => p.slice(0, -1));
        setPinError(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCountdownActive, pinInput, effectiveSafePin, duressPin]);

  if (!isCountdownActive) return null;

  return (
    <AnimatePresence>
      <motion.div
        id="forced-countdown-overlay-container"
        data-testid="forced-countdown-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100000] bg-slate-950/98 backdrop-blur-xl flex flex-col items-center justify-between p-4 sm:p-6 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] text-center select-none overflow-y-auto"
        style={{ touchAction: 'manipulation' }}
      >
        <div className="absolute inset-0 bg-radial-at-c from-red-600/20 via-transparent to-transparent pointer-events-none" />
        <div className="absolute inset-0 digital-grid opacity-20 pointer-events-none" />

        {/* Header */}
        <div className="w-full max-w-md flex items-center justify-between z-10 shrink-0">
          <div className="flex items-center gap-2 px-3 py-1.5 bg-red-950/60 border border-red-500/40 rounded-full">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-[10px] uppercase font-bold text-red-300 tracking-wider font-mono">
              Critical SOS Countdown
            </span>
          </div>

          <button
            id="forced-overlay-mute-toggle"
            type="button"
            onClick={() => setSilenceAlerts(!silenceAlerts)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center bg-slate-900/80 hover:bg-slate-800 border border-slate-700 rounded-full transition-colors cursor-pointer"
            title="Mute siren feedback"
            aria-label={silenceAlerts ? 'Unmute siren' : 'Mute siren'}
          >
            {silenceAlerts ? (
              <VolumeX className="w-4 h-4 text-slate-400" />
            ) : (
              <Volume2 className="w-4 h-4 text-red-400 animate-bounce" />
            )}
          </button>
        </div>

        {/* Central Countdown + Mandatory 4-Digit PIN Keypad */}
        <div className="flex flex-col items-center justify-center gap-3.5 z-10 my-auto py-2 w-full max-w-md">
          <div className="relative w-32 h-32 sm:w-36 sm:h-36 flex items-center justify-center">
            <motion.div
              animate={{ scale: [1, 1.22, 1], opacity: [0.45, 0.1, 0.45] }}
              transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute inset-0 rounded-full bg-red-500/15 border border-red-500/35 blur-sm"
            />
            <div className="absolute inset-2 rounded-full bg-red-950/55 border-2 border-red-500/75 shadow-[0_0_32px_rgba(239,68,68,0.35)] flex flex-col items-center justify-center">
              <span className="text-5xl sm:text-6xl font-black font-mono tabular-nums text-white leading-none tracking-tight">
                {panicCountdown}
              </span>
              <span className="text-[9px] font-mono font-bold tracking-[0.18em] text-red-200 mt-1 uppercase">
                SECONDS
              </span>
            </div>
          </div>

          <div className="text-center space-y-0.5">
            <h2 className="text-sm sm:text-base font-extrabold text-white uppercase tracking-wide font-mono">
              Enter 4-Digit PIN to Disarm
            </h2>
            <p className="text-[11px] text-slate-400 leading-snug px-2">
              Broadcasting GPS, SMS, call &amp; responder alerts in{' '}
              <span className="font-mono text-red-400 font-bold tabular-nums">{panicCountdown}s</span>.
              {!hasCustomSafePin && (
                <span className="block text-[10px] text-amber-400/90 mt-0.5">
                  Default Safe PIN: 0000 (set a custom PIN in Security &amp; PIN)
                </span>
              )}
            </p>
          </div>

          {/* Always-On Mandatory 4-Digit PIN & Duress PIN Keypad */}
          <div className="w-full max-w-[310px] bg-slate-900/92 border border-slate-700/80 rounded-2xl p-3.5 space-y-3 z-20 shadow-2xl">
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="flex items-center gap-1.5 uppercase font-bold text-slate-200">
                <Lock className="w-3.5 h-3.5 text-amber-400" /> PIN Verification Required
              </span>
              {pinErrorMsg ? (
                <span className="text-red-400 font-bold">{pinErrorMsg}</span>
              ) : (
                <span className="text-slate-500">Safe / Duress</span>
              )}
            </div>

            <div className={`flex justify-center gap-3 ${pinError ? 'animate-bounce' : ''}`}>
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`w-11 h-12 rounded-xl border-2 flex items-center justify-center text-xl font-mono font-bold transition-all ${
                    pinError
                      ? 'bg-red-500/20 border-red-500 text-red-400'
                      : pinInput.length > idx
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.25)]'
                      : 'bg-slate-950 border-slate-700 text-slate-600'
                  }`}
                >
                  {pinInput.length > idx ? '●' : '·'}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLR', '0', 'DEL'].map((key) =>
                key === 'CLR' ? (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setPinInput('');
                      setPinError(false);
                      setPinErrorMsg('');
                    }}
                    className="min-h-[50px] rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono font-bold text-slate-400 hover:bg-slate-800 active:scale-95 transition-all cursor-pointer"
                  >
                    CLR
                  </button>
                ) : key === 'DEL' ? (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setPinInput((p) => p.slice(0, -1));
                      setPinError(false);
                    }}
                    className="min-h-[50px] rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono font-bold text-slate-300 hover:bg-slate-800 active:scale-95 transition-all cursor-pointer"
                  >
                    DEL
                  </button>
                ) : (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handlePinKey(key)}
                    className="min-h-[50px] rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700/80 text-xl font-mono font-bold text-white active:scale-95 active:bg-red-600 transition-all cursor-pointer"
                  >
                    {key}
                  </button>
                )
              )}
            </div>
          </div>
        </div>

        {/* Bottom Direct Preset Escalation Routes + GPS Telemetry */}
        <div className="w-full max-w-md space-y-2.5 z-10 shrink-0 pt-1">
          <div className="space-y-1.5">
            <span className="text-[9px] font-mono font-bold text-slate-400 uppercase tracking-widest block text-center">
              Direct Preset Escalation Routes
            </span>
            <div className="grid grid-cols-1 gap-1.5 text-left max-h-[168px] overflow-y-auto pr-1">
              {(
                currentUser?.customPresets && currentUser.customPresets.length > 0
                  ? currentUser.customPresets
                  : [
                      { id: 'preset-hijack', name: 'Car Accident / Hijacked', icon: '🚗', route: 'Default Routing' },
                      { id: 'preset-clockin', name: 'Clock-in Time Check-In', icon: '⏱️', route: 'Supervisor' },
                      { id: 'preset-security', name: 'Security / Command Room Link', icon: '🏢', route: 'Control Room' },
                      { id: 'preset-medical', name: 'Medical / Trauma Emergency', icon: '🩺', route: 'Medical Dispatch' },
                      { id: 'preset-suspicious', name: 'Suspicious Patrol Escort', icon: '🐕', route: 'Community Watch' },
                    ]
              ).map((preset: any) => (
                <button
                  key={preset.id}
                  type="button"
                  id={preset.id}
                  onClick={() => {
                    useAppStore.setState({ panicCountdown: null });
                    useAppStore
                      .getState()
                      .addAuditLog(
                        'DISPATCH',
                        'SEVERE',
                        'Preset Triggered: ' + preset.name,
                        `Immediate route to ${preset.route} initiated.`
                      );
                    useAppStore
                      .getState()
                      .triggerPanic(`${preset.name}: Emergency routing to ${preset.route}`, true);
                  }}
                  className="min-h-[44px] px-3 py-2 bg-slate-900/85 hover:bg-slate-800 border border-slate-800 hover:border-red-500/40 rounded-xl flex items-center justify-between gap-3 text-left transition-all group cursor-pointer"
                >
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="text-[11px] font-bold text-slate-200 font-mono group-hover:text-white transition-colors truncate">
                      {preset.icon ? `${preset.icon} ` : ''}
                      {preset.name}
                    </div>
                    <div className="text-[9px] font-mono text-slate-400 truncate">
                      Route: {preset.route}
                    </div>
                  </div>
                  <span className="text-[9px] font-mono font-bold uppercase text-red-400 shrink-0">
                    Send Now
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="p-2.5 bg-slate-900/85 border border-slate-800 rounded-xl flex items-center justify-between gap-2 text-left">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="text-[11px] font-bold text-slate-300 font-mono truncate">
                {userLocation ? `${userLocation.lat.toFixed(5)}, ${userLocation.lng.toFixed(5)}` : 'Acquiring GPS lock...'}
              </span>
            </div>
            <span className="text-[9px] text-amber-400 font-mono font-bold uppercase shrink-0">Lock-Screen Guard</span>
          </div>

          <div className="flex items-center gap-1.5 text-[10px] text-slate-500 justify-center">
            <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
            <span>Forced front-display countdown active across all screens.</span>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
};
