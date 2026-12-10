import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalFooter } from './components/GlobalFooter';
import { useAppStore } from './utils/store';

const SafetyLinkLiteApp = lazy(() =>
  import('./lite/SafetyLinkLiteApp').then((m) => ({ default: m.SafetyLinkLiteApp }))
);

function shouldStartInLiteMode(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.toLowerCase();
    const params = new URLSearchParams(window.location.search);
    if (path === '/lite' || path.startsWith('/lite/') || params.get('mode') === 'lite' || params.get('lite') === '1') {
      return true;
    }
    if (params.get('mode') === 'core' || params.get('lite') === '0') {
      localStorage.setItem('sl_ui_mode', 'core');
      return false;
    }
    return localStorage.getItem('sl_ui_mode') === 'lite';
  } catch {
    return false;
  }
}

export const RootEntry: React.FC = () => {
  const [liteMode, setLiteMode] = useState<boolean>(shouldStartInLiteMode);
  const superAdminActive = useAppStore((s) => s.superAdminActive);
  const currentOrg = useAppStore((s) => s.currentOrg);
  const currentUser = useAppStore((s) => s.currentUser);

  // Super Admin and Organization Commander decks live in full Core mode — auto-switch seamlessly
  useEffect(() => {
    if (liteMode && (superAdminActive || (currentOrg && !currentUser))) {
      setLiteMode(false);
      try {
        localStorage.setItem('sl_ui_mode', 'core');
        if (!Capacitor.isNativePlatform() && window.history?.replaceState && window.location.pathname === '/lite') {
          window.history.replaceState(null, '', '/');
        }
      } catch {}
    }
  }, [liteMode, superAdminActive, currentOrg, currentUser]);

  useEffect(() => {
    const onToggle = (e: Event) => {
      const detail = (e as CustomEvent<boolean | undefined>).detail;
      setLiteMode((prev) => {
        const next = typeof detail === 'boolean' ? detail : !prev;
        try {
          localStorage.setItem('sl_ui_mode', next ? 'lite' : 'core');
          if (!Capacitor.isNativePlatform() && window.history?.replaceState) {
            if (next && window.location.pathname !== '/lite') {
              window.history.replaceState(null, '', '/lite');
            } else if (!next && window.location.pathname === '/lite') {
              window.history.replaceState(null, '', '/');
            }
          }
        } catch {}
        return next;
      });
    };

    const onPopState = () => {
      setLiteMode(shouldStartInLiteMode());
    };

    window.addEventListener('sl-toggle-lite-mode', onToggle);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('sl-toggle-lite-mode', onToggle);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  if (liteMode && !superAdminActive && !(currentOrg && !currentUser)) {
    return (
      <ErrorBoundary tabName="SafetyLink Lite">
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#020617] flex items-center justify-center">
              <div className="flex flex-col items-center gap-3">
                <div className="w-8 h-8 rounded-full border-2 border-emerald-400/20 border-t-emerald-400 animate-spin" />
                <span className="text-[11px] uppercase tracking-[0.22em] text-slate-400">
                  SafetyLink Lite
                </span>
              </div>
            </div>
          }
        >
          <SafetyLinkLiteApp
            isStandaloneLite={false}
            onSwitchToCore={() => {
              window.dispatchEvent(new CustomEvent('sl-toggle-lite-mode', { detail: false }));
            }}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary tabName="SafetyLink">
      <App />
      <GlobalFooter />
    </ErrorBoundary>
  );
};
