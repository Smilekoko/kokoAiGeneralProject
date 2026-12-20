package com.screenrecorder.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * 开机后自动扫描实时录制目录，将上次关机或异常断电前已实时落盘的 fMP4 视频
 * 校验修复尾部并导出到系统相册 Movies/ScreenRecorder。
 */
public class BootSyncReceiver extends BroadcastReceiver {
    private static final String TAG = "BootSyncReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            return;
        }
        final PendingResult pendingResult = goAsync();
        final Context appContext = context.getApplicationContext();
        new Thread(() -> {
            try {
                List<String> synced = RecordingStorageHelper.syncPendingRecordingsToGallery(
                        appContext,
                        ScreenRecordService.getActiveLiveFile()
                );
                if (!synced.isEmpty()) {
                    String time = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());
                    String lastName = synced.get(synced.size() - 1);
                    String msg = "[" + time + "] 开机自动恢复并同步至相册（" + synced.size() + "个）：" + lastName;
                    RecordPrefs.saveLastResultSync(appContext, msg);
                    Log.i(TAG, msg);
                }
            } catch (Exception e) {
                Log.e(TAG, "Boot sync failed", e);
            } finally {
                pendingResult.finish();
            }
        }, "BootSyncThread").start();
    }
}
