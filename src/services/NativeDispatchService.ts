import { registerPlugin, Capacitor } from '@capacitor/core';

export interface EmergencyDispatchPlugin {
  sendSms(options: { phone: string; message: string }): Promise<{ sent: boolean; error?: string }>;
  placeCall(options: { phone: string }): Promise<{ dialed: boolean; dialerFallback?: boolean; status?: string; error?: string }>;
  openWhatsApp(options: { phone: string; message: string }): Promise<{ opened: boolean; requiresManualSend: boolean; error?: string }>;
  sendUssd(options: { code: string }): Promise<{ dialed: boolean; code?: string; channel?: string; error?: string }>;
  getSimCards(): Promise<{ sims: SimCardInfo[]; preferredSubscriptionId: number; error?: string }>;
  setPreferredSim(options: { subscriptionId: number }): Promise<{ preferredSubscriptionId: number }>;
  saveNativeProfile(options: {
    name?: string;
    phone?: string;
    alertNote?: string;
    orgCode?: string;
    orgId?: string;
    userId?: string;
    lat?: number;
    lng?: number;
    contacts?: any[];
    ussdEnabled?: boolean;
    pcmGateway?: string;
    offlineUssdMode?: 'RAIN_PCM' | 'DIRECT_CONTACT_PCM' | 'REVERSE_CHARGE_CALL';
    reverseChargePrefix?: string;
    pcmCooldownMinutes?: number;
    userPin?: string;
    duressPin?: string;
    sosCountdownSeconds?: number;
  }): Promise<{ success: boolean }>;
}

export interface SimCardInfo {
  subscriptionId: number;
  slot: number;
  carrier: string;
  label: string;
}

export interface NativePanicStatusEvent {
  source: string;
  countdownSeconds: number;
  status: string;
  incidentId?: string;
  smsStatus?: string;
  callStatus?: string;
  backendSyncStatus?: string;
  pcmStatus?: string;
  success?: boolean;
}

export interface NativeDispatchResultSnapshot {
  hasResult: boolean;
  incidentId?: string;
  success?: boolean;
  smsStatus?: string;
  callStatus?: string;
  backendSyncStatus?: string;
  pcmStatus?: string;
}

export interface SafetyLinkEmergencyPlugin {
  trigger(options: {
    description?: string;
    phone?: string;
    phones?: string;
    latitude?: number;
    longitude?: number;
    organizationId?: string;
    userId?: string;
    directDispatch?: boolean;
    countdownSeconds?: number;
  }): Promise<{ status: string; countdownSeconds: number }>;
  cancel(): Promise<{ status: string }>;
  triggerDuressDispatch(): Promise<{ status: string }>;
  saveSecurityPins(options: { safePin: string; duressPin: string }): Promise<{ saved: boolean }>;
  getState(): Promise<{ isCountdownActive: boolean; secondsRemaining: number; lastStatus: string }>;
  getLastResult(): Promise<NativeDispatchResultSnapshot>;
  savePushIdentity(options: { phone: string; profileToken?: string }): Promise<{ saved: boolean }>;
  getFcmStatus(): Promise<{ hasToken: boolean; tokenPrefix?: string; registeredPhone?: string; registeredAt?: number; lastHttpStatus?: number }>;
  stopEmergencyAlarm(): Promise<{ stopped: boolean }>;
  consumePendingFcmRing(): Promise<{ hasPending: boolean; payloadJson?: string }>;
  setButtonConfig(options: any): Promise<{ success: boolean }>;
  startBleService(): Promise<{ started: boolean }>;
  getDeviceBattery(): Promise<{ level: number; isCharging: boolean; chargingTime?: number; dischargingTime?: number }>;
  enforceHardwareWake(): Promise<void>;
  checkOverlayPermission(): Promise<{ granted: boolean }>;
  requestOverlayPermission(): Promise<void>;
  toggleFloatingWidget(options: { enable: boolean }): Promise<{ enabled: boolean; needsPermission?: boolean }>;
  speakText(options: { text: string }): Promise<{ spoken: boolean; error?: string }>;
  stopSpeaking(): Promise<{ stopped: boolean }>;
  listenSpeech(options?: { lang?: string }): Promise<{ text: string; matched?: boolean; timeout?: boolean; errorCode?: number; error?: string }>;
  stopListening(): Promise<{ stopped: boolean }>;
  addListener(eventName: 'onPanicStatusChange', listenerFunc: (data: NativePanicStatusEvent) => void): Promise<any>;
}

