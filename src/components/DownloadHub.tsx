import React, { useState } from 'react';
import { useReleaseChannels } from '../hooks/useReleaseChannels';

interface Props { onClose: () => void; }

export const DownloadHub: React.FC<Props> = ({ onClose }) => {
  const channels = useReleaseChannels();
  const [activeTab, setActiveTab] = useState<'main' | 'other'>('main');
  const stableTag = channels.stable.version;
  const liteTag = channels.lite.version;
  const testingTag = channels.testing.version;

  return (
    <div className="fixed inset-0 z-[9999999] flex items-center justify-center bg-black/95 backdrop-blur-sm p-4 pointer-events-auto overflow-y-auto">
      <div className="w-full max-w-md bg-[#0d1117] border border-emerald-500/30 rounded-2xl shadow-2xl overflow-hidden relative my-auto">
        <button onClick={onClose} className="absolute top-3 right-3 text-gray-400 hover:text-white p-2 bg-black/50 rounded-full z-10 cursor-pointer">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        <div className="p-6 max-h-[88vh] overflow-y-auto">
          <div className="text-center mb-4">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-500/10 text-emerald-400 mb-3 border border-emerald-500/30 p-2">
              <img src="/logos/Safety_Link_Logo_Transparent.png" alt="SafetyLink" className="w-full h-full object-contain" />
            </div>
            <h2 className="text-lg font-black text-white tracking-wide uppercase font-mono">Download App</h2>
            <p className="text-emerald-400 font-mono text-xs mt-1">
              {stableTag} · Official SafetyLink Releases
            </p>
          </div>

          {/* 2-Tab Bar: Download App vs Other Versions */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900 border border-slate-800 mb-4">
            <button
              type="button"
              onClick={() => setActiveTab('main')}
              className={`py-2 px-3 rounded-lg font-mono text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                activeTab === 'main'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Download App
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('other')}
              className={`py-2 px-3 rounded-lg font-mono text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                activeTab === 'other'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Other Versions
            </button>
          </div>

          {activeTab === 'main' ? (
            <div className="space-y-2.5">
              <a
                href={channels.stable.apkUrl}
                download={`SafetyLink-${stableTag}.apk`}
                className="w-full flex items-center justify-between bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white px-4 py-3.5 rounded-xl font-bold font-mono uppercase tracking-wider text-xs transition-all shadow-lg no-underline"
              >
                <span>🛡️ APK (Main)</span>
                <span className="text-[10px] opacity-85">{stableTag}</span>
              </a>

              <a
                href={channels.lite.apkUrl}
                download={`SafetyLink-Lite-${liteTag}.apk`}
                className="w-full flex items-center justify-between bg-teal-600 hover:bg-teal-500 text-white px-4 py-3.5 rounded-xl font-bold font-mono uppercase tracking-wider text-xs transition-all shadow-lg no-underline"
              >
                <span>⚡ APK Lite</span>
                <span className="text-[10px] opacity-85">Lightweight</span>
              </a>

              <a
                href={channels.desktopExe.x64Url || channels.desktopExe.url}
                target="_blank"
                rel="noreferrer"
                className="w-full flex items-center justify-between bg-gradient-to-r from-sky-600 to-blue-700 hover:from-sky-500 hover:to-blue-600 text-white px-4 py-3.5 rounded-xl font-bold font-mono uppercase tracking-wider text-xs transition-all shadow-lg no-underline"
              >
                <span>💻 EXE (Windows)</span>
                <span className="text-[10px] opacity-85">{channels.desktopExe.version}</span>
              </a>

              <a
                href="https://safetylink.online"
                target="_blank"
                rel="noreferrer"
                className="w-full flex items-center justify-between bg-[#1a1c2e] border border-indigo-500/40 text-indigo-300 hover:bg-indigo-500/15 px-4 py-3.5 rounded-xl font-bold font-mono uppercase tracking-wider text-xs transition-all no-underline"
              >
                <span>🌐 PWA (Web App)</span>
                <span className="text-[10px] opacity-85">Instant</span>
              </a>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Multi-Architecture Windows PCs */}
              <div className="rounded-xl border border-sky-500/25 bg-sky-950/20 p-3 space-y-2">
                <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-sky-400">
                  💻 Windows PC Architectures ({channels.desktopExe.version})
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <a
                    href={channels.desktopExe.ia32Url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-col items-center justify-center py-2.5 px-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-mono text-[11px] font-bold no-underline text-center transition-colors"
                  >
                    <span>32-bit</span>
                    <span className="text-[9px] opacity-80">x86 / ia32</span>
                  </a>
                  <a
                    href={channels.desktopExe.x64Url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-col items-center justify-center py-2.5 px-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-bold no-underline text-center transition-colors"
                  >
                    <span>64-bit</span>
                    <span className="text-[9px] opacity-80">x64</span>
                  </a>
                  <a
                    href={channels.desktopExe.arm64Url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-col items-center justify-center py-2.5 px-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-mono text-[11px] font-bold no-underline text-center transition-colors"
                  >
                    <span>ARM</span>
                    <span className="text-[9px] opacity-80">ARM64</span>
                  </a>
                </div>
              </div>

              {/* Tablets, iOS & Beta */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2 text-xs">
                <a
                  href={channels.stable.apkUrl}
                  download={`SafetyLink-Tablet-${stableTag}.apk`}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 hover:border-cyan-500/40 no-underline"
                >
                  <div>
                    <div className="font-bold">Android Tablets &amp; Foldables</div>
                    <div className="text-[10px] text-slate-400">Universal 7&Prime;–14&Prime; Landscape APK</div>
                  </div>
                  <span className="font-mono text-[10px] font-bold text-cyan-400">GET</span>
                </a>
                <a
                  href="https://safetylink.online"
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 hover:border-slate-600 no-underline"
                >
                  <div>
                    <div className="font-bold">iOS (iPhone &amp; iPad)</div>
                    <div className="text-[10px] text-slate-400">Safari → Share → Add to Home Screen</div>
                  </div>
                  <span className="font-mono text-[10px] font-bold text-sky-400">OPEN</span>
                </a>
                <a
                  href={channels.testing.apkUrl}
                  download={`SafetyLink-Beta-${testingTag}.apk`}
                  className="flex items-center justify-between p-2 rounded-lg text-slate-400 hover:text-white text-[11px] font-mono no-underline"
                >
                  <span>Beta APK ({testingTag}) · Testing</span>
                  <span>↓</span>
                </a>
              </div>
            </div>
          )}

          <div className="pt-4 mt-4 border-t border-slate-800 space-y-2">
            <div className="flex flex-wrap justify-center gap-3 text-center">
              <a href="tel:0816738186" className="text-[10px] text-emerald-400 hover:text-emerald-300 font-mono font-bold">📞 Tel. 081 673 8186</a>
              <a href="tel:+27680079911" className="text-[10px] text-sky-400 hover:text-sky-300 font-mono font-bold">📲 Cel. +27 68 007 9911</a>
              <a href="mailto:info@safetylink.online" className="text-[10px] text-blue-400 hover:text-blue-300 font-mono">✉️ info@safetylink.online</a>
              <a href="https://wa.me/message/YIEA73M7H3P5M1" target="_blank" rel="noreferrer" className="text-[10px] text-emerald-400 hover:text-emerald-300 font-mono">💬 WhatsApp</a>
              <a href="https://whatsapp.com/channel/0029Vb8MGfc0lwgn9sG1bz2s" target="_blank" rel="noreferrer" className="text-[10px] text-emerald-400 hover:text-emerald-300 font-mono">📢 WA Channel</a>
              <a href="https://chat.whatsapp.com/I4PH58YMv438cSU3iwqyu5" target="_blank" rel="noreferrer" className="text-[10px] text-emerald-400 hover:text-emerald-300 font-mono">👥 WA Group</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
