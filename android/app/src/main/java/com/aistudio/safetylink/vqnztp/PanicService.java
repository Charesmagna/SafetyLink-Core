package com.aistudio.safetylink.vqnztp;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.app.NotificationCompat;

/**
 * PanicService
 *
 * A robust headless foreground emergency service that manages SOS countdown,
 * wake-lock preservation, and dispatches native emergency alerts independently
 * of the WebView lifecycle.
 */
public class PanicService extends Service {
    private static final String TAG = "PanicService";
    public static final String ACTION_TRIGGER_PANIC = "com.aistudio.safetylink.ACTION_TRIGGER_PANIC";
    public static final String ACTION_CANCEL_PANIC = "com.aistudio.safetylink.ACTION_CANCEL_PANIC";
    public static final String ACTION_DURESS_DISPATCH = "com.aistudio.safetylink.ACTION_DURESS_DISPATCH";
    private static final String CHANNEL_ID = "safetylink_emergency_channel";
    private static final int NOTIFICATION_ID = 9911;

    private static volatile boolean activeCountdown = false;
    private static volatile int currentSeconds = 10;
    private static volatile String lastStatus = "IDLE";

    private WindowManager windowManager;
    private View overlayView;
    private Handler countdownHandler;
    private PowerManager.WakeLock wakeLock;

    private String pendingPhone = "";
    private String pendingDescription = "Sequential Emergency SOS Trigger";
    private double pendingLat = 0.0;
    private double pendingLng = 0.0;
    private String pendingOrgId = "";
    private String pendingTriggeredBy = "";

    public static boolean isCountdownActiveState() {
        return activeCountdown;
    }

    public static int getSecondsRemainingState() {
        return currentSeconds;
    }

    public static String getLastKnownStatus() {
        return lastStatus;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        Log.i(TAG, "Native PanicService created");
        createNotificationChannel();
        countdownHandler = new Handler(Looper.getMainLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(NOTIFICATION_ID, buildNotification("SafetyLink Core Active", "Autonomous emergency guard armed", false));

        if (intent != null) {
            String action = intent.getAction();
            Log.i(TAG, "PanicService received Action: " + action);

            if (ACTION_TRIGGER_PANIC.equals(action)) {
                android.content.SharedPreferences prefs = getSharedPreferences("safetylink_prefs", Context.MODE_PRIVATE);
                pendingPhone = intent.hasExtra("phone") && intent.getStringExtra("phone") != null && !intent.getStringExtra("phone").trim().isEmpty()
                        ? intent.getStringExtra("phone").trim()
                        : prefs.getString("sl_phone", "");
                if (intent.hasExtra("phones") && intent.getStringExtra("phones") != null) {
                    pendingPhones = intent.getStringExtra("phones").trim();
                } else {
                    pendingPhones = "";
                }
                if (intent.hasExtra("description") && intent.getStringExtra("description") != null) {
                    pendingDescription = intent.getStringExtra("description");
                }
                pendingLat = intent.hasExtra("latitude") ? intent.getDoubleExtra("latitude", 0.0) : 0.0;
                pendingLng = intent.hasExtra("longitude") ? intent.getDoubleExtra("longitude", 0.0) : 0.0;
                if (pendingLat == 0.0 && pendingLng == 0.0 && prefs.contains("sl_lat") && prefs.contains("sl_lng")) {
                    pendingLat = Double.longBitsToDouble(prefs.getLong("sl_lat", 0L));
                    pendingLng = Double.longBitsToDouble(prefs.getLong("sl_lng", 0L));
                }
                pendingOrgId = intent.hasExtra("orgId") && intent.getStringExtra("orgId") != null && !intent.getStringExtra("orgId").trim().isEmpty()
                        ? intent.getStringExtra("orgId").trim()
                        : prefs.getString("sl_org_id", "INDIVIDUAL");
                pendingTriggeredBy = intent.hasExtra("triggeredBy") && intent.getStringExtra("triggeredBy") != null && !intent.getStringExtra("triggeredBy").trim().isEmpty()
                        ? intent.getStringExtra("triggeredBy").trim()
                        : prefs.getString("sl_user_id", prefs.getString("sl_name", "USER"));

                int configuredCountdown = intent.hasExtra("countdownSeconds")
                        ? intent.getIntExtra("countdownSeconds", prefs.getInt("sos_countdown_seconds", 10))
                        : prefs.getInt("sos_countdown_seconds", 10);
                configuredCountdown = Math.max(0, Math.min(30, configuredCountdown));

                boolean directDispatch = intent.getBooleanExtra("directDispatch", false) || configuredCountdown == 0;
                if (directDispatch) {
                    Log.i(TAG, "Direct/0s dispatch requested — executing emergency dispatch immediately");
                    countdownHandler.removeCallbacks(countdownRunnable);
                    triggerFinalSOS(false);
                } else if (activeCountdown) {
                    Log.i(TAG, "Countdown already active (" + currentSeconds + "s remaining); bringing lock-screen countdown forward");
                    launchForcedCountdownActivity();
                } else {
                    startPanicSequence(configuredCountdown);
                }
            } else if (ACTION_CANCEL_PANIC.equals(action)) {
                boolean pinVerified = intent.getBooleanExtra("pinVerified", false);
                if (pinVerified || !activeCountdown) {
                    cancelPanicSequence();
                } else {
                    Log.w(TAG, "Blocked unverified SOS cancel attempt — opening mandatory PIN lock screen");
                    launchForcedCountdownActivity();
                }
            } else if (ACTION_DURESS_DISPATCH.equals(action)) {
                Log.w(TAG, "Covert Duress PIN entered — hiding countdown UI and executing silent emergency dispatch");
                activeCountdown = false;
                countdownHandler.removeCallbacks(countdownRunnable);
                removeOverlay();
                notifyBridgeStatus("DURESS_SILENT", 0);
                triggerFinalSOS(true);
            }
        }
        return START_STICKY;
    }

    private String pendingPhones = "";

    private void launchForcedCountdownActivity() {
        try {
            Intent countdownIntent = new Intent(this, PanicCountdownActivity.class);
            countdownIntent.addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK
                            | Intent.FLAG_ACTIVITY_CLEAR_TOP
                            | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                            | Intent.FLAG_ACTIVITY_NO_USER_ACTION
            );
            startActivity(countdownIntent);
        } catch (Exception e) {
            Log.w(TAG, "Could not directly start PanicCountdownActivity (full-screen notification intent will present it): " + e.getMessage());
        }
    }