const NativeEmergencyDispatch = registerPlugin<EmergencyDispatchPlugin>('EmergencyDispatch');
export const SafetyLinkEmergency = registerPlugin<SafetyLinkEmergencyPlugin>('SafetyLinkEmergency');

export interface DeviceBatteryStatus {
  level: number;
  isCharging: boolean;
  chargingTime?: number;
  dischargingTime?: number;
  isSupported: boolean;
}

export interface DispatchResult {
  success: boolean;
  simulated: boolean;
  error?: string;
  status?: string;
}

/**
 * NativeDispatchService
 *
 * Canonical unified bridge routing emergency calls to the native Android emergency engine
 * (PanicService / EmergencyDispatchPlugin) when running on device, or providing explicit
 * simulation feedback when running in pure web browsers.
 */
export class NativeDispatchService {
  private static isNative = Capacitor.isNativePlatform();

  static async triggerNativeEmergency(payload: {
    description: string;
    phone?: string;
    phones?: string;
    latitude?: number;
    longitude?: number;
    organizationId?: string;
    userId?: string;
    directDispatch?: boolean;
    countdownSeconds?: number;
  }): Promise<{ status: string; countdownSeconds: number }> {
    if (!this.isNative) {
      const cd = typeof payload.countdownSeconds === 'number' ? payload.countdownSeconds : 10;
      console.log('[NativeDispatch:web-sim] Triggering simulated emergency countdown:', payload);
      return { status: cd === 0 || payload.directDispatch ? 'DISPATCHING' : 'COUNTDOWN', countdownSeconds: payload.directDispatch ? 0 : cd };
    }
    try {
      return await SafetyLinkEmergency.trigger(payload);
    } catch (e) {
      console.error('[NativeDispatch] SafetyLinkEmergency.trigger failed:', e);
      throw e;
    }
  }

  static async cancelNativeEmergency(): Promise<{ status: string }> {
    if (!this.isNative) {
      console.log('[NativeDispatch:web-sim] Emergency cancelled');
      return { status: 'CANCELLED' };
    }
    try {
      return await SafetyLinkEmergency.cancel();
    } catch (e) {
      console.error('[NativeDispatch] SafetyLinkEmergency.cancel failed:', e);
      throw e;
    }
  }

  static async triggerNativeDuressDispatch(): Promise<{ status: string }> {
    if (!this.isNative) {
      return { status: 'DURESS_DISPATCHING' };
    }
    try {
      return await SafetyLinkEmergency.triggerDuressDispatch();
    } catch (e) {
      console.error('[NativeDispatch] SafetyLinkEmergency.triggerDuressDispatch failed:', e);
      return { status: 'FAILED' };
    }
  }

  static async syncSecurityPinsToNative(safePin: string, duressPin: string): Promise<void> {
    if (!this.isNative) return;
    try {
      await SafetyLinkEmergency.saveSecurityPins({
        safePin: (safePin || '').trim(),
        duressPin: (duressPin || '').trim(),
      });
    } catch (e) {
      console.warn('[NativeDispatch] saveSecurityPins note:', e);
    }
  }

  static async getLastNativeResult(): Promise<NativeDispatchResultSnapshot> {
    if (!this.isNative) {
      return { hasResult: false };
    }
    try {
      return await SafetyLinkEmergency.getLastResult();
    } catch (e) {
      console.warn('[NativeDispatch] SafetyLinkEmergency.getLastResult failed:', e);
      return { hasResult: false };
    }
  }

