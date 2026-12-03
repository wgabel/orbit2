package org.orbit3.stress;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.os.Bundle;
import android.media.AudioManager;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

public final class MainActivity extends Activity {
    static { System.loadLibrary("orbit_probe"); }
    private static native long nativeCreate();
    private static native String nativeRun(long handle, int voices, int seconds, int buffer, int mode, int algorithm, int execution);
    private static native void nativeCancel(long handle);
    private static native void nativeDestroy(long handle);

    // Only the UI thread manages this handle. The worker borrows it until
    // completion; cancellation is atomic. Destruction follows worker return.
    private long handle;
    private Button start;
    private Button stop;
    private Button reference;
    private TextView report;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(20 * getResources().getDisplayMetrics().density);
        content.setPadding(padding, padding, padding, padding);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(content);
        setContentView(scroll);

        TextView title = new TextView(this);
        title.setText("Orbit 3 • Android audio test\nStart with low speaker volume.");
        content.addView(title);
        EditText voices = field(content, "Oscillators (1–512)", "32");
        EditText seconds = field(content, "Duration (seconds, 1–1800)", "10");
        EditText buffer = field(content, "Requested buffer frames (0 = default)", "0");
        CheckBox audible = new CheckBox(this);
        audible.setText("Audible stress tone (880 Hz)");
        audible.setChecked(true);
        content.addView(audible);
        TextView algorithmLabel = new TextView(this);
        algorithmLabel.setText("Oscillator calculation");
        content.addView(algorithmLabel);
        Spinner algorithm = new Spinner(this);
        ArrayAdapter<String> algorithms = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item,
                new String[]{"Direct sine", "Interpolated table", "Fixed-point table"});
        algorithms.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        algorithm.setAdapter(algorithms);
        algorithm.setSelection(2);
        content.addView(algorithm);
        CheckBox fuse = new CheckBox(this);
        fuse.setText("Combine oscillator/gain/output loops");
        fuse.setChecked(true);
        content.addView(fuse);
        reference = new Button(this);
        reference.setText("Play reference tone (5 seconds)");
        content.addView(reference);
        start = new Button(this);
        start.setText("Start stress test");
        content.addView(start);
        stop = new Button(this);
        stop.setText("Stop");
        stop.setEnabled(false);
        content.addView(stop);
        Button copy = new Button(this);
        copy.setText("Copy report");
        content.addView(copy);
        report = new TextView(this);
        report.setTextIsSelectable(true);
        content.addView(report);

        start.setOnClickListener(v -> {
            try {
                int n = Integer.parseInt(voices.getText().toString());
                int duration = Integer.parseInt(seconds.getText().toString());
                int frames = Integer.parseInt(buffer.getText().toString());
                if (n < 1 || n > 512 || duration < 1 || duration > 1800 || frames < 0 || frames > 8192)
                    throw new IllegalArgumentException();
                launch(n, duration, frames, audible.isChecked() ? 1 : 0, algorithm.getSelectedItemPosition(), fuse.isChecked() ? 1 : 0);
            } catch (IllegalArgumentException ex) {
                report.setText("Enter values within the displayed ranges.");
            }
        });
        reference.setOnClickListener(v -> launch(1, 5, 0, 2, algorithm.getSelectedItemPosition(), fuse.isChecked() ? 1 : 0));
        stop.setOnClickListener(v -> cancel());
        copy.setOnClickListener(v -> {
            ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(ClipData.newPlainText("Orbit 3 report", report.getText()));
        });
    }

    private EditText field(LinearLayout parent, String label, String value) {
        TextView text = new TextView(this);
        text.setText(label);
        parent.addView(text);
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_NUMBER);
        input.setText(value);
        parent.addView(input);
        return input;
    }

    private void launch(int voices, int seconds, int buffer, int mode, int algorithm, int execution) {
        if (handle != 0) return;
        final long current = nativeCreate();
        handle = current;
        start.setEnabled(false);
        reference.setEnabled(false);
        stop.setEnabled(true);
        report.setText("Playing…");
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        new Thread(() -> {
            String result = nativeRun(current, voices, seconds, buffer, mode, algorithm, execution);
            runOnUiThread(() -> {
                nativeDestroy(current);
                handle = 0;
                getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                start.setEnabled(true);
                reference.setEnabled(true);
                stop.setEnabled(false);
                report.setText(result);
            });
        }, "orbit-audio-test").start();
    }

    private void cancel() {
        if (handle != 0) nativeCancel(handle);
    }

    @Override protected void onStop() {
        cancel();
        super.onStop();
    }
}
