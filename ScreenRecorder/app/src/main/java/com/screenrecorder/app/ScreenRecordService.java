package com.screenrecorder.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Surface;
import android.view.WindowManager;
import android.widget.Toast;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class ScreenRecordService extends Service {
    private static final String TAG = "ScreenRecordService";

    public static final String ACTION_START = "com.screenrecorder.app.ACTION_START";
    public static final String ACTION_STOP = "com.screenrecorder.app.ACTION_STOP";
    public static final String ACTION_STATE_CHANGED = "com.screenrecorder.app.ACTION_STATE_CHANGED";

    public static final String EXTRA_RESULT_CODE = "result_code";
    public static final String EXTRA_RESULT_DATA = "result_data";
    public static final String EXTRA_RECORD_AUDIO = "record_audio";

    private static final String CHANNEL_ID = "screen_recorder_channel";
    private static final int NOTIFICATION_ID = 1001;
    public static final String RELATIVE_SAVE_DIR = Environment.DIRECTORY_MOVIES + "/ScreenRecorder";

    private static volatile boolean sRecording = false;
    private static volatile long sStartElapsedMs = 0L;
    private static volatile File sActiveLiveFile = null;

    public static boolean isRecording() {
        return sRecording;
    }

    public static long getStartElapsedMs() {
        return sStartElapsedMs;
    }

    public static File getActiveLiveFile() {
        return sActiveLiveFile;
    }

    private final Object recordLock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private MediaProjectionManager projectionManager;
    private MediaProjection mediaProjection;
    private Fmp4ScreenRecorder fmp4Recorder;
    private VirtualDisplay virtualDisplay;
    private PowerManager.WakeLock wakeLock;

    private File currentLiveFile;
    private String currentFileName;
    private boolean shutdownReceiverRegistered = false;

    private final MediaProjection.Callback projectionCallback = new MediaProjection.Callback() {
        @Override
        public void onStop() {
            Log.i(TAG, "MediaProjection stopped by system/user");
            stopAndSaveSynchronously("系统停止录屏", false);
            stopSelf();
        }
    };

    /**
     * 监听系统关机与重启广播：
     * 录制全程已按 ~1 秒 fMP4 分片实时 fsync 落盘至本地私有目录，
     * 关机瞬间仅需极速刷出最后一个不足 1 秒的缓冲片即可返回，不阻塞 MediaStore IPC；
     * 重启后由 BootSyncReceiver 或打开 App 时自动导出至系统相册 Movies/ScreenRecorder。
     */
    private final BroadcastReceiver shutdownReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent != null ? intent.getAction() : "";
            Log.w(TAG, "Received power-off/reboot broadcast: " + action);
            stopAndSaveSynchronously("关机/重启实时保存", true);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        projectionManager = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        createNotificationChannel();
        registerShutdownReceiver();
    }

    private void registerShutdownReceiver() {
        if (shutdownReceiverRegistered) return;
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_SHUTDOWN);
        filter.addAction("android.intent.action.QUICKBOOT_POWEROFF");
        filter.addAction("com.htc.intent.action.QUICKBOOT_POWEROFF");
        filter.setPriority(IntentFilter.SYSTEM_HIGH_PRIORITY);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(shutdownReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            registerReceiver(shutdownReceiver, filter);
        }
        shutdownReceiverRegistered = true;
        Log.i(TAG, "Shutdown/reboot receiver registered");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopAndSaveSynchronously("手动停止保存", false);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_START.equals(action)) {
            startForegroundCompat();
            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
            Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
            boolean recordAudio = intent.getBooleanExtra(EXTRA_RECORD_AUDIO, false);
            if (resultCode != Activity.RESULT_OK || resultData == null) {
                showToast("未获得录屏授权");
                stopSelf();
                return START_NOT_STICKY;
            }
            startRecording(resultCode, resultData, recordAudio);
        }
        return START_NOT_STICKY;
    }

    private void startForegroundCompat() {
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void startRecording(int resultCode, Intent resultData, boolean wantAudio) {
        synchronized (recordLock) {
            if (sRecording) {
                Log.i(TAG, "Already recording");
                return;
            }
            try {
                acquireWakeLock();
                mediaProjection = projectionManager.getMediaProjection(resultCode, resultData);
                if (mediaProjection == null) {
                    throw new IllegalStateException("MediaProjection is null");
                }
                mediaProjection.registerCallback(projectionCallback, mainHandler);

                DisplayMetrics metrics = new DisplayMetrics();
                WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
                wm.getDefaultDisplay().getRealMetrics(metrics);

                int[] size = chooseAlignedSize(metrics.widthPixels, metrics.heightPixels);
                int width = size[0];
                int height = size[1];
                int dpi = metrics.densityDpi;

                boolean enableAudio = wantAudio
                        && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;

                currentLiveFile = RecordingStorageHelper.createLiveOutputFile(this);
                currentFileName = currentLiveFile.getName();
                sActiveLiveFile = currentLiveFile;

                fmp4Recorder = new Fmp4ScreenRecorder(currentLiveFile, width, height, enableAudio);
                Surface inputSurface = fmp4Recorder.prepare();

                virtualDisplay = mediaProjection.createVirtualDisplay(
                        "ScreenRecorderDisplay",
                        width,
                        height,
                        dpi,
                        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                        inputSurface,
                        null,
                        null
                );

                fmp4Recorder.start();
                sRecording = true;
                sStartElapsedMs = SystemClock.elapsedRealtime();
                notifyStateChanged();
                showToast("开始实时流式录屏（每 1 秒自动落盘）");
                Log.i(TAG, "fMP4 recording started: " + currentLiveFile.getAbsolutePath()
                        + " (" + width + "x" + height + ", audio=" + fmp4Recorder.isAudioActive() + ")");
            } catch (Exception e) {
                Log.e(TAG, "Failed to start recording", e);
                cleanupFailedStart();
                showToast("启动录屏失败：" + e.getMessage());
                stopSelf();
            }
        }
    }

    /** 将分辨率限制在 1080p 以内并对齐 16 的倍数，兼容绝大多数硬件 H.264 编码器。 */
    private static int[] chooseAlignedSize(int rawWidth, int rawHeight) {
        int w = Math.max(320, rawWidth);
        int h = Math.max(320, rawHeight);
        int shortEdge = Math.min(w, h);
        int longEdge = Math.max(w, h);
        float scale = 1.0f;
        if (shortEdge > 1080) {
            scale = Math.min(scale, 1080f / shortEdge);
        }
        if (longEdge > 1920) {
            scale = Math.min(scale, 1920f / longEdge);
        }
        int targetW = ((int) (w * scale) / 16) * 16;
        int targetH = ((int) (h * scale) / 16) * 16;
        return new int[]{Math.max(320, targetW), Math.max(320, targetH)};
    }

    /**
     * 同步停止实时流式录制并刷盘收尾。
     * 非关机场景直接导出至系统相册；关机场景仅做极速落盘，开机后自动同步至相册。
     */
    private void stopAndSaveSynchronously(String reason, boolean isShutdown) {
        synchronized (recordLock) {
            if (!sRecording) {
                return;
            }
            sRecording = false;
            sStartElapsedMs = 0L;
            File finishedFile = currentLiveFile;
            String savedName = currentFileName;
            currentLiveFile = null;
            sActiveLiveFile = null;

            Log.i(TAG, "Stopping fMP4 recording, reason=" + reason + ", file=" + savedName + ", shutdown=" + isShutdown);

            // 1. 先停止屏幕采集
            if (virtualDisplay != null) {
                try {
                    virtualDisplay.release();
                } catch (Exception e) {
                    Log.w(TAG, "release virtualDisplay error", e);
                }
                virtualDisplay = null;
            }

            // 2. 停止编码器并把最后不足 1 秒的缓冲刷盘关闭（关机场景限 500ms，避免拖慢或超时）
            boolean hasFragments = false;
            if (fmp4Recorder != null) {
                hasFragments = fmp4Recorder.stopSynchronously(isShutdown ? 500L : 2000L);
                fmp4Recorder = null;
            }

            // 3. 释放 MediaProjection
            if (mediaProjection != null) {
                try {
                    mediaProjection.unregisterCallback(projectionCallback);
                } catch (Exception ignored) {}
                try {
                    mediaProjection.stop();
                } catch (Exception ignored) {}
                mediaProjection = null;
            }

            // 4. 校验文件有效性；非关机场景立即导出至相册，关机场景留待开机自动导出
            boolean savedOk = false;
            if (finishedFile != null && finishedFile.exists()) {
                if (isShutdown) {
                    savedOk = hasFragments || FragmentedMp4Muxer.validateAndRepairTail(finishedFile);
                    if (!savedOk) {
                        finishedFile.delete();
                    }
                } else {
                    savedOk = RecordingStorageHelper.exportSingleFileToGallery(this, finishedFile);
                    // 若 MediaStore 暂时导出失败，只要本地 fMP4 合法仍算保存成功，下次打开自动同步
                    if (!savedOk && finishedFile.exists() && FragmentedMp4Muxer.validateAndRepairTail(finishedFile)) {
                        savedOk = true;
                    }
                }
            }

            String time = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());
            String summary;
            if (savedOk) {
                summary = isShutdown
                        ? ("[" + time + "] " + reason + "已落盘（开机自动同步相册）：" + savedName)
                        : ("[" + time + "] " + reason + "成功：" + savedName);
            } else {
                summary = "[" + time + "] " + reason + "失败（录制时长过短或无有效帧）";
            }
            RecordPrefs.saveLastResultSync(this, summary);
            Log.i(TAG, "Save finished: " + summary);

            releaseWakeLock();
            stopForeground(true);
            notifyStateChanged();
            if (!isShutdown) {
                showToast(savedOk ? ("视频已保存：" + savedName) : "录制时间过短，未生成有效视频");
            }
        }
    }

    private void cleanupFailedStart() {
        sRecording = false;
        sStartElapsedMs = 0L;
        sActiveLiveFile = null;
        if (virtualDisplay != null) {
            try { virtualDisplay.release(); } catch (Exception ignored) {}
            virtualDisplay = null;
        }
        if (fmp4Recorder != null) {
            fmp4Recorder.releaseOnFailedStart();
            fmp4Recorder = null;
        }
        if (currentLiveFile != null && currentLiveFile.exists()) {
            currentLiveFile.delete();
            currentLiveFile = null;
        }
        if (mediaProjection != null) {
            try { mediaProjection.unregisterCallback(projectionCallback); } catch (Exception ignored) {}
            try { mediaProjection.stop(); } catch (Exception ignored) {}
            mediaProjection = null;
        }
        releaseWakeLock();
        stopForeground(true);
        notifyStateChanged();
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ScreenRecorder:RecordingLock");
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Exception e) {
            Log.w(TAG, "acquireWakeLock failed", e);
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    private void notifyStateChanged() {
        Intent intent = new Intent(ACTION_STATE_CHANGED);
        intent.setPackage(getPackageName());
        sendBroadcast(intent);
    }

    private void showToast(final String msg) {
        mainHandler.post(() -> Toast.makeText(getApplicationContext(), msg, Toast.LENGTH_SHORT).show());
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    getString(R.string.notif_channel_name),
                    NotificationManager.IMPORTANCE_LOW
            );
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification() {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent openPi = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        Intent stopIntent = new Intent(this, ScreenRecordService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 1, stopIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        builder.setSmallIcon(R.drawable.ic_record_notif)
                .setContentTitle(getString(R.string.notif_title))
                .setContentText(getString(R.string.notif_content))
                .setContentIntent(openPi)
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(
                        R.drawable.ic_record_notif,
                        getString(R.string.notif_action_stop),
                        stopPi
                ).build());

        return builder.build();
    }

    @Override
    public void onDestroy() {
        stopAndSaveSynchronously("服务退出实时保存", false);
        if (shutdownReceiverRegistered) {
            try {
                unregisterReceiver(shutdownReceiver);
            } catch (Exception ignored) {}
            shutdownReceiverRegistered = false;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