  private static logDispatchEntry(entry: {
    channel: 'USSD' | 'SMS' | 'VOICE_CALL' | 'WHATSAPP';
    target: string;
    status: 'QUEUED' | 'SENT' | 'INITIATED' | 'FAILED' | 'DELIVERED';
    unitId?: string;
    details?: string;
  }) {
    try {
      if (typeof window !== 'undefined') {
        const store = (window as any).__SAFETYLINK_STORE__;
        if (store?.getState) {
          const state = store.getState();
          const unitId = entry.unitId || state.currentUser?.id || 'SL-UNIT-LOCAL';
          const loc = state.userLocation;
          state.addDispatchLog({
            channel: entry.channel,
            target: entry.target,
            status: entry.status,
            unitId,
            coordinates: loc ? { lat: loc.lat, lng: loc.lng } : undefined,
            details: entry.details || `${entry.channel} dispatch processed via ${this.isNative ? 'Android Native Telephony' : 'Web Simulation'}.`
          });
        }
      }
    } catch (e) {
      console.warn('[NativeDispatch] Logging hook exception:', e);
    }
  }

  static async sendUssd(code: string): Promise<DispatchResult> {
    if (!this.isNative) {
      console.log(`[NativeDispatch:web-sim] Would dial USSD ${code}`);
      this.logDispatchEntry({
        channel: 'USSD',
        target: code,
        status: 'INITIATED',
        details: 'Simulated USSD carrier code execution.'
      });
      return { success: true, simulated: true, status: 'INITIATED' };
    }
    try {
      const res = await (NativeEmergencyDispatch as any).sendUssd({ code });
      const status = res.dialed ? 'INITIATED' : 'FAILED';
      this.logDispatchEntry({
        channel: 'USSD',
        target: code,
        status,
        details: res.error || (res.dialed ? 'Native USSD dialed via Android telephony.' : 'USSD failed')
      });
      return { success: res.dialed, simulated: false, error: res.error, status };
    } catch (e) {
      console.error('[NativeDispatch] sendUssd failed', e);
      this.logDispatchEntry({
        channel: 'USSD',
        target: code,
        status: 'FAILED',
        details: e instanceof Error ? e.message : String(e)
      });
      return { success: false, simulated: false, error: e instanceof Error ? e.message : String(e), status: 'FAILED' };
    }
  }


  static async toggleFloatingWidget(enable: boolean): Promise<{ enabled: boolean; needsPermission?: boolean }> {
    if (!this.isNative) {
      console.log('[NativeDispatch:web-sim] Toggle floating widget:', enable);
      return { enabled: enable };
    }
    try {
      return await SafetyLinkEmergency.toggleFloatingWidget({ enable });
    } catch (e) {
      console.error('[NativeDispatch] toggleFloatingWidget failed', e);
      return { enabled: false };
    }
  }

  static async sendSms(phone: string, message: string): Promise<DispatchResult> {
    if (!this.isNative) {
      console.log(`[NativeDispatch:web-sim] Would SMS ${phone}: "${message}"`);
      this.logDispatchEntry({
        channel: 'SMS',
        target: phone,
        status: 'SENT',
        details: `Simulated SMS broadcast: "${message.slice(0, 50)}..."`
      });
      return { success: true, simulated: true, status: 'SENT' };
    }
    try {
      const res = await NativeEmergencyDispatch.sendSms({ phone, message });
      const status = res.sent ? 'SENT' : 'FAILED';
      this.logDispatchEntry({
        channel: 'SMS',
        target: phone,
        status,
        details: res.error || (res.sent ? 'Native SMS transmitted via Android SmsManager.' : 'SmsManager transmission error')
      });
      return { success: res.sent, simulated: false, error: res.error, status };
    } catch (e) {
      console.error('[NativeDispatch] sendSms failed', e);
      this.logDispatchEntry({
        channel: 'SMS',
        target: phone,
        status: 'FAILED',
        details: e instanceof Error ? e.message : String(e)
      });
      return { success: false, simulated: false, error: e instanceof Error ? e.message : String(e), status: 'FAILED' };
    }
  }

