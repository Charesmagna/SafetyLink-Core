import React, { useState } from 'react';
import { ArrowRight, Building2, Eye, EyeOff, Lock, Mail, Phone, User } from 'lucide-react';
import { useAppStore } from '../utils/store';
import { SLShieldLogo } from '../components/SLShieldLogo';

interface LiteAuthScreenProps {
  onSwitchToCore?: () => void;
  isStandaloneLite?: boolean;
}

export const LiteAuthScreen: React.FC<LiteAuthScreenProps> = ({
  onSwitchToCore,
  isStandaloneLite = false,
}) => {
  const { login, registerUser, signInWithGoogle, addToast } = useAppStore();

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [orgCode, setOrgCode] = useState('');
  const [showOrgInput, setShowOrgInput] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanId = identifier.trim();
    const rawPass = password;

    if (!cleanId) {
      setErrorMsg('Please enter your email or username.');
      return;
    }
    if (rawPass.length < 4) {
      setErrorMsg('Please enter your password.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signin') {
        const res = await login(cleanId, rawPass, orgCode.trim());
        if (!res.success) {
          setErrorMsg(res.error || 'Could not sign in. Please verify your details.');
        } else if (res.role === 'ADMIN' || res.role === 'ORG') {
          if (onSwitchToCore) {
            onSwitchToCore();
          } else if (isStandaloneLite) {
            setErrorMsg('Super Admin and Organization consoles are available in SafetyLink Core.');
          }
        }
      } else {
        if (!fullName.trim()) {
          setErrorMsg('Please enter your full name.');
          setBusy(false);
          return;
        }
        if (!phone.trim()) {
          setErrorMsg('Please enter your mobile number for emergency dispatch.');
          setBusy(false);
          return;
        }
        const username = cleanId.includes('@') ? cleanId.split('@')[0] : cleanId;
        const email = cleanId.includes('@') ? cleanId : `${cleanId}@safetylink.online`;
        const res = await registerUser({
          username,
          fullName: fullName.trim(),
          email,
          phone: phone.trim(),
          orgCode: orgCode.trim() || 'INDIVIDUAL',
          password: rawPass,
          autoLogin: true,
        });
        if (!res.success) {
          setErrorMsg(res.error || 'Registration failed. Please try again.');
        } else {
          addToast('Welcome to SafetyLink Lite. Your emergency shield is active.', 'success');
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Connection issue. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await signInWithGoogle();
      if (!res.success) {
        setErrorMsg('Google sign-in was cancelled or unavailable.');
      }
    } catch {
      setErrorMsg('Google sign-in unavailable right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoAccess = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await login('demo', 'demo', '', true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#020617] text-slate-100 flex flex-col justify-between px-6 py-8 pt-[calc(2rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))] relative overflow-hidden">
      {/* Subtle architectural depth glow */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(16,185,129,0.08),transparent_52%)]" />

      {/* Top Brand Bar */}
      <div className="relative z-10 w-full max-w-sm mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <SLShieldLogo className="w-8 h-8 shrink-0" />
          <div className="flex items-baseline gap-1.5">
            <span className="text-sm font-semibold tracking-tight text-white">SafetyLink</span>
            <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-emerald-400">
              Lite
            </span>
          </div>
        </div>
        {!isStandaloneLite && onSwitchToCore && (
          <button
            type="button"
            onClick={onSwitchToCore}
            className="text-xs text-slate-400 hover:text-white transition-colors py-1.5 px-2.5 rounded-lg border border-white/[0.08] cursor-pointer"
          >
            Full App
          </button>
        )}
      </div>

      {/* Main Centered Form */}
      <div className="relative z-10 w-full max-w-sm mx-auto my-auto py-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            {mode === 'signin' ? 'Welcome back' : 'Create your safety profile'}
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            {mode === 'signin'
              ? 'Fast, quiet emergency protection — ready in one hold.'
              : 'Set up your emergency profile and trusted circle in under a minute.'}
          </p>
        </div>

        {/* Clean Segmented Switch */}
        <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-900/90 border border-white/[0.08]">
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setErrorMsg(null);
            }}
            className={`min-h-[40px] rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              mode === 'signin'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setErrorMsg(null);
            }}
            className={`min-h-[40px] rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              mode === 'signup'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'signup' && (
            <>
              <div className="relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoComplete="name"
                  placeholder="Full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-slate-900/70 border border-white/[0.09] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/70 transition-colors"
                />
              </div>

              <div className="relative">
                <Phone className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="tel"
                  autoComplete="tel"
                  placeholder="Mobile number (e.g. +27...)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-slate-900/70 border border-white/[0.09] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/70 transition-colors"
                />
              </div>
            </>
          )}

          <div className="relative">
            <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              autoComplete="username"
              placeholder={mode === 'signin' ? 'Email or username' : 'Email address'}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-slate-900/70 border border-white/[0.09] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/70 transition-colors"
            />
          </div>

          <div className="relative">
            <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[48px] pl-10 pr-11 rounded-xl bg-slate-900/70 border border-white/[0.09] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/70 transition-colors"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-white cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          {/* Optional Organization Code */}
          {!showOrgInput ? (
            <button
              type="button"
              onClick={() => setShowOrgInput(true)}
              className="text-xs text-slate-400 hover:text-emerald-400 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Have an organization or estate code?</span>
            </button>
          ) : (
            <div className="relative">
              <Building2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Organization code (optional)"
                value={orgCode}
                onChange={(e) => setOrgCode(e.target.value.toUpperCase())}
                className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-slate-900/70 border border-white/[0.09] text-sm font-mono uppercase text-white placeholder:text-slate-500 placeholder:normal-case placeholder:font-sans focus:outline-none focus:border-emerald-400/70 transition-colors"
              />
            </div>
          )}

          {errorMsg && (
            <p className="text-xs text-red-400 bg-red-950/40 border border-red-500/30 rounded-xl px-3.5 py-2.5">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[50px] rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
          >
            <span>{busy ? 'Please wait...' : mode === 'signin' ? 'Sign In' : 'Activate Shield'}</span>
            {!busy && <ArrowRight className="w-4 h-4" />}
          </button>
        </form>

        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-white/[0.08]" />
          <span className="text-[11px] text-slate-500">or</span>
          <div className="h-px flex-1 bg-white/[0.08]" />
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleGoogleSignIn}
            className="w-full min-h-[46px] rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
          >
            Continue with Google
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleDemoAccess}
            className="w-full min-h-[40px] rounded-xl text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
          >
            Preview with Demo Profile
          </button>
        </div>
      </div>

      {/* Calm Footer */}
      <div className="relative z-10 w-full max-w-sm mx-auto text-center">
        <p className="text-[11px] text-slate-500">
          Direct SOS · Offline Please Call Me · PIN-Protected Disarm
        </p>
      </div>
    </div>
  );
};