    private void startPanicSequence(int countdownSec) {
        if (activeCountdown) {
            Log.w(TAG, "Panic countdown is already active");
            launchForcedCountdownActivity();
            return;
        }

        activeCountdown = true;
        currentSeconds = Math.max(1, Math.min(30, countdownSec));
        lastStatus = "COUNTDOWN";

        acquireWakeLock();
        notifyBridgeStatus("COUNTDOWN", currentSeconds);
        updateNotification("SOS ACTIVATING IN " + currentSeconds + "s", "4-digit PIN required to disarm", true);
        launchForcedCountdownActivity();
        showOverlayCountdown();

        countdownHandler.removeCallbacks(countdownRunnable);
        countdownHandler.post(countdownRunnable);
    }

    private void cancelPanicSequence() {
        boolean wasActive = activeCountdown;
        activeCountdown = false;
        lastStatus = "CANCELLED";
        countdownHandler.removeCallbacks(countdownRunnable);
        removeOverlay();
        releaseWakeLock();

        notifyBridgeStatus("CANCELLED", 0);
        if (wasActive) {
            updateNotification("SafetyLink Secured", "Emergency alert disarmed with verified PIN", false);
            Log.i(TAG, "SOS sequence cleanly disarmed with verified PIN");
        }
        stopSelf();
    }

    private final Runnable countdownRunnable = new Runnable() {
        @Override
        public void run() {
            if (!activeCountdown) return;

            if (currentSeconds > 0) {
                updateOverlayCountdown(currentSeconds);
                notifyBridgeStatus("COUNTDOWN", currentSeconds);
                updateNotification("SOS ACTIVATING IN " + currentSeconds + "s", "Tap to enter 4-digit PIN to disarm", true);
                currentSeconds--;
                countdownHandler.postDelayed(this, 1000);
            } else {
                triggerFinalSOS(false);
            }
        }
    };

    private void triggerFinalSOS(boolean covertDuress) {
        activeCountdown = false;
        lastStatus = covertDuress ? "DURESS_DISPATCHING" : "DISPATCHING";
        removeOverlay();

        if (!covertDuress) {
            notifyBridgeStatus("DISPATCHING", 0);
            updateNotification("EMERGENCY SOS DISPATCHING", "Sending SMS, calls, and notifying mesh responders...", false);
        } else {
            // Keep screen quiet and unobtrusive for coercive actor
            updateNotification("SafetyLink Core Active", "Protection standing by", false);
        }

        String incidentId = "INC-" + System.currentTimeMillis();
        String dispatchDesc = covertDuress
                ? "[DURESS COVERT ALERT] " + pendingDescription
                : pendingDescription;

        EmergencyService.getInstance().dispatchEmergency(
                this,
                pendingPhone,
                pendingPhones,
                dispatchDesc,
                incidentId,
                pendingLat,
                pendingLng,
                pendingOrgId,
                pendingTriggeredBy,
                new EmergencyService.DispatchCallback() {
                    @Override
                    public void onResult(EmergencyService.DispatchResult result) {
                        if (SafetyLinkBridgePlugin.getInstance() != null) {
                            SafetyLinkBridgePlugin.getInstance().recordLastResult(result);
                        }
                        if (!result.success) {
                            lastStatus = "FAILED";
                        } else if ("SENT".equals(result.smsStatus) && "SYNCED".equals(result.backendSyncStatus)) {
                            lastStatus = "DISPATCHED";
                        } else {
                            lastStatus = "PARTIAL_SUCCESS";
                        }

                        if (!covertDuress) {
                            notifyBridgeStatus(lastStatus, 0);
                            String title = "DISPATCHED".equals(lastStatus)
                                    ? "SOS DISPATCHED"
                                    : ("FAILED".equals(lastStatus) ? "SOS DISPATCH FAILED" : "SOS PARTIAL DISPATCH");
                            String msg = "SMS: " + result.smsStatus + " | Call: " + result.callStatus + " | Sync: " + result.backendSyncStatus;
                            updateNotification(title, msg, false);
                        }

                        releaseWakeLock();
                    }
                }
        );
    }