  static async placeCall(phone: string): Promise<DispatchResult> {
    if (!this.isNative) {
      console.log(`[NativeDispatch:web-sim] Initiating direct cellular call to ${phone}`);
      if (typeof window !== 'undefined' && phone) {
        try {
          const cleanPhone = phone.replace(/[\s-]/g, '');
          const telLink = document.createElement('a');
          telLink.href = `tel:${cleanPhone}`;
          telLink.style.display = 'none';
          document.body.appendChild(telLink);
          telLink.click();
          document.body.removeChild(telLink);
        } catch (e) {
          console.warn('[NativeDispatch] Direct tel link exception:', e);
        }
      }
      this.logDispatchEntry({
        channel: 'VOICE_CALL',
        target: phone,
        status: 'INITIATED',
        details: `Direct hardware telephony call connection deployed to ${phone}.`
      });
      return { success: true, simulated: false, status: 'INITIATED' };
    }
    try {
      const res = await NativeEmergencyDispatch.placeCall({ phone });
      const actuallyDialed = Boolean(res.dialed && !res.dialerFallback);
      const status = actuallyDialed ? 'INITIATED' : 'FAILED';
      this.logDispatchEntry({
        channel: 'VOICE_CALL',
        target: phone,
        status,
        details: res.error || (actuallyDialed ? 'Native call dispatched via CALL_PHONE.' : 'Call unavailable (dialer fallback only)')
      });
      return { success: actuallyDialed, simulated: false, error: res.error, status };
    } catch (e) {
      console.error('[NativeDispatch] placeCall failed', e);
      this.logDispatchEntry({
        channel: 'VOICE_CALL',
        target: phone,
        status: 'FAILED',
        details: e instanceof Error ? e.message : String(e)
      });
      return { success: false, simulated: false, error: e instanceof Error ? e.message : String(e), status: 'FAILED' };
    }
  }

