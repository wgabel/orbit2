package org.orbit2.oboestress;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.os.Bundle;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.WindowManager;
import android.widget.*;
import android.view.View;

public final class MainActivity extends Activity {
    static { System.loadLibrary("orbit_stress"); }
    private static native String nativeStart(int voices, int bursts);
    private static native String nativeReport();
    private static native void nativeStop();

    private static final Integer[] VOICES={1,8,16,32,64,96,128,192,256};
    private static final Integer[] BURSTS={2,4,8};
    private static final Integer[] SECONDS={20,60};
    private final Handler handler=new Handler(Looper.getMainLooper());
    private Spinner voices, bursts, seconds;
    private Button start, stop;
    private TextView report;
    private boolean running;
    private long started, durationMs;
    private String latest="";
    private final Runnable tick=new Runnable() {
        @Override public void run() {
            if(!running) return;
            if(SystemClock.elapsedRealtime()-started>=durationMs) finishTrial();
            else { updateReport(); handler.postDelayed(this,1000); }
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setVolumeControlStream(android.media.AudioManager.STREAM_MUSIC);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ScrollView scroll=new ScrollView(this);
        LinearLayout layout=new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int p=(int)(16*getResources().getDisplayMetrics().density);
        layout.setPadding(p,p,p,p);
        scroll.addView(layout);
        setContentView(scroll);
        TextView title=new TextView(this);
        title.setText("Orbit 2 · Oboe stress test"); title.setTextSize(24); layout.addView(title);
        label(layout,"Synthetic audio workload. Start with low media volume. Use the same audio route for comparisons.");
        voices=selector(layout,"DSP voices",VOICES,4);
        bursts=selector(layout,"Requested buffer (bursts)",BURSTS,0);
        seconds=selector(layout,"Trial duration (seconds)",SECONDS,0);
        start=new Button(this); start.setText("Start trial"); layout.addView(start);
        stop=new Button(this); stop.setText("Stop trial"); layout.addView(stop); stop.setEnabled(false);
        Button copy=new Button(this); copy.setText("Copy report"); layout.addView(copy);
        report=new TextView(this); report.setTextIsSelectable(true); report.setText("Ready."); layout.addView(report);
        start.setOnClickListener(v->beginTrial());
        stop.setOnClickListener(v->finishTrial());
        copy.setOnClickListener(v->{
            if(running) updateReport();
            ClipboardManager cm=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
            cm.setPrimaryClip(ClipData.newPlainText("Oboe stress report",latest));
            Toast.makeText(this,"Report copied",Toast.LENGTH_SHORT).show();
        });
    }

    private void label(LinearLayout layout,String value) {
        TextView t=new TextView(this); t.setText(value); layout.addView(t);
    }
    private Spinner selector(LinearLayout layout,String title,Integer[] values,int selected) {
        label(layout,title);
        Spinner s=new Spinner(this);
        ArrayAdapter<Integer> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_item,values);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        s.setAdapter(adapter); s.setSelection(selected); layout.addView(s); return s;
    }
    private void beginTrial() {
        if(running) return;
        String error=nativeStart((Integer)voices.getSelectedItem(),(Integer)bursts.getSelectedItem());
        if(!error.isEmpty()) { latest=error; report.setText(error); return; }
        durationMs=1000L*(Integer)seconds.getSelectedItem();
        started=SystemClock.elapsedRealtime(); running=true;
        controls(); updateReport(); handler.postDelayed(tick,1000);
    }
    private void controls() {
        start.setEnabled(!running); stop.setEnabled(running);
        voices.setEnabled(!running); bursts.setEnabled(!running); seconds.setEnabled(!running);
    }
    private void updateReport() {
        long elapsed=SystemClock.elapsedRealtime()-started;
        latest="Device: "+Build.MANUFACTURER+" "+Build.MODEL+" / Android "+Build.VERSION.RELEASE+
            "\nState: "+(running?"running":"stopped")+"\nWall seconds: "+(elapsed/1000.0)+
            "\nRequested trial seconds: "+(durationMs/1000)+"\n"+nativeReport();
        report.setText(latest);
    }
    private void finishTrial() {
        if(!running) return;
        handler.removeCallbacks(tick); nativeStop(); running=false; controls(); updateReport();
    }
    @Override protected void onPause() { finishTrial(); super.onPause(); }
    @Override protected void onDestroy() { handler.removeCallbacks(tick); nativeStop(); super.onDestroy(); }
}