    private void acquireWakeLock() {
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "SafetyLink::EmergencyWakeLock");
            }
        }
        if (wakeLock != null && !wakeLock.isHeld()) {
            wakeLock.acquire(30000); // 30 second safety limit
        }
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
    }

    private void notifyBridgeStatus(String status, int seconds) {
        if (SafetyLinkBridgePlugin.getInstance() != null) {
            SafetyLinkBridgePlugin.getInstance().emitPanicEvent("NATIVE_PANIC_SERVICE", seconds, status);
        }
    }

    private void showOverlayCountdown() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            Log.w(TAG, "No overlay permission; relying on full-screen lock-screen PanicCountdownActivity");
            return;
        }

        if (overlayView != null) return;
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        if (windowManager == null) return;

        try {
            LinearLayout container = new LinearLayout(this);
            container.setOrientation(LinearLayout.VERTICAL);
            container.setGravity(Gravity.CENTER);
            container.setBackgroundColor(Color.parseColor("#E8020617"));
            container.setPadding(40, 28, 40, 28);

            TextView warningHeader = new TextView(this);
            warningHeader.setText("EMERGENCY SOS COUNTDOWN");
            warningHeader.setTextColor(Color.parseColor("#EF4444"));
            warningHeader.setTextSize(16);
            warningHeader.setGravity(Gravity.CENTER);
            warningHeader.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
            container.addView(warningHeader);

            TextView countdownView = new TextView(this);
            countdownView.setId(View.generateViewId());
            countdownView.setTag("countdown_text");
            countdownView.setText(String.valueOf(currentSeconds) + "s");
            countdownView.setTextColor(Color.parseColor("#F87171"));
            countdownView.setTextSize(42);
            countdownView.setGravity(Gravity.CENTER);
            countdownView.setTypeface(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD);
            container.addView(countdownView);

            Button pinBtn = new Button(this);
            pinBtn.setText("ENTER PIN TO DISARM");
            pinBtn.setTextColor(Color.WHITE);
            pinBtn.setBackgroundColor(Color.parseColor("#991B1B"));
            pinBtn.setPadding(28, 16, 28, 16);
            // NEVER cancel without PIN — always open the PIN-gated lock-screen activity
            pinBtn.setOnClickListener(v -> launchForcedCountdownActivity());
            container.addView(pinBtn);

            WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                            : WindowManager.LayoutParams.TYPE_PHONE,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                            | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
                    PixelFormat.TRANSLUCENT
            );
            params.gravity = Gravity.TOP;

            overlayView = container;
            windowManager.addView(overlayView, params);
        } catch (Exception e) {
            Log.e(TAG, "Error showing system overlay countdown", e);
        }
    }

    private void updateOverlayCountdown(int seconds) {
        if (overlayView != null) {
            TextView cd = overlayView.findViewWithTag("countdown_text");
            if (cd != null) {
                cd.setText(String.valueOf(seconds) + "s");
            }
        }
    }

    private void removeOverlay() {
        if (windowManager != null && overlayView != null) {
            try {
                windowManager.removeView(overlayView);
            } catch (Exception e) {
                Log.e(TAG, "Error removing overlay", e);
            }
            overlayView = null;
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "SafetyLink Emergency Alerts",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Critical life safety SOS and disarm notifications");
            channel.enableVibration(true);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(String title, String message, boolean fullScreenLockCountdown) {
        int pFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                : PendingIntent.FLAG_UPDATE_CURRENT;

        Intent pinActivityIntent = new Intent(this, PanicCountdownActivity.class);
        pinActivityIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        );
        PendingIntent pinActivityPending = PendingIntent.getActivity(this, 9912, pinActivityIntent, pFlags);

        Intent openAppIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent openPending = openAppIntent != null
                ? PendingIntent.getActivity(this, 0, openAppIntent, pFlags)
                : pinActivityPending;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_safetylink)
                .setLargeIcon(android.graphics.BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher))
                .setColor(0xFFDC2626)
                .setContentTitle(title)
                .setContentText(message)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setOngoing(true)
                .setOnlyAlertOnce(!fullScreenLockCountdown)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(fullScreenLockCountdown ? pinActivityPending : openPending);

        if (fullScreenLockCountdown) {
            // Forces countdown + PIN screen over lock screen and any foreground app on Android 10-15
            builder.setFullScreenIntent(pinActivityPending, true);
            builder.addAction(android.R.drawable.ic_lock_lock, "ENTER PIN TO DISARM", pinActivityPending);
        }
        return builder.build();
    }

    private void updateNotification(String title, String message, boolean fullScreenLockCountdown) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIFICATION_ID, buildNotification(title, message, fullScreenLockCountdown));
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
