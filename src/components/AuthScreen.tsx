import React, { useState, useEffect } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { useAppStore } from '../utils/store';
import { LogoSetPart } from './LogoSetPart';
import { PricingModal } from './PricingModal';
import { CinematicClosingLogo } from './CinematicClosingLogo';
import { VoiceAccessibilityAssistant } from './VoiceAccessibilityAssistant';
import { PopiaLegalModal } from './PopiaLegalModal';
import { motion, AnimatePresence } from 'motion/react';
import { ASSETS } from '../utils/cloudinary';
import { generateOrganizationCode } from '../utils/orgCode';

const slide1 = ASSETS.logo;
const slide2 = ASSETS.logo;
const slide3 = ASSETS.promoGraphic;
const slide4 = ASSETS.logo;
const slide5 = ASSETS.logo;
const newBg1 = ASSETS.promoGraphic;
const newLogo1 = ASSETS.logo;

export const AuthScreen: React.FC<{ onBackToSite?: () => void; initialView?: 'LOGIN' | 'REGISTER_ORG' }> = ({ onBackToSite, initialView }) => {
  const { 
    login, 
    signInWithGoogle,
    registerUser, 
    registerOrganization,
    rememberedOrgs,
    generateReferralCode,
    applyReferralCode,
    demoMode,
    toggleDemoMode,
    globalTheme,
    setGlobalTheme,
  } = useAppStore();
  const [view, setView] = useState<'LOGIN' | 'REGISTER_USER' | 'REGISTER_ORG' | 'POST_REGISTER_DECISION'>(initialView as any || 'LOGIN');
  const [registeredUsername, setRegisteredUsername] = useState('');
  const [registeredPassword, setRegisteredPassword] = useState('');

  // Background slideshow logic
  const authSlides = [newBg1, newLogo1, slide5, slide4, slide3, slide1, slide2];
  const [, setCurrentSlide] = useState(0);


  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % authSlides.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [authSlides.length]);

  // Login States
  const [loginUsername, setLoginUsername] = useState('');
  const [loginOrgCode, setLoginOrgCode] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [showAdminBootstrap, setShowAdminBootstrap] = useState(false);
  const [bootstrapPassword, setBootstrapPassword] = useState('');
  const [bootstrapBusy, setBootstrapBusy] = useState(false);
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [showPopia, setShowPopia] = useState(false);
  const [showReferralInput, setShowReferralInput] = useState(false);
  const [loginReferralCode, setLoginReferralCode] = useState(() => {
    return localStorage.getItem('sl_pending_referral') || '';
  });
  
  useEffect(() => {
    if (localStorage.getItem('sl_pending_referral')) {
      setShowReferralInput(true);
    }
  }, []);
  const [referralApplied, setReferralApplied] = useState(false);

  // User Register States
  const [userUsername, setUserUsername] = useState('');
  const [userRole, setUserRole] = useState<import('../types').UserRole>('Community Member');
  const [userOrgCode, setUserOrgCode] = useState('');
  const [userPassword, setUserPassword] = useState('');
  const [hasMoya, setHasMoya] = useState(false);
  
  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).Capacitor) {
      import('@capacitor/app').then(({ App }) => {
        if ((App as any).canOpenUrl) {
           (App as any).canOpenUrl({ url: 'moya://' }).then((res: any) => setHasMoya(res.value)).catch(() => setHasMoya(false));
        }
      });
    }
  }, []);
  const [userFullName, setUserFullName] = useState('');
  const [userPhone, setUserPhone] = useState('');
  const [userWhatsapp, setUserWhatsapp] = useState('');
  const [userAvatar, setUserAvatar] = useState('');
  const [isDraggingAvatar, setIsDraggingAvatar] = useState(false);
  const [userEmail, setUserEmail] = useState('');
  const [userPinInput, setUserPinInput] = useState('');
  const [userDuressPinInput, setUserDuressPinInput] = useState('');
  const [userSuccessMsg, setUserSuccessMsg] = useState('');
  const [userError, setUserError] = useState('');

  // Org Register States
  const [orgName, setOrgName] = useState('');
  const [orgContactName, setOrgContactName] = useState('');
  const [orgEmail, setOrgEmail] = useState('');
  const [orgPassword, setOrgPassword] = useState('');
  const [showIdApplication, setShowIdApplication] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [showClosingLogo, setShowClosingLogo] = useState(false);
  const [showVoiceAssistant, setShowVoiceAssistant] = useState(false);
  const [showPricing, setShowPricing] = useState(false);

  useEffect(() => {
    let listener: any = null;
    const setupListener = async () => {
      try {
        listener = await CapacitorApp.addListener('backButton', () => {
          if (showIdApplication) {
            setShowIdApplication(false);
          } else {
            setShowExitConfirm(true);
          }
        });
      } catch (e) {
        console.log("Capacitor backButton listener not supported on this platform", e);
      }
    };
    setupListener();
    return () => {
      if (listener) {
        listener.remove();
      }
    };
  }, [showIdApplication]);

  const [generatedOrgId, setGeneratedOrgId] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [orgError, setOrgError] = useState('');
  const [orgSuccessMsg, setOrgSuccessMsg] = useState('');
  const [generatedReferralCode, setGeneratedReferralCode] = useState('');
  const [showReferralSection, setShowReferralSection] = useState(false);

  const handleLoginSubmit = async (e: React.FormEvent, skipPasswordCheck = false) => {
    if (e?.preventDefault) e.preventDefault();
    if (isSubmittingAuth) return;
    setLoginError('');
    setShowAdminBootstrap(false);

    const cleanUsername = loginUsername.trim();
    // Preserve saved/long password characters verbatim without trimming
    const rawPassword = loginPassword;
    const cleanOrg = loginOrgCode.trim();

    if (!cleanUsername && !cleanOrg) {
      setLoginError('Please enter a username, email, or organization mesh code.');
      return;
    }

    setIsSubmittingAuth(true);
    try {
      const res = await login(cleanUsername || cleanOrg, skipPasswordCheck ? '' : rawPassword, cleanOrg, skipPasswordCheck);
      if (!res.success) {
        setLoginError(res.error || 'Invalid credentials or code combination.');
        if (res.role === 'ADMIN' && res.needsBootstrap) {
          setShowAdminBootstrap(true);
          setBootstrapPassword(rawPassword);
        }
      } else if (loginReferralCode.trim() && !referralApplied) {
        const { users } = useAppStore.getState();
        const user = users.find(u => u.username.toLowerCase() === cleanUsername.toLowerCase());
        if (user && !user.referredByCode) {
          applyReferralCode(loginReferralCode.trim(), user.id);
          setReferralApplied(true);
          localStorage.removeItem('sl_pending_referral');
        }
      }
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleClaimPreviewAdmin = async () => {
    if (bootstrapBusy) return;
    if (bootstrapPassword.length < 8) {
      setLoginError('Choose an administrator password with at least 8 characters.');
      return;
    }
    setBootstrapBusy(true);
    setLoginError('');
    try {
      const resp = await fetch('/api/admin/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: bootstrapPassword }),
      });
      const data = await resp.json().catch(() => ({} as any));
      if (!resp.ok || !data?.token) {
        setLoginError(data?.error || 'Could not claim preview Super Admin passcode.');
        return;
      }
      useAppStore.setState({
        currentUser: null,
        currentOrg: null,
        superAdminActive: true,
        token: data.token,
        localAdminToken: data.localToken || data.token,
      });
      setShowAdminBootstrap(false);
      setTimeout(() => useAppStore.getState().fetchSuperAdminData(), 50);
    } catch {
      setLoginError('Unable to reach preview server to claim Super Admin access.');
    } finally {
      setBootstrapBusy(false);
    }
  };

  const handleUserRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingAuth) return;
    setUserError('');
    setUserSuccessMsg('');

    if (!userUsername.trim() || !userEmail.trim()) {
      setUserError('Username and Email are required.');
      return;
    }

    if (!/^\d{4}$/.test(userPinInput.trim())) {
      setUserError('Please set a mandatory 4-digit Safety PIN (digits 0–9) to disarm emergencies.');
      return;
    }
    if (userDuressPinInput.trim() && (!/^\d{4}$/.test(userDuressPinInput.trim()) || userDuressPinInput.trim() === userPinInput.trim())) {
      setUserError('Silent Duress PIN must be 4 digits and different from your primary Safety PIN.');
      return;
    }

    if (!userPassword.trim() || userPassword.trim().length < 4) {
      setUserError('Please set a password of at least 4 characters.');
      return;
    }

    const effectiveFullName = userFullName.trim() || userUsername.trim();
    const effectivePhone = userPhone.trim() || '+27 00 000 0000';
    const effectivePassword = userPassword.trim();
    const effectiveOrgCode = userOrgCode.trim();

    setIsSubmittingAuth(true);
    try {
      const res = await registerUser({
        username: userUsername.trim(),
        password: effectivePassword,
        role: userRole,
        fullName: effectiveFullName,
        phone: effectivePhone,
        whatsapp: userWhatsapp,
        avatarUrl: userAvatar,
        email: userEmail.trim(),
        orgCode: effectiveOrgCode,
        pinCode: userPinInput.trim(),
        duressPin: userDuressPinInput.trim() || undefined,
        autoLogin: true
      });

      if (res.success) {
        setUserSuccessMsg(
          res.provisionalOffline
            ? 'Provisional offline profile created! Sync will complete automatically when online.'
            : 'Profile synced with server! Opening your SafetyLink Console...'
        );
      } else {
        setUserError(res.error || 'Registration failed.');
      }
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleGenerateOrgId = () => {
    if (!orgName || !orgContactName || !orgEmail) {
      setOrgError('Please fill in contact details and name before generating ID.');
      return;
    }
    setOrgError('');
    setIsGenerating(true);

    setTimeout(() => {
      const { organizations } = useAppStore.getState();
      const existingIds = new Set(organizations.map((o) => o.id.toUpperCase()));
      let code = generateOrganizationCode(orgName);
      for (let i = 0; i < 8 && existingIds.has(code); i++) {
        code = generateOrganizationCode(orgName);
      }
      setGeneratedOrgId(code);
      setIsGenerating(false);
    }, 500);
  };

  const handleOrgRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrgError('');
    setOrgSuccessMsg('');

    if (!orgName.trim() || !orgContactName.trim() || !orgEmail.trim()) {
      setOrgError('Please fill in contact details and organization name.');
      return;
    }
    if (!orgPassword.trim() || orgPassword.trim().length < 4) {
      setOrgError('Please set an admin password of at least 4 characters.');
      return;
    }

    const res = await registerOrganization({
      name: orgName.trim(),
      contactName: orgContactName.trim(),
      contactEmail: orgEmail.trim(),
      id: generatedOrgId.trim() || '',
      password: orgPassword
    });

    if (!res || (res as any).error || !res.id) {
      setOrgError((res as any)?.error || 'Failed to register organization. Please try again.');
      return;
    }

    const newOrg = res;
    // registerOrganization() immediately activates and persists the org session into currentOrg + sl_remembered_orgs.
    setOrgSuccessMsg(`Organization provisioned (${newOrg.id}). Opening Commander Deck...`);
  };

  return (
    <div className="flex-1 w-full bg-slate-950 flex flex-col gap-4 items-center justify-start pt-10 pb-32 px-4 sm:px-6 relative overflow-y-auto select-auto scanlines">
      {/* Background Branding & Media */}
      <video 
        autoPlay 
        loop 
        muted 
        playsInline 
        className="fixed inset-0 w-full h-full object-cover opacity-40 z-0 pointer-events-none" 
        src="https://res.cloudinary.com/qcp4fx2v/video/upload/f_auto,q_auto/Now_I_need_the_d_animation_lo.mp4"
        onError={e => (e.currentTarget.style.display = 'none')}
      />
      <div className="fixed inset-0 bg-slate-950/60 z-0 pointer-events-none"></div>
      <img 
        src={ASSETS.logo} 
        className="fixed inset-0 w-full h-full object-contain opacity-[0.03] z-0 pointer-events-none" 
        alt="" 
      />

      {onBackToSite && (
        <button 
          onClick={onBackToSite}
          className="absolute top-4 left-4 z-50 px-4 py-2 bg-slate-900/90 border border-slate-700 text-slate-300 rounded-full font-mono text-xs font-bold uppercase hover:bg-slate-800 transition-colors shadow-lg cursor-pointer"
        >
          ← Back to Website
        </button>
      )}

      {/* Switch to SafetyLink Lite */}
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent('sl-toggle-lite-mode', { detail: true }))}
        className={`absolute top-4 right-16 z-50 px-3.5 py-2 rounded-full border text-xs font-semibold tracking-wide transition-all shadow-lg cursor-pointer flex items-center gap-1.5 ${
          globalTheme === 'dark'
            ? 'bg-slate-900/90 border-emerald-500/30 text-emerald-300 hover:border-emerald-400/60 hover:bg-slate-800'
            : 'bg-white/95 border-emerald-500/40 text-emerald-700 hover:bg-emerald-50'
        }`}
        title="Open SafetyLink Lite"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
        <span>SafetyLink Lite</span>
      </button>

      {/* Top Right Theme Toggle */}
      <button
        onClick={() => setGlobalTheme(globalTheme === 'dark' ? 'light' : 'dark')}
        className={`absolute top-4 right-4 z-50 p-2.5 rounded-full border transition-all shadow-lg cursor-pointer ${
          globalTheme === 'dark'
            ? 'bg-slate-900/90 border-slate-700 text-amber-400 hover:border-amber-500/50 hover:bg-slate-850'
            : 'bg-white/95 border-slate-300 text-indigo-600 hover:border-indigo-400 hover:bg-slate-100'
        }`}
        title={globalTheme === 'dark' ? "Switch to Light Mode" : "Switch to Tactical Dark Mode"}
        aria-label="Toggle theme"
      >
        {globalTheme === 'dark' ? (
          <svg className="w-4 h-4 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="5" />
            <line x1="12" y1="1" x2="12" y2="3" />
            <line x1="12" y1="21" x2="12" y2="23" />
            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
            <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
            <line x1="1" y1="12" x2="3" y2="12" />
            <line x1="21" y1="12" x2="23" y2="12" />
            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
            <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
          </svg>
        ) : (
          <svg className="w-4 h-4 text-indigo-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
        )}
      </button>
      
      {showClosingLogo && <CinematicClosingLogo onComplete={() => CapacitorApp.exitApp()} />}
      {showVoiceAssistant && <VoiceAccessibilityAssistant onClose={() => setShowVoiceAssistant(false)} />}
      <PricingModal isOpen={showPricing} onClose={() => setShowPricing(false)} />
      {showExitConfirm && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[99999] flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-sm w-full text-center space-y-6">
            <div className="w-16 h-16 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center mx-auto">
              <span className="text-2xl">🚪</span>
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-100 uppercase tracking-wider font-mono">Exit SafetyLink?</h2>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setShowExitConfirm(false)} className="flex-1 py-3 rounded-xl border border-slate-700 font-bold uppercase tracking-wider text-xs">
                Cancel
              </button>
              <button onClick={() => { setShowExitConfirm(false); setShowClosingLogo(true); }} className="flex-1 py-3 rounded-xl bg-red-600 font-bold uppercase tracking-wider text-xs shadow-lg shadow-red-500/20">
                Exit App
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Background Slideshow animation */}
      <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden select-none">
        <video
            autoPlay
            muted
            loop
            playsInline
            className="absolute inset-0 w-full h-full object-cover opacity-60 mix-blend-screen"
          >
            <source src="https://res.cloudinary.com/qcp4fx2v/video/upload/f_auto,q_auto/petal_20260727_180314.mp4" type="video/mp4" />
          </video>
        {/* HUD Overlay Scanlines and grid */}
        <div className="absolute inset-0 digital-grid opacity-[0.08]" />
        <div className="absolute inset-0 bg-gradient-to-br from-blue-500/5 via-transparent to-red-500/5 mix-blend-color" />
      </div>

      {/* Background Accents */}
      <div className="absolute top-[-10%] left-[-20%] w-[60%] h-[60%] rounded-full bg-blue-500/10 blur-[130px] pointer-events-none z-0" />
      <div className="absolute bottom-[-10%] right-[-20%] w-[60%] h-[60%] rounded-full bg-red-500/5 blur-[130px] pointer-events-none z-0" />

      <motion.div 
        initial={{ opacity: 0, scale: 0.96, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="w-full max-w-md glass-panel rounded-[2rem] p-7 shadow-2xl relative z-10 overflow-hidden"
      >
        <div className="absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-red-500 via-blue-500 to-emerald-500 neon-glow-blue" />

        {/* Branding Header with Crisp High-Fidelity Still Brand Logo */}
        <div className="text-center mb-5 -mt-1">
          <div className="inline-flex items-center justify-center">
            <LogoSetPart part="main" size={90} rounded="2xl" />
          </div>
        </div>

        {/* Demo Mode Toggle Banner */}
        <div className="mb-5 glass-panel p-4 rounded-2xl border border-slate-700/50 flex items-center justify-between font-mono gap-3">

          <button
            type="button"
            onClick={() => setShowPricing(true)}
            title="View Pricing & Plans"
            className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20 transition-all shrink-0 shadow-[0_0_15px_rgba(16,185,129,0.15)] flex items-center justify-center font-mono text-[9px] font-bold uppercase"
          >
            Plans
          </button>
          <div className="text-left flex-1">
            <span className="text-[9.5px] font-black tracking-wide text-slate-300 block uppercase">Demo Showcase Mode</span>
            <span className="text-[7.5px] text-slate-500 block leading-tight">Instantly populates mock networks and active supervisor nodes.</span>
          </div>
          
          <button
            type="button"
            onClick={() => setShowVoiceAssistant(true)}
            title="Voice Accessibility Setup"
            className="p-2 rounded-xl bg-blue-500/10 text-blue-400 border border-blue-500/30 hover:bg-blue-500/20 transition-all shrink-0 shadow-[0_0_15px_rgba(59,130,246,0.15)] flex items-center justify-center"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
            </svg>
          </button>

          <button
            type="button"
            onClick={toggleDemoMode}
            className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all border shrink-0 ${
              demoMode 
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/30 shadow-md shadow-amber-950/40' 
                : 'bg-slate-950 text-slate-500 border-slate-900 hover:text-slate-300'
            }`}
          >
            {demoMode ? 'ENABLED' : 'DISABLED'}
          </button>
        </div>

        <AnimatePresence mode="wait">
          {/* LOGIN VIEW */}
          {view === 'LOGIN' && (
            <motion.form 
              key="login"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              onSubmit={handleLoginSubmit} 
              className="space-y-4.5 text-left font-mono"
            >
              <div className="border-b border-slate-900 pb-3.5 mb-4">
                <h2 className="text-xs font-black text-slate-100 uppercase tracking-widest font-display">Secure Command Gateway</h2>
                <p className="text-[10px] text-slate-500 mt-0.5">Enter authorized coordinates or administrative key for network access.</p>
              </div>

              {loginError && (
                <div className="p-3.5 bg-red-950/20 border border-red-500/20 rounded-2xl text-red-400 text-xs font-mono leading-relaxed space-y-2.5">
                  <div>⚠️ {loginError}</div>
                  {showAdminBootstrap && (
                    <div className="pt-2.5 border-t border-red-500/20 space-y-2 text-slate-300 font-sans">
                      <p className="text-[11px] leading-relaxed text-amber-200">
                        Preview server Super Admin password is not set yet. You can claim your password once for this preview instance (hashed securely on the server, overridden if <code className="font-mono text-amber-300">ADMIN_PASSWORD</code> is set in Secrets).
                      </p>
                      <button
                        type="button"
                        disabled={bootstrapBusy || bootstrapPassword.length < 8}
                        onClick={handleClaimPreviewAdmin}
                        className="w-full py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition-colors cursor-pointer"
                      >
                        {bootstrapBusy ? 'Claiming Super Admin...' : 'Claim Entered Password for Preview Super Admin'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col">
                <label className="text-[9px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Email / Username</label>
                <input
                  type="text"
                  name="username"
                  autoComplete="username"
                  value={loginUsername}
                  onChange={e => setLoginUsername(e.target.value)}
                  placeholder="e.g. thabo_m or user@gmail.com (optional if Org Code filled)"
                  className="bg-slate-950 border border-slate-900 rounded-2xl p-3.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/10 font-mono transition-all"
                />
              </div>

              <div className="flex flex-col">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Organizational Mesh Code</label>
                  <span className="text-[8px] font-mono text-cyan-400 bg-cyan-950/40 border border-cyan-800/40 px-1.5 py-0.5 rounded">e.g. SL-ORG-001 / SL-DEEPSOUTH-002</span>
                </div>
                <input
                  type="text"
                  name="orgCode"
                  autoComplete="off"
                  value={loginOrgCode}
                  onChange={e => setLoginOrgCode(e.target.value.toUpperCase())}
                  placeholder="e.g. SL-ORG-001 or SL-DEEPSOUTH-002"
                  className="bg-slate-950 border border-slate-900 rounded-2xl p-3.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/10 font-mono transition-all uppercase"
                />
                {rememberedOrgs && rememberedOrgs.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <span className="text-[8px] text-slate-500 uppercase tracking-wider self-center mr-1">Remembered Orgs:</span>
                    {rememberedOrgs.slice(0, 4).map((ro) => (
                      <button
                        key={ro.id}
                        type="button"
                        onClick={() => {
                          setLoginOrgCode(ro.id);
                          if (!loginUsername.trim() && ro.contactEmail && !ro.contactEmail.endsWith('@safetylink.app')) {
                            setLoginUsername(ro.contactEmail);
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-500/25 text-emerald-300 text-[9px] font-mono font-bold transition-colors cursor-pointer"
                        title={`${ro.name} (${ro.id})`}
                      >
                        {ro.name} · {ro.id}
                      </button>
                    ))}
                  </div>
                )}
                <span className="text-[9px] text-slate-500 mt-1 pl-1">Format: SL-&lt;COMPANY&gt;-001. Leave blank for standalone personal profile mode.</span>
              </div>
              <div className="flex flex-col mt-2">
                <label className="text-[9px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Password</label>
                <div className="relative">
                  <input
                    type={showLoginPassword ? 'text' : 'password'}
                    name="password"
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={e => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-950 border border-slate-900 rounded-2xl p-3.5 pr-16 text-xs text-slate-100 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/10 font-mono transition-all"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 px-2 py-1 text-[9px] font-mono font-bold uppercase tracking-wider text-slate-400 hover:text-slate-100 transition-colors"
                    aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                  >
                    {showLoginPassword ? 'HIDE' : 'SHOW'}
                  </button>
                </div>
              </div>

              {/* REFERRAL CODE — collapsible */}
              <div className="glass-panel rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowReferralInput(v => !v)}
                  className="w-full flex justify-between items-center px-4 py-3 text-[10px] font-mono font-bold text-slate-400 tracking-wider uppercase hover:text-slate-200 transition-colors"
                >
                  <span>🎟️ Have a Referral Code?</span>
                  <span className="text-sm">{showReferralInput ? '▲' : '▼'}</span>
                </button>
                {showReferralInput && (
                  <div className="px-4 pb-4 pt-1 border-t border-slate-900 space-y-2 animate-fadeIn">
                    <p className="text-[9px] text-slate-500 leading-relaxed">Enter the referral code given to you by your agent or organization.</p>
                    <input
                      type="text"
                      value={loginReferralCode}
                      onChange={e => setLoginReferralCode(e.target.value.toUpperCase())}
                      placeholder="e.g. REF-SLORG-AB12C"
                      className="w-full bg-slate-950 border border-slate-900 rounded-xl p-3 text-xs text-amber-300 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/10 font-mono tracking-widest transition-all"
                    />
                    {referralApplied && (
                      <p className="text-[9px] text-emerald-400 font-mono">✓ Referral code applied.</p>
                    )}
                  </div>
                )}
              </div>



              {/* DEMO MODE QUICK LOGIN CHANNELS (Excluding Super Admin) */}
              {demoMode && (
                <div className="glass-panel rounded-2.5xl p-4.5 space-y-3 animate-fadeIn">
                  <div className="flex items-center justify-between border-b border-slate-900 pb-2">
                    <span className="text-[8.5px] font-black tracking-widest text-amber-400 uppercase">Exemplary Live Demo Profiles</span>
                    <span className="text-[7.5px] font-mono text-slate-500 uppercase">Excludes Admin</span>
                  </div>
                  <p className="text-[8.5px] text-slate-400 leading-normal mb-1">
                    Select a simulated role to automatically configure the console telemetry and log in directly:
                  </p>
                  
                  <div className="grid grid-cols-1 gap-2.5 max-h-[250px] overflow-y-auto pr-2 custom-scrollbar">
                    {[
                      {
                        name: 'Security Commander',
                        role: 'Organization Deck (ORG)',
                        username: 'commander_wits',
                        orgCode: 'SL-WITS-4829',
                        badge: 'Campus Security',
                        icon: '🏫',
                        color: 'hover:bg-emerald-500/5 hover:border-emerald-500/30 text-emerald-400 border-emerald-500/10 bg-emerald-500/2'
                      },
                      {
                        name: 'City Patrol Dispatcher',
                        role: 'Organization Deck (ORG)',
                        username: 'chief_patrol',
                        orgCode: 'SL-CITY-2810',
                        badge: 'Armed Response',
                        icon: '🚓',
                        color: 'hover:bg-red-500/5 hover:border-red-500/30 text-red-400 border-red-500/10 bg-red-500/2'
                      },
                      {
                        name: 'Tshilidzi Mukwevho (Wits)',
                        role: 'Safety Hub (USER)',
                        username: 'thabo_m',
                        orgCode: 'SL-WITS-4829',
                        badge: 'Bound Student',
                        icon: '👤',
                        color: 'hover:bg-blue-500/5 hover:border-blue-500/30 text-blue-400 border-blue-500/10 bg-blue-500/2'
                      },
                      {
                        name: 'Lerato Khumalo (Private)',
                        role: 'Safety Hub (USER)',
                        username: 'lerato_k',
                        orgCode: '',
                        badge: 'Independent Client',
                        icon: '🏡',
                        color: 'hover:bg-purple-500/5 hover:border-purple-500/30 text-purple-400 border-purple-500/10 bg-purple-500/2'
                      }
                    ].map((p, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={async () => {
                          setLoginUsername(p.username);
                          setLoginOrgCode(p.orgCode);
                          setLoginPassword('');
                          setLoginError('');
                          
                          // Directly authenticate with the store using the demo profile credentials
                          const res = await login(p.username, '', p.orgCode, true);
                          if (!res.success) {
                            setLoginError(res.error || 'Invalid credentials.');
                          }
                        }}
                        className={`w-full text-left p-3 rounded-2xl border flex items-start gap-3 transition-all ${p.color}`}
                      >
                        <span className="text-base pt-0.5">{p.icon}</span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10px] font-black tracking-wide truncate text-slate-200 block">
                              {p.name}
                            </span>
                            <span className="text-[7.5px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-850 uppercase shrink-0">
                              {p.badge}
                            </span>
                          </div>
                          <span className="text-[8.5px] text-slate-400 block mt-0.5">
                            Role: {p.role}
                          </span>
                          <span className="text-[7.5px] text-slate-500 font-mono block mt-1">
                            Callsign: <strong className="text-slate-300">{p.username}</strong> {p.orgCode && <>· Mesh: <strong className="text-slate-300">{p.orgCode}</strong></>}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

               <button
                type="submit"
                disabled={isSubmittingAuth || isGoogleLoading}
                className="w-full py-3.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 border border-blue-500/20 transition-all text-white text-xs font-bold rounded-2xl uppercase tracking-widest shadow-lg shadow-blue-950 font-mono"
              >
                {isSubmittingAuth ? 'Verifying Credentials...' : 'Sign In to Console'}
              </button>

              <div className="relative flex py-2 items-center">
                <div className="flex-grow border-t border-slate-900"></div>
                <span className="flex-shrink-0 mx-4 text-slate-500 text-[10px] font-mono uppercase tracking-wider">Or</span>
                <div className="flex-grow border-t border-slate-900"></div>
              </div>

              <button
                type="button"
                disabled={isGoogleLoading || isSubmittingAuth}
                onClick={async () => {
                  setLoginError('');
                  setIsGoogleLoading(true);
                  try {
                    const res = await signInWithGoogle();
                    if (!res.success) {
                      if (res.error?.includes('missing initial state') || res.error?.includes('sessionStorage') || res.error?.includes('cross-origin')) {
                        setLoginError('Iframe Error: Browser blocked Google Sign-In. Please open the app in a new tab (top right icon) to use Google Sign-In.');
                      } else {
                        setLoginError(res.error || 'Google Sign-In failed.');
                      }
                    }
                  } finally {
                    setIsGoogleLoading(false);
                  }
                }}
                className="w-full py-3.5 px-4 bg-white hover:bg-gray-100 disabled:opacity-60 transition-all text-slate-900 text-xs font-bold rounded-2xl uppercase tracking-widest shadow-lg flex items-center justify-center gap-3 font-mono"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                  <path d="M1 1h22v22H1z" fill="none"/>
                </svg>
                {isGoogleLoading ? 'Connecting Google...' : 'Sign In with Google'}
              </button>

              <div className="flex justify-between text-[10px] pt-4 border-t border-slate-900 font-mono font-bold uppercase tracking-wider">
                <button
                  type="button"
                  onClick={() => setView('REGISTER_USER')}
                  className="text-slate-400 hover:text-blue-400 transition-colors"
                >
                  Create User / Responder
                </button>
                <button
                  type="button"
                  onClick={() => setView('REGISTER_ORG')}
                  className="text-slate-400 hover:text-emerald-400 transition-colors"
                >
                  Register Organization
                </button>
              </div>
            </motion.form>
          )}

          {/* REGISTER ORDINARY USER */}
          {view === 'REGISTER_USER' && (
            <motion.form 
              key="register_user"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              onSubmit={handleUserRegister} 
              className="space-y-4 text-left font-mono"
            >
              <div className="border-b border-slate-900 pb-3.5 mb-2">
                <h2 className="text-xs font-black text-blue-400 uppercase tracking-widest font-display">Establish Responder Profile</h2>
                <p className="text-[10px] text-slate-500 mt-0.5">Register telemetry and hardware coordinates to the secure database.</p>
              </div>

              {userError && (
                <div className="p-3.5 bg-red-950/20 border border-red-500/20 rounded-2xl text-red-400 text-xs font-mono">
                  {userError}
                </div>
              )}

              {userSuccessMsg && (
                <div className="p-3.5 bg-emerald-950/20 border border-emerald-500/20 rounded-2xl text-emerald-400 text-xs font-mono">
                  ✓ {userSuccessMsg}
                </div>
              )}

              {/* Avatar Section */}
              <div className="space-y-2">
                <label className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Profile Identity Vector</label>
                
                <div className="flex flex-col sm:flex-row items-center gap-4 p-3.5 bg-slate-950/40 rounded-2xl border border-slate-900">
                  <div className="relative w-12 h-12 rounded-xl bg-slate-950 border border-slate-900 flex items-center justify-center overflow-hidden shrink-0">
                    {userAvatar ? (
                      <img src={userAvatar} alt="Vector" className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-lg">👤</span>
                    )}
                    {userAvatar && (
                      <button
                        type="button"
                        onClick={() => setUserAvatar('')}
                        className="absolute inset-0 bg-slate-950/90 flex items-center justify-center text-[8px] font-black text-red-500 transition-opacity"
                      >
                        RESET
                      </button>
                    )}
                  </div>

                  <div className="flex-1 w-full text-center sm:text-left space-y-1.5">
                    <div
                      onDragOver={(e) => { e.preventDefault(); setIsDraggingAvatar(true); }}
                      onDragLeave={() => setIsDraggingAvatar(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingAvatar(false);
                        const file = e.dataTransfer.files?.[0];
                        if (file) {
                          const reader = new FileReader();
                          reader.onloadend = () => setUserAvatar(reader.result as string);
                          reader.readAsDataURL(file);
                        }
                      }}
                      className={`border border-dashed p-2.5 rounded-xl transition-all cursor-pointer text-center ${
                        isDraggingAvatar ? 'border-purple-500 bg-purple-500/10' : 'border-slate-900 hover:border-slate-800 hover:bg-slate-950/30'
                      }`}
                    >
                      <label className="cursor-pointer block">
                        <span className="text-[9px] text-slate-400 font-mono">
                          Drag & Drop or <span className="text-blue-400 font-bold hover:underline">Browse Image</span>
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              const reader = new FileReader();
                              reader.onloadend = () => setUserAvatar(reader.result as string);
                              reader.readAsDataURL(file);
                            }
                          }}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                </div>

                {/* Quick Presets */}
                {demoMode && (
                  <div className="space-y-1">
                    <span className="text-[8px] text-slate-500 uppercase tracking-widest block font-bold">Or select identity role:</span>
                    <div className="flex gap-1.5">
                      {[
                        { emoji: '🛡️', bg: 'bg-purple-900/30 border-purple-500/30' },
                        { emoji: '🚨', bg: 'bg-red-900/30 border-red-500/30' },
                        { emoji: '⚡', bg: 'bg-amber-900/30 border-amber-500/30' },
                        { emoji: '🛰️', bg: 'bg-blue-900/30 border-blue-500/30' },
                        { emoji: '❇️', bg: 'bg-emerald-900/30 border-emerald-500/30' }
                      ].map((preset, idx) => {
                        const selectPreset = () => {
                          const svgString = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100%" height="100%" fill="#0f172a"/><circle cx="50" cy="50" r="40" fill="#1e293b" stroke="#6366f1" stroke-width="2"/><text x="50" y="58" font-size="36" text-anchor="middle">${preset.emoji}</text></svg>`;
                          const b64 = `data:image/svg+xml;base64,${btoa(svgString)}`;
                          setUserAvatar(b64);
                        };

                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={selectPreset}
                            className="w-7 h-7 rounded-lg border flex items-center justify-center text-xs hover:scale-105 transition-all bg-slate-900 border-slate-900"
                          >
                            {preset.emoji}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col">
                  <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Username</label>
                  <input
                    type="text"
                    value={userUsername}
                    onChange={e => setUserUsername(e.target.value)}
                    placeholder="thabo_m"
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 font-mono"
                    required
                  />
                </div>
                <div className="flex flex-col mt-3">
                  <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Password</label>
                  <input
                    type="password"
                    value={userPassword}
                    onChange={e => setUserPassword(e.target.value)}
                    placeholder="••••••••"
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 font-mono"
                    required
                  />
                </div>
                <div className="flex flex-col mt-3">
                  <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Role</label>
                  <select
                    value={userRole}
                    onChange={e => setUserRole(e.target.value as import('../types').UserRole)}
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 font-mono"
                  >
                    <option value="Community Member">Resident / Community Member</option>
                    <option value="Client">Corporate / Estate Client</option>
                    <option value="Responder">Responder (Patrol / Armed Guard / Medical)</option>
                  </select>
                </div>
                <div className="flex flex-col mt-3">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                      Organization / Security Code <span className="text-slate-500 font-normal">{userRole === 'Responder' ? '(Required)' : '(Optional)'}</span>
                    </label>
                    <span className="text-[8px] font-mono text-cyan-400 bg-cyan-950/40 border border-cyan-800/40 px-1.5 py-0.5 rounded">e.g. SL-ORG-001 / SL-DEEPSOUTH-002</span>
                  </div>
                  <input
                    type="text"
                    value={userOrgCode}
                    onChange={e => setUserOrgCode(e.target.value.toUpperCase())}
                    placeholder="e.g. SL-DEEPSOUTH-002 or SL-ORG-001"
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 font-mono uppercase"
                    required={userRole === 'Responder'}
                  />
                  <span className="text-[8px] text-slate-500 mt-0.5">
                    Link to a security company, university, or estate (e.g. SL-DEEPSOUTH-002) to join their command network.
                  </span>
                </div>

                <div className="flex flex-col">
                  <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Full Name</label>
                  <input
                    type="text"
                    value={userFullName}
                    onChange={e => setUserFullName(e.target.value)}
                    placeholder="Tshilidzi Mukwevho"
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col">
                  <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Cell Phone</label>
                  <input
                    type="text"
                    value={userPhone}
                    onChange={e => setUserPhone(e.target.value)}
                    placeholder="+27721234567"
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 font-mono"
                    required
                  />
                </div>

                <div className="flex flex-col">
                  <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">WhatsApp Link</label>
                  <input
                    type="text"
                    value={userWhatsapp}
                    onChange={e => setUserWhatsapp(e.target.value)}
                    placeholder="+27721234567"
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-col">
                <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Email Coordinates</label>
                <input
                  type="email"
                  value={userEmail}
                  onChange={e => setUserEmail(e.target.value)}
                  placeholder="thabo@meshnet.co.za"
                  className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3 p-3 rounded-2xl bg-slate-950/60 border border-slate-800/80">
                <div className="flex flex-col">
                  <label className="text-[9px] font-bold text-emerald-400 mb-1 uppercase tracking-wider">4-Digit Safety PIN *</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={userPinInput}
                    onChange={e => setUserPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="e.g. 4829"
                    className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500 font-mono tracking-[0.4em] text-center"
                    required
                  />
                  <span className="text-[8px] text-slate-500 mt-1">Required to cancel/disarm alerts</span>
                </div>
                <div className="flex flex-col">
                  <label className="text-[9px] font-bold text-amber-400 mb-1 uppercase tracking-wider">Silent Duress PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={userDuressPinInput}
                    onChange={e => setUserDuressPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="Optional"
                    className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-amber-500 font-mono tracking-[0.4em] text-center"
                  />
                  <span className="text-[8px] text-slate-500 mt-1">Pretends to cancel while dispatching silently</span>
                </div>
              </div>




              {hasMoya && (
                <div className="bg-emerald-500/10 border border-emerald-500/30 p-3 rounded-xl mb-4 text-center">
                  <span className="text-emerald-400 text-xs font-bold block mb-1">Moya Detected - Free Mode Active</span>
                  <span className="text-emerald-500/70 text-[9px]">Zero data costs applied automatically.</span>
                </div>
              )}
              <button
                type="submit"
                disabled={isSubmittingAuth || isGoogleLoading}
                className="w-full py-3.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 border border-blue-500/20 transition-all text-white text-xs font-bold rounded-2xl uppercase tracking-widest shadow-lg shadow-blue-950 font-mono"
              >
                {isSubmittingAuth ? 'Creating & Syncing Profile...' : 'Create Account Profile'}
              </button>

              <div className="relative flex py-2 items-center">
                <div className="flex-grow border-t border-slate-900"></div>
                <span className="flex-shrink-0 mx-4 text-slate-500 text-[10px] font-mono uppercase tracking-wider">Or</span>
                <div className="flex-grow border-t border-slate-900"></div>
              </div>

              <button
                type="button"
                disabled={isGoogleLoading || isSubmittingAuth}
                onClick={async () => {
                  setUserError('');
                  setIsGoogleLoading(true);
                  try {
                    const res = await signInWithGoogle();
                    if (!res.success) {
                      setUserError(res.error || 'Google Sign-Up failed.');
                    }
                  } finally {
                    setIsGoogleLoading(false);
                  }
                }}
                className="w-full py-3.5 px-4 bg-white hover:bg-gray-100 disabled:opacity-60 transition-all text-slate-900 text-xs font-bold rounded-2xl uppercase tracking-widest shadow-lg flex items-center justify-center gap-3 font-mono"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                  <path d="M1 1h22v22H1z" fill="none"/>
                </svg>
                {isGoogleLoading ? 'Connecting Google...' : 'Sign Up with Google'}
              </button>

              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={() => setView('LOGIN')}
                  className="text-[10px] text-slate-400 hover:text-slate-200 font-mono font-bold uppercase tracking-wider"
                >
                  ← Back to Login
                </button>
              </div>
            </motion.form>
          )}

          {/* POST REGISTER DECISION */}
          {view === 'POST_REGISTER_DECISION' && (
            <motion.div
              key="post_register_decision"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="space-y-6 text-left font-mono"
            >
              <div className="border-b border-slate-900 pb-3.5 mb-2 text-center">
                <div className="w-12 h-12 bg-emerald-500/10 border border-emerald-500/20 rounded-full flex items-center justify-center mx-auto mb-3">
                  <span className="text-xl text-emerald-400">✓</span>
                </div>
                <h2 className="text-sm font-black text-emerald-400 uppercase tracking-widest font-display">Profile Established</h2>
                <p className="text-[10px] text-slate-400 mt-1">Select your desired SafetyLink service path to proceed.</p>
                {userError && (
                  <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs text-center font-mono mt-2">
                    {userError}
                  </div>
                )}
              </div>

              <div className="space-y-4">
                {/* Mode A: Personal Account */}
                <button
                  type="button"
                  onClick={async () => {
                    const u = registeredUsername || userUsername;
                    const p = registeredPassword || userPassword || 'demo123';
                    const res = await login(u, p);
                    if (!res.success && res.error) {
                      setUserError(res.error);
                    }
                  }}
                  className="w-full text-left p-4 bg-slate-950/40 hover:bg-slate-950/60 border border-slate-900 hover:border-blue-500/50 rounded-2xl transition-all cursor-pointer group"
                >
                  <div className="flex items-start gap-3">
                    <div className="p-2.5 bg-blue-500/10 border border-blue-500/20 rounded-xl text-blue-400 group-hover:bg-blue-600 group-hover:text-white transition-colors mt-0.5">
                      👤
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-slate-200 group-hover:text-blue-400 transition-colors uppercase tracking-wider">
                        Personal / Individual Account
                      </h4>
                      <p className="text-[10px] text-slate-500 mt-1 leading-normal font-sans">
                        Deploy the tactical panic dashboard for private security, family networks, offline telemetry queueing, and personal BLE buttons.
                      </p>
                    </div>
                  </div>
                </button>

                {/* Mode B: Create Organization */}
                <button
                  type="button"
                  onClick={() => {
                    setView('REGISTER_ORG');
                  }}
                  className="w-full text-left p-4 bg-slate-950/40 hover:bg-slate-950/60 border border-slate-900 hover:border-emerald-500/50 rounded-2xl transition-all cursor-pointer group"
                >
                  <div className="flex items-start gap-3">
                    <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-400 group-hover:bg-emerald-600 group-hover:text-white transition-colors mt-0.5">
                      🏢
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-slate-200 group-hover:text-emerald-400 transition-colors uppercase tracking-wider">
                        Create & Provision Organization
                      </h4>
                      <p className="text-[10px] text-slate-500 mt-1 leading-normal font-sans">
                        Establish an enterprise Safety Node Commander Deck to manage patrol guards, monitor student/staff rosters, and configure a Cloud Messaging Gateway.
                      </p>
                    </div>
                  </div>
                </button>
              </div>

              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={() => setView('LOGIN')}
                  className="text-[10px] text-slate-400 hover:text-slate-200 font-mono font-bold uppercase tracking-wider"
                >
                  ← Back to Login
                </button>
              </div>
            </motion.div>
          )}

          {/* REGISTER ORGANIZATION */}
          {view === 'REGISTER_ORG' && (
            <motion.form 
              key="register_org"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              onSubmit={handleOrgRegister} 
              className="space-y-4 text-left font-mono"
            >
              <div className="border-b border-slate-900 pb-3.5 mb-2">
                <h2 className="text-xs font-black text-emerald-400 uppercase tracking-widest font-display">Provision Safety Node</h2>
                <p className="text-[10px] text-slate-500 mt-0.5">Register a security agency, campus perimeter, or corporate workspace.</p>
              </div>

              {orgError && (
                <div className="p-3.5 bg-red-950/20 border border-red-500/20 rounded-2xl text-red-400 text-xs font-mono">
                  {orgError}
                </div>
              )}

              {orgSuccessMsg && (
                <div className="p-3.5 bg-emerald-950/20 border border-emerald-500/20 rounded-2xl text-emerald-400 text-xs font-mono">
                  ✓ {orgSuccessMsg}
                </div>
              )}

              <div className="flex flex-col">
                <label className="text-[9px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Organization Entity Name</label>
                <input
                  type="text"
                  value={orgName}
                  onChange={e => setOrgName(e.target.value)}
                  placeholder="e.g. Alpha Security, City Patrol, TechCorp, CityCenter"
                  className="bg-slate-950 border border-slate-900 rounded-2xl p-3.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col">
                  <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Commander Name</label>
                  <input
                    type="text"
                    value={orgContactName}
                    onChange={e => setOrgContactName(e.target.value)}
                    placeholder="Mpho Lekota"
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                    required
                  />
                </div>

                <div className="flex flex-col">
                  <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Secure Email</label>
                  <input
                    type="email"
                    value={orgEmail}
                    onChange={e => setOrgEmail(e.target.value)}
                    placeholder="mpho@apex.co.za"
                    className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                    required
                  />
                </div>
              </div>
              <div className="flex flex-col">
                <label className="text-[9px] font-bold text-slate-400 mb-1 uppercase tracking-wider">Admin Password</label>
                <input
                  type="password"
                  value={orgPassword}
                  onChange={e => setOrgPassword(e.target.value)}
                  placeholder="••••••••"
                  className="bg-slate-950 border border-slate-900 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 font-mono"
                  required
                />
              </div>

              {/* Organization ID Application */}
              <div className="glass-panel rounded-2xl p-3.5 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowIdApplication(!showIdApplication)}
                  className="w-full flex justify-between items-center text-[10px] font-mono font-bold text-emerald-400 tracking-wider uppercase"
                >
                  <span>📂 Generate Mesh Node Identifier</span>
                  <span className="text-sm">{showIdApplication ? '▲' : '▼'}</span>
                </button>

                {showIdApplication && (
                  <div className="space-y-3 pt-2.5 border-t border-slate-900/80 animate-fadeIn text-left">
                    <p className="text-[9px] text-slate-400 leading-normal font-sans">
                      Generate a cryptographically validated code on the SafetyLink servers to bind multiple responder devices.
                    </p>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleGenerateOrgId}
                        disabled={isGenerating}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-900 disabled:text-slate-600 border border-emerald-500/10 transition-colors text-white font-mono text-[9px] font-bold rounded-xl uppercase tracking-wider"
                      >
                        {isGenerating ? 'ROUTING...' : 'GENERATE NODE ID'}
                      </button>

                      {generatedOrgId && (
                        <div className="flex-1 bg-slate-950 border border-emerald-500/20 px-3 py-2 rounded-xl text-center font-mono font-black text-xs text-emerald-400 tracking-widest select-text">
                          {generatedOrgId}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Referral Code Generation — only available after org ID is generated */}
              {generatedOrgId && (
                <div className="glass-panel rounded-2xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowReferralSection(v => !v)}
                    className="w-full flex justify-between items-center px-4 py-3 text-[10px] font-mono font-bold text-amber-400 tracking-wider uppercase hover:text-amber-300 transition-colors"
                  >
                    <span>🎟️ Generate Agent Referral Code</span>
                    <span className="text-sm">{showReferralSection ? '▲' : '▼'}</span>
                  </button>
                  {showReferralSection && (
                    <div className="px-4 pb-4 pt-1 border-t border-slate-900 space-y-3 animate-fadeIn">
                      <p className="text-[9px] text-slate-400 leading-relaxed">
                        Generate a unique referral code for your agents to share with clients. Every client that registers using this code will be tracked under your organization.
                      </p>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            const code = generateReferralCode(generatedOrgId);
                            setGeneratedReferralCode(code);
                          }}
                          className="px-4 py-2 bg-amber-600 hover:bg-amber-500 border border-amber-500/10 transition-colors text-white font-mono text-[9px] font-bold rounded-xl uppercase tracking-wider shrink-0"
                        >
                          {generatedReferralCode ? 'REGENERATE' : 'GENERATE CODE'}
                        </button>
                        {generatedReferralCode && (
                          <div className="flex-1 bg-slate-950 border border-amber-500/30 px-3 py-2 rounded-xl text-center font-mono font-black text-xs text-amber-400 tracking-widest select-text">
                            {generatedReferralCode}
                          </div>
                        )}
                      </div>
                      {generatedReferralCode && (
                        <p className="text-[9px] text-slate-500 font-mono">Share this code with your agents. Clients enter it on the login screen to be linked to your organization.</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                className="w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-500 border border-emerald-500/20 transition-all text-white text-xs font-bold rounded-2xl uppercase tracking-widest shadow-lg shadow-emerald-950 font-mono"
              >
                Register Safety Node
              </button>

              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={() => setView('LOGIN')}
                  className="text-[10px] text-slate-400 hover:text-slate-200 font-mono font-bold uppercase tracking-wider"
                >
                  ← Back to Login
                </button>
              </div>
            </motion.form>
          )}


        </AnimatePresence>
      </motion.div>

      <div className="mt-6 text-center space-y-3">
        <div className="glass-panel rounded-2xl px-5 py-4 max-w-md mx-auto space-y-2.5">
          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest font-mono">Need Help? Contact SafetyLink</p>
          <div className="flex flex-col gap-2">
            <a href="mailto:info@safetylink.online" className="flex items-center justify-center gap-2 text-[10px] text-blue-400 hover:text-blue-300 font-mono transition-colors">
              <span>✉️</span> info@safetylink.online
            </a>
            <a href="https://wa.me/message/YIEA73M7H3P5M1" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 text-[10px] text-emerald-400 hover:text-emerald-300 font-mono transition-colors">
              <span>💬</span> Chat on WhatsApp (+27 68 007 9911)
            </a>
            <a href="https://whatsapp.com/channel/0029Vb8MGfc0lwgn9sG1bz2s" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 text-[10px] text-emerald-400 hover:text-emerald-300 font-mono transition-colors">
              <span>📢</span> Follow Official WhatsApp Channel
            </a>
            <a href="https://chat.whatsapp.com/I4PH58YMv438cSU3iwqyu5" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 text-[10px] text-emerald-400 hover:text-emerald-300 font-mono transition-colors">
              <span>👥</span> Join WhatsApp Community Group
            </a>
            <a href="https://www.facebook.com/share/1D8xnzfY8T/" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 text-[10px] text-sky-400 hover:text-sky-300 font-mono transition-colors">
              <span>📘</span> Follow Us on Facebook
            </a>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => setShowPopia(true)}
            className="text-[10px] font-mono text-slate-400 hover:text-emerald-400 underline cursor-pointer transition-colors"
          >
            POPIA Privacy Policy &amp; Emergency Terms (10111 / 112)
          </button>
        </div>
        <p className="text-[9px] text-slate-600 font-mono uppercase tracking-[0.2em]">
          SAFETYLINK DOES NOT REPLACE 10111, 112, OR 10177
        </p>
        <p className="text-[8px] text-amber-500/60 font-mono uppercase tracking-[0.25em] font-black">
          TM MEDIA SOLUTIONS · REG: 2018/500191/07
        </p>
      </div>
      <PopiaLegalModal open={showPopia} onClose={() => setShowPopia(false)} />
    </div>
  );
};
