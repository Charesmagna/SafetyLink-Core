package com.aistudio.safetylink.vqnztp;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.TranslateAnimation;
import android.widget.Button;
import android.widget.GridLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * PanicCountdownActivity
 *
 * Unbypassable full-screen lock-screen SOS countdown & mandatory 4-digit PIN gate.
 * Forces over the Android lock screen and any foreground app/dashboard whenever
 * PanicService starts a countdown. Safe PIN disarms cleanly; Duress PIN hides
 * the screen immediately while silently escalating covert emergency dispatch.
 */
public class PanicCountdownActivity extends Activity {
    private static final String PREFS_NAME = "safetylink_prefs";
    private static final String KEY_SAFE_PIN = "sl_safe_pin";
    private static final String KEY_DURESS_PIN = "sl_duress_pin";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final StringBuilder enteredPin = new StringBuilder();

    private TextView countdownView;
    private TextView statusMessageView;
    private LinearLayout pinDotsRow;
    private final TextView[] pinBoxes = new TextView[4];
    private boolean closing = false;

    private final Runnable pollCountdownRunnable = new Runnable() {
        @Override
        public void run() {
            if (closing || isFinishing()) return;
            if (!PanicService.isCountdownActiveState()) {
                closing = true;
                finish();
                return;
            }
            int secs = PanicService.getSecondsRemainingState();
            if (countdownView != null) {
                countdownView.setText(String.valueOf(Math.max(0, secs)));
            }
            handler.postDelayed(this, 200);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Wake screen and display directly over lock screen & any active app
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        buildUi();
        handler.post(pollCountdownRunnable);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (countdownView != null) {
            countdownView.setText(String.valueOf(Math.max(0, PanicService.getSecondsRemainingState())));
        }
    }

    @Override
    public void onBackPressed() {
        // Disallow back-button dismissal while emergency countdown is active
        if (!PanicService.isCountdownActiveState()) {
            super.onBackPressed();
        } else {
            showPinError("PIN required to disarm SOS");
        }
    }

    @Override
    protected void onDestroy() {
        closing = true;
        handler.removeCallbacks(pollCountdownRunnable);
        super.onDestroy();
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        ));
    }

    private GradientDrawable roundedBox(int fillColor, int strokeColor, int strokeWidthDp, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fillColor);
        d.setCornerRadius(dp(radiusDp));
        if (strokeWidthDp > 0) {
            d.setStroke(dp(strokeWidthDp), strokeColor);
        }
        return d;
    }

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(Color.parseColor("#020617"));
        root.setPadding(dp(20), dp(42), dp(20), dp(28));

        // Top alert badge
        TextView badge = new TextView(this);
        badge.setText("CRITICAL SOS COUNTDOWN");
        badge.setTextColor(Color.parseColor("#FCA5A5"));
        badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        badge.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        badge.setPadding(dp(14), dp(6), dp(14), dp(6));
        badge.setBackground(roundedBox(Color.parseColor("#450A0A"), Color.parseColor("#EF4444"), 1, 20));
        root.addView(badge);

        // Giant countdown number
        countdownView = new TextView(this);
        countdownView.setText(String.valueOf(Math.max(0, PanicService.getSecondsRemainingState())));
        countdownView.setTextColor(Color.parseColor("#EF4444"));
        countdownView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 76);
        countdownView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        countdownView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams cdParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cdParams.topMargin = dp(12);
        countdownView.setLayoutParams(cdParams);
        root.addView(countdownView);

        // Subtitle
        TextView subtitle = new TextView(this);
        subtitle.setText("Enter your 4-digit Safe PIN to disarm");
        subtitle.setTextColor(Color.parseColor("#CBD5E1"));
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        subtitle.setTypeface(Typeface.DEFAULT_BOLD);
        subtitle.setGravity(Gravity.CENTER);
        root.addView(subtitle);

        // Error / helper line
        statusMessageView = new TextView(this);
        statusMessageView.setText("Emergency SMS, call & responder alerts armed");
        statusMessageView.setTextColor(Color.parseColor("#94A3B8"));
        statusMessageView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        statusMessageView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams msgParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        msgParams.topMargin = dp(6);
        msgParams.bottomMargin = dp(16);
        statusMessageView.setLayoutParams(msgParams);
        root.addView(statusMessageView);

        // 4-Digit PIN indicator row
        pinDotsRow = new LinearLayout(this);
        pinDotsRow.setOrientation(LinearLayout.HORIZONTAL);
        pinDotsRow.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams dotsParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        dotsParams.bottomMargin = dp(20);
        pinDotsRow.setLayoutParams(dotsParams);

        for (int i = 0; i < 4; i++) {
            TextView box = new TextView(this);
            box.setText("•");
            box.setTextColor(Color.parseColor("#475569"));
            box.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
            box.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
            box.setGravity(Gravity.CENTER);
            box.setBackground(roundedBox(Color.parseColor("#0F172A"), Color.parseColor("#334155"), 2, 14));
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(dp(54), dp(58));
            bp.leftMargin = dp(6);
            bp.rightMargin = dp(6);
            box.setLayoutParams(bp);
            pinBoxes[i] = box;
            pinDotsRow.addView(box);
        }
        root.addView(pinDotsRow);

        // 3x4 PIN Keypad
        GridLayout keypad = new GridLayout(this);
        keypad.setColumnCount(3);
        keypad.setRowCount(4);
        LinearLayout.LayoutParams gridParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        gridParams.topMargin = dp(4);
        keypad.setLayoutParams(gridParams);

        String[] keys = {"1", "2", "3", "4", "5", "6", "7", "8", "9", "CLR", "0", "DEL"};
        for (String key : keys) {
            Button btn = new Button(this);
            btn.setText(key);
            btn.setAllCaps(false);
            boolean isAction = "CLR".equals(key) || "DEL".equals(key);
            btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, isAction ? 14 : 22);
            btn.setTextColor(isAction ? Color.parseColor("#94A3B8") : Color.WHITE);
            btn.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
            btn.setBackground(roundedBox(
                    isAction ? Color.parseColor("#0F172A") : Color.parseColor("#1E293B"),
                    Color.parseColor("#334155"),
                    1,
                    16
            ));
            GridLayout.LayoutParams kp = new GridLayout.LayoutParams();
            kp.width = 0;
            kp.height = dp(60);
            kp.columnSpec = GridLayout.spec(GridLayout.UNDEFINED, 1f);
            kp.setMargins(dp(6), dp(6), dp(6), dp(6));
            btn.setLayoutParams(kp);

            btn.setOnClickListener(v -> handleKeyPress(key));
            keypad.addView(btn);
        }
        root.addView(keypad);

        setContentView(root);
    }

    private void handleKeyPress(String key) {
        if ("CLR".equals(key)) {
            enteredPin.setLength(0);
            refreshPinBoxes(false);
            return;
        }
        if ("DEL".equals(key)) {
            if (enteredPin.length() > 0) {
                enteredPin.deleteCharAt(enteredPin.length() - 1);
                refreshPinBoxes(false);
            }
            return;
        }
        if (enteredPin.length() >= 4) return;
        enteredPin.append(key);
        refreshPinBoxes(false);

        if (enteredPin.length() == 4) {
            verifyPin(enteredPin.toString());
        }
    }

    private void refreshPinBoxes(boolean isError) {
        for (int i = 0; i < 4; i++) {
            boolean filled = i < enteredPin.length();
            TextView box = pinBoxes[i];
            if (box == null) continue;
            if (isError) {
                box.setText("×");
                box.setTextColor(Color.parseColor("#F87171"));
                box.setBackground(roundedBox(Color.parseColor("#450A0A"), Color.parseColor("#EF4444"), 2, 14));
            } else if (filled) {
                box.setText("●");
                box.setTextColor(Color.parseColor("#34D399"));
                box.setBackground(roundedBox(Color.parseColor("#064E3B"), Color.parseColor("#10B981"), 2, 14));
            } else {
                box.setText("•");
                box.setTextColor(Color.parseColor("#475569"));
                box.setBackground(roundedBox(Color.parseColor("#0F172A"), Color.parseColor("#334155"), 2, 14));
            }
        }
    }

    private void verifyPin(String pin) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String configuredSafe = prefs.getString(KEY_SAFE_PIN, "").trim();
        String effectiveSafe = configuredSafe.length() >= 4 ? configuredSafe : "0000";
        String configuredDuress = prefs.getString(KEY_DURESS_PIN, "").trim();

        if (pin.equals(effectiveSafe)) {
            closing = true;
            Intent cancelIntent = new Intent(this, PanicService.class);
            cancelIntent.setAction(PanicService.ACTION_CANCEL_PANIC);
            cancelIntent.putExtra("pinVerified", true);
            startService(cancelIntent);
            finish();
            return;
        }

        if (!configuredDuress.isEmpty() && pin.equals(configuredDuress)) {
            // Covert Duress PIN: close screen immediately to look disarmed while silently firing SOS
            closing = true;
            Intent duressIntent = new Intent(this, PanicService.class);
            duressIntent.setAction(PanicService.ACTION_DURESS_DISPATCH);
            startService(duressIntent);
            finish();
            return;
        }

        showPinError("Incorrect PIN — countdown continues");
    }

    private void showPinError(String message) {
        refreshPinBoxes(true);
        if (statusMessageView != null) {
            statusMessageView.setText(message);
            statusMessageView.setTextColor(Color.parseColor("#F87171"));
        }
        vibrateError();
        if (pinDotsRow != null) {
            TranslateAnimation shake = new TranslateAnimation(-16, 16, 0, 0);
            shake.setDuration(55);
            shake.setRepeatCount(4);
            shake.setRepeatMode(TranslateAnimation.REVERSE);
            pinDotsRow.startAnimation(shake);
        }
        handler.postDelayed(() -> {
            enteredPin.setLength(0);
            refreshPinBoxes(false);
        }, 480);
    }

    private void vibrateError() {
        try {
            Vibrator vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(180, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                vibrator.vibrate(180);
            }
        } catch (Exception ignored) {}
    }
}