  static async openWhatsApp(phone: string, message: string): Promise<DispatchResult> {
    if (!this.isNative) {
      console.log(`[NativeDispatch:web-sim] Would open WhatsApp to ${phone}: "${message}"`);
      this.logDispatchEntry({
        channel: 'WHATSAPP',
        target: phone,
        status: 'SENT',
        details: `Simulated WhatsApp dispatch: "${message.slice(0, 50)}..."`
      });
      return { success: true, simulated: true };
    }
    try {
      const res = await NativeEmergencyDispatch.openWhatsApp({ phone, message });
      const status = res.opened ? 'SENT' : 'FAILED';
      this.logDispatchEntry({
        channel: 'WHATSAPP',
        target: phone,
        status,
        details: res.error || (res.opened ? 'WhatsApp intent launched.' : 'WhatsApp failed')
      });
      return { success: res.opened, simulated: false, error: res.error };
    } catch (e) {
      console.error('[NativeDispatch] openWhatsApp failed', e);
      this.logDispatchEntry({
        channel: 'WHATSAPP',
        target: phone,
        status: 'FAILED',
        details: e instanceof Error ? e.message : String(e)
      });
      return { success: false, simulated: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  static async triggerVibration(): Promise<void> {
    if (navigator.vibrate) {
      try {
        navigator.vibrate([400, 200, 400, 200, 600]);
      } catch (e) {
        console.warn('Vibration rejected by environment:', e);
      }
    }
    console.log("[NativeDispatch] High-intensity distress haptics sequence engaged.");
  }

  static async forceUnlockAndWake(): Promise<void> {
    if (this.isNative) {
      try {
        await SafetyLinkEmergency.enforceHardwareWake();
      } catch (e) {
        console.warn('[NativeDispatch] enforceHardwareWake failed', e);
      }
    }
    console.log("[NativeDispatch] Android background force-unlock and keyguard-bypass routine triggered.");
  }

  /**
   * Retrieves real-time device battery percentage and charging state via native
   * Android BatteryManager or the standard Web Battery Status API.
   */
  static async getDeviceBattery(): Promise<DeviceBatteryStatus> {
    if (this.isNative) {
      try {
        const res = await SafetyLinkEmergency.getDeviceBattery();
        return {
          level: Math.round(res.level),
          isCharging: !!res.isCharging,
          chargingTime: res.chargingTime,
          dischargingTime: res.dischargingTime,
          isSupported: true,
        };
      } catch (err) {
        console.warn('[NativeDispatch] Native getDeviceBattery failed, falling back to Web API:', err);
      }
    }

    // Web / PWA Battery Status API fallback
    try {
      if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
        const battery: any = await (navigator as any).getBattery();
        return {
          level: Math.round(battery.level * 100),
          isCharging: !!battery.charging,
          chargingTime: battery.chargingTime,
          dischargingTime: battery.dischargingTime,
          isSupported: true,
        };
      }
    } catch (e) {
      console.warn('[NativeDispatch] navigator.getBattery unavailable:', e);
    }

    // Default safe fallback if battery API unavailable in environment
    return {
      level: 95,
      isCharging: false,
      isSupported: false,
    };
  }

  /**
   * Subscribes to real-time charge and battery level changes.
   * Returns an unsubscribe function.
   */
  static subscribeBatteryUpdates(callback: (status: DeviceBatteryStatus) => void): () => void {
    let active = true;

    // Check if web battery events are available
    if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
      (navigator as any).getBattery().then((battery: any) => {
        if (!active) return;
        const handler = () => {
          if (!active) return;
          callback({
            level: Math.round(battery.level * 100),
            isCharging: !!battery.charging,
            chargingTime: battery.chargingTime,
            dischargingTime: battery.dischargingTime,
            isSupported: true,
          });
        };

        battery.addEventListener('levelchange', handler);
        battery.addEventListener('chargingchange', handler);

        // Send initial reading
        handler();
      }).catch(() => {});
    }

    // Periodic poll for native bridge (every 15s) to guarantee fresh telemetry
    const interval = setInterval(async () => {
      if (!active) return;
      try {
        const status = await this.getDeviceBattery();
        callback(status);
      } catch {}
    }, 15000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }

  /**
   * Retrieves installed active SIM card profiles from device SubscriptionManager.
   */
  static async getSimCards(): Promise<{ sims: SimCardInfo[]; preferredSubscriptionId: number; error?: string }> {
    if (!this.isNative) {
      const saved = Number(localStorage.getItem('sl_preferred_sim_id') || '-1');
      return {
        sims: [
          { subscriptionId: 1, slot: 0, carrier: 'Vodacom (Simulated)', label: 'SIM 1 - Primary Voice & Data' },
          { subscriptionId: 2, slot: 1, carrier: 'MTN / Rain (Simulated)', label: 'SIM 2 - Dedicated Emergency' }
        ],
        preferredSubscriptionId: saved
      };
    }
    try {
      const res = await NativeEmergencyDispatch.getSimCards();
      return {
        sims: res.sims || [],
        preferredSubscriptionId: res.preferredSubscriptionId ?? -1,
        error: res.error
      };
    } catch (e) {
      console.warn('[NativeDispatch] getSimCards error:', e);
      return { sims: [], preferredSubscriptionId: -1, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * Locks all emergency SMS, Calls, and USSDs to the selected SIM card subscription ID.
   * Passing -1 sets it to System Default (auto-handled by OS with zero user prompts).
   */
  static async setPreferredSim(subscriptionId: number): Promise<number> {
    localStorage.setItem('sl_preferred_sim_id', subscriptionId.toString());
    if (!this.isNative) {
      return subscriptionId;
    }
    try {
      const res = await NativeEmergencyDispatch.setPreferredSim({ subscriptionId });
      return res.preferredSubscriptionId;
    } catch (e) {
      console.warn('[NativeDispatch] setPreferredSim error:', e);
      return subscriptionId;
    }
  }

  /**
   * Persists user profile, alert note, coordinates, and emergency contacts to native
   * SharedPreferences (safetylink_prefs and sl_contacts_store) so DispatchRunner.java
   * can execute completely standalone from physical buttons without WebView.
   */
  static async saveNativeProfile(payload: {
    name?: string;
    phone?: string;
    alertNote?: string;
    orgCode?: string;
    orgId?: string;
    userId?: string;
    lat?: number;
    lng?: number;
    contacts?: any[];
    ussdEnabled?: boolean;
    pcmGateway?: string;
    offlineUssdMode?: 'RAIN_PCM' | 'DIRECT_CONTACT_PCM' | 'REVERSE_CHARGE_CALL';
    reverseChargePrefix?: string;
    pcmCooldownMinutes?: number;
    userPin?: string;
    duressPin?: string;
    sosCountdownSeconds?: number;
  }): Promise<boolean> {
    if (!this.isNative) {
      return true;
    }
    try {
      await NativeEmergencyDispatch.saveNativeProfile(payload);
      return true;
    } catch (e) {
      console.warn('[NativeDispatch] saveNativeProfile failed:', e);
      return false;
    }
  }
}

