import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const app = path.join(root, 'android/app/src/main');
const manifestPath = path.join(app, 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('BalanceWidgetProvider')) {
  manifest = manifest.replace('</application>', `
        <receiver
            android:name="id.uns.rekaptoll.BalanceWidgetProvider"
            android:exported="true"
            android:enabled="true"
            android:label="RekapToll UNS">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/rekaptoll_widget_info" />
        </receiver>
    </application>`);
  fs.writeFileSync(manifestPath, manifest);
}
const javaDir = path.join(app, 'java/id/uns/rekaptoll');
fs.mkdirSync(javaDir, {recursive:true});
fs.writeFileSync(path.join(javaDir,'BalanceWidgetProvider.java'), `package id.uns.rekaptoll;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.NumberFormat;
import java.util.Locale;
import java.util.Calendar;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class BalanceWidgetProvider extends AppWidgetProvider {
  private static final String PROJECT = "etoll-2027-production";
  private static final String API_KEY = "AIzaSyDsh5kHmVrkiXVExl9rc6ISx6g1SbSdXnQ";
  private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

  @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
    for (int id : ids) render(context, manager, id, "Memuat data...");
    refreshAll(context);
    schedule(context);
  }

  @Override public void onReceive(Context context, Intent intent) {
    super.onReceive(context, intent);
    if ("id.uns.rekaptoll.REFRESH".equals(intent.getAction())) refreshAll(context);
  }

  @Override public void onEnabled(Context context) { schedule(context); refreshAll(context); }

  @Override public void onDisabled(Context context) {
    Intent i = new Intent(context, BalanceWidgetProvider.class).setAction("id.uns.rekaptoll.REFRESH");
    PendingIntent pi = PendingIntent.getBroadcast(context, 71, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    if (am != null) am.cancel(pi);
  }

  private static void schedule(Context context) {
    Intent i = new Intent(context, BalanceWidgetProvider.class).setAction("id.uns.rekaptoll.REFRESH");
    PendingIntent pi = PendingIntent.getBroadcast(context, 71, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    if (am != null) am.setInexactRepeating(AlarmManager.RTC, System.currentTimeMillis() + 5*60*1000L, 30*60*1000L, pi);
  }

  private static void refreshAll(Context context) {
    AppWidgetManager manager = AppWidgetManager.getInstance(context);
    int[] ids = manager.getAppWidgetIds(new ComponentName(context, BalanceWidgetProvider.class));
    for (int id : ids) {
      render(context, manager, id, "Memperbarui...");
      final int widgetId = id;
      EXECUTOR.execute(() -> {
        String month = String.format(Locale.US, "%04d-%02d", Calendar.getInstance().get(Calendar.YEAR), Calendar.getInstance().get(Calendar.MONTH)+1);
        HttpURLConnection connection = null;
        try {
          String endpoint = "https://firestore.googleapis.com/v1/projects/" + PROJECT + "/databases/(default)/documents/monthlySummaries/" + month + "?key=" + API_KEY;
          connection = (HttpURLConnection) new URL(endpoint).openConnection();
          connection.setRequestMethod("GET");
          connection.setConnectTimeout(12000);
          connection.setReadTimeout(12000);
          int code = connection.getResponseCode();
          if (code != 200) throw new Exception("HTTP " + code);
          java.io.InputStream in = connection.getInputStream();
          java.util.Scanner scanner = new java.util.Scanner(in).useDelimiter("\\\\A");
          String body = scanner.hasNext() ? scanner.next() : "{}";
          JSONObject fields = new JSONObject(body).optJSONObject("fields");
          if (fields == null) throw new Exception("Ringkasan belum tersedia");
          double balance = number(fields.optJSONObject("closingBalance"));
          double deposits = number(fields.optJSONObject("depositTotal"));
          renderValues(context, AppWidgetManager.getInstance(context), widgetId, balance, deposits, month);
        } catch (Exception e) {
          render(context, AppWidgetManager.getInstance(context), widgetId, "Data belum tersedia · " + e.getMessage());
        } finally { if (connection != null) connection.disconnect(); }
      });
    }
  }

  private static double number(JSONObject field) {
    if (field == null) return 0;
    if (field.has("integerValue")) return field.optDouble("integerValue", 0);
    return field.optDouble("doubleValue", 0);
  }

  private static String rupiah(double amount) {
    NumberFormat f = NumberFormat.getCurrencyInstance(new Locale("id","ID"));
    f.setMaximumFractionDigits(0);
    return f.format(amount).replace("Rp", "Rp ");
  }

  private static void renderValues(Context c, AppWidgetManager m, int id, double balance, double deposits, String month) {
    RemoteViews v = base(c);
    v.setTextViewText(R.id.balance_value, rupiah(balance));
    v.setTextViewText(R.id.deposit_value, rupiah(deposits));
    v.setTextViewText(R.id.widget_period, "Periode " + month + " · diperbarui");
    v.setTextViewText(R.id.widget_status, balance < 0 ? "Perlu penggantian" : "Sisa kasbon");
    m.updateAppWidget(id, v);
  }

  private static void render(Context c, AppWidgetManager m, int id, String status) {
    RemoteViews v = base(c);
    v.setTextViewText(R.id.balance_value, "—");
    v.setTextViewText(R.id.deposit_value, "—");
    v.setTextViewText(R.id.widget_period, status);
    m.updateAppWidget(id, v);
  }

  private static RemoteViews base(Context c) {
    RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.rekaptoll_widget);
    Intent open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
    if (open != null) v.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(c, 72, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    Intent refresh = new Intent(c, BalanceWidgetProvider.class).setAction("id.uns.rekaptoll.REFRESH");
    v.setOnClickPendingIntent(R.id.widget_refresh, PendingIntent.getBroadcast(c, 73, refresh, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    return v;
  }
}
`);
const res = path.join(app,'res/xml');
fs.mkdirSync(res,{recursive:true});
fs.writeFileSync(path.join(res,'rekaptoll_widget_info.xml'), `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="180dp"
    android:minHeight="90dp"
    android:updatePeriodMillis="0"
    android:initialLayout="@layout/rekaptoll_widget"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen" />
`);
const layout = path.join(app,'res/layout');
fs.mkdirSync(layout,{recursive:true});
fs.writeFileSync(path.join(layout,'rekaptoll_widget.xml'), `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:padding="12dp"
    android:background="#101827">
    <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content" android:orientation="horizontal" android:gravity="center_vertical">
        <TextView android:layout_width="0dp" android:layout_height="wrap_content" android:layout_weight="1" android:text="RekapToll UNS" android:textColor="#FFFFFF" android:textStyle="bold" android:textSize="14sp"/>
        <TextView android:id="@+id/widget_refresh" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="↻ Perbarui" android:textColor="#93C5FD" android:textSize="12sp" android:padding="4dp"/>
    </LinearLayout>
    <LinearLayout android:layout_width="match_parent" android:layout_height="0dp" android:layout_weight="1" android:orientation="horizontal" android:gravity="center_vertical" android:paddingTop="6dp">
        <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content" android:layout_weight="1" android:orientation="vertical">
            <TextView android:id="@+id/widget_status" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Sisa kasbon" android:textColor="#A7B4C8" android:textSize="11sp"/>
            <TextView android:id="@+id/balance_value" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Rp —" android:textColor="#6EE7B7" android:textStyle="bold" android:textSize="17sp"/>
        </LinearLayout>
        <TextView android:layout_width="1dp" android:layout_height="42dp" android:background="#344155" android:text=""/>
        <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content" android:layout_weight="1" android:orientation="vertical" android:paddingStart="10dp">
            <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Pengisian bulan ini" android:textColor="#A7B4C8" android:textSize="11sp"/>
            <TextView android:id="@+id/deposit_value" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Rp —" android:textColor="#FFFFFF" android:textStyle="bold" android:textSize="17sp"/>
        </LinearLayout>
    </LinearLayout>
    <TextView android:id="@+id/widget_period" android:layout_width="match_parent" android:layout_height="wrap_content" android:text="Periode berjalan" android:textColor="#94A3B8" android:textSize="10sp"/>
</LinearLayout>
`);
console.log('Android widget sources configured');
