package com.screenrecorder.app;

import android.Manifest;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.text.TextUtils;
import android.text.format.Formatter;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final int REQ_SCREEN_CAPTURE = 100;
    private static final int REQ_RUNTIME_PERMS = 101;
    private static final int REQ_MANUAL_PERMS = 102;

    private TextView tvStatus;
    private TextView tvTimer;
    private TextView tvLastSave;
    private TextView tvPermSummary;
    private TextView tvEmptyRecords;
    private Switch switchAudio;
    private Button btnToggleRecord;
    private LinearLayout llRecordsContainer;

    private MediaProjectionManager projectionManager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean stateReceiverRegistered = false;

    private final Runnable timerRunnable = new Runnable() {
        @Override
        public void run() {
            if (ScreenRecordService.isRecording()) {
                long elapsedSec = Math.max(0L, (SystemClock.elapsedRealtime() - ScreenRecordService.getStartElapsedMs()) / 1000L);
                tvTimer.setText(formatDuration(elapsedSec));
                handler.postDelayed(this, 500L);
            } else {
                tvTimer.setText("00:00:00");
            }
        }
    };

    private final BroadcastReceiver stateReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            refreshUi();
            loadSavedVideos();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        projectionManager = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);

        tvStatus = findViewById(R.id.tv_status);
        tvTimer = findViewById(R.id.tv_timer);
        tvLastSave = findViewById(R.id.tv_last_save);
        tvPermSummary = findViewById(R.id.tv_perm_summary);
        tvEmptyRecords = findViewById(R.id.tv_empty_records);
        switchAudio = findViewById(R.id.switch_audio);
        btnToggleRecord = findViewById(R.id.btn_toggle_record);
        llRecordsContainer = findViewById(R.id.ll_records_container);

        switchAudio.setChecked(RecordPrefs.isRecordAudio(this));
        switchAudio.setOnCheckedChangeListener((buttonView, isChecked) -> {
            RecordPrefs.setRecordAudio(this, isChecked);
            refreshPermissionSummary();
        });

        btnToggleRecord.setOnClickListener(v -> {
            if (ScreenRecordService.isRecording()) {
                stopRecording();
            } else {
                startRecordingFlow();
            }
        });

        findViewById(R.id.btn_request_perms).setOnClickListener(v -> requestAllHelpfulPermissions());
        findViewById(R.id.btn_app_settings).setOnClickListener(v -> openAppSettings());
        findViewById(R.id.btn_refresh_list).setOnClickListener(v -> syncLiveAndLoadVideos());
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (!stateReceiverRegistered) {
            IntentFilter filter = new IntentFilter(ScreenRecordService.ACTION_STATE_CHANGED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(stateReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(stateReceiver, filter);
            }
            stateReceiverRegistered = true;
        }
        refreshUi();
        syncLiveAndLoadVideos();
    }

    @Override
    protected void onStop() {
        handler.removeCallbacks(timerRunnable);
        if (stateReceiverRegistered) {
            try {
                unregisterReceiver(stateReceiver);
            } catch (Exception ignored) {}
            stateReceiverRegistered = false;
        }
        super.onStop();
    }

    private void startRecordingFlow() {
        List<String> missing = getRequiredPermissionsForRecording();
        if (!missing.isEmpty()) {
            requestPermissions(missing.toArray(new String[0]), REQ_RUNTIME_PERMS);
            return;
        }
        launchScreenCapturePrompt();
    }

    private List<String> getRequiredPermissionsForRecording() {
        List<String> needed = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (!hasPerm(Manifest.permission.POST_NOTIFICATIONS)) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
        }
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            if (!hasPerm(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }
        if (switchAudio.isChecked() && !hasPerm(Manifest.permission.RECORD_AUDIO)) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        return needed;
    }

    private void requestAllHelpfulPermissions() {
        List<String> perms = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (!hasPerm(Manifest.permission.POST_NOTIFICATIONS)) perms.add(Manifest.permission.POST_NOTIFICATIONS);
            if (!hasPerm(Manifest.permission.READ_MEDIA_VIDEO)) perms.add(Manifest.permission.READ_MEDIA_VIDEO);
        } else {
            if (!hasPerm(Manifest.permission.READ_EXTERNAL_STORAGE)) perms.add(Manifest.permission.READ_EXTERNAL_STORAGE);
            if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P && !hasPerm(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
                perms.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }
        if (!hasPerm(Manifest.permission.RECORD_AUDIO)) {
            perms.add(Manifest.permission.RECORD_AUDIO);
        }
        if (perms.isEmpty()) {
            Toast.makeText(this, "基础权限均已授予；点击“开始录屏”即可授权录屏", Toast.LENGTH_SHORT).show();
        } else {
            requestPermissions(perms.toArray(new String[0]), REQ_MANUAL_PERMS);
        }
    }

    private void launchScreenCapturePrompt() {
        if (projectionManager == null) {
            Toast.makeText(this, "当前设备不支持录屏", Toast.LENGTH_SHORT).show();
            return;
        }
        Intent captureIntent = projectionManager.createScreenCaptureIntent();
        startActivityForResult(captureIntent, REQ_SCREEN_CAPTURE);
    }

    private void stopRecording() {
        Intent intent = new Intent(this, ScreenRecordService.class);
        intent.setAction(ScreenRecordService.ACTION_STOP);
        startService(intent);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        refreshPermissionSummary();
        loadSavedVideos();

        if (requestCode == REQ_RUNTIME_PERMS) {
            // Android 9 及以下必须有存储写入权限才能保存文件
            if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P && !hasPerm(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
                Toast.makeText(this, "请授予存储权限以保存录屏视频", Toast.LENGTH_SHORT).show();
                return;
            }
            if (switchAudio.isChecked() && !hasPerm(Manifest.permission.RECORD_AUDIO)) {
                Toast.makeText(this, "未授予麦克风权限，将仅录制画面", Toast.LENGTH_SHORT).show();
                switchAudio.setChecked(false);
            }
            launchScreenCapturePrompt();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SCREEN_CAPTURE) {
            if (resultCode == RESULT_OK && data != null) {
                Intent serviceIntent = new Intent(this, ScreenRecordService.class);
                serviceIntent.setAction(ScreenRecordService.ACTION_START);
                serviceIntent.putExtra(ScreenRecordService.EXTRA_RESULT_CODE, resultCode);
                serviceIntent.putExtra(ScreenRecordService.EXTRA_RESULT_DATA, data);
                serviceIntent.putExtra(ScreenRecordService.EXTRA_RECORD_AUDIO,
                        switchAudio.isChecked() && hasPerm(Manifest.permission.RECORD_AUDIO));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(serviceIntent);
                } else {
                    startService(serviceIntent);
                }
            } else {
                Toast.makeText(this, "已取消录屏授权", Toast.LENGTH_SHORT).show();
            }
        }
    }

    private void refreshUi() {
        boolean recording = ScreenRecordService.isRecording();
        tvStatus.setText(recording ? R.string.status_recording : R.string.status_idle);
        btnToggleRecord.setText(recording ? R.string.btn_stop : R.string.btn_start);
        btnToggleRecord.setBackgroundResource(recording ? R.drawable.bg_btn_stop : R.drawable.bg_btn_start);
        switchAudio.setEnabled(!recording);

        handler.removeCallbacks(timerRunnable);
        if (recording) {
            handler.post(timerRunnable);
        } else {
            tvTimer.setText("00:00:00");
        }

        String lastMsg = RecordPrefs.getLastResult(this);
        if (!TextUtils.isEmpty(lastMsg)) {
            tvLastSave.setVisibility(View.VISIBLE);
            tvLastSave.setText(lastMsg);
        } else {
            tvLastSave.setVisibility(View.GONE);
        }
        refreshPermissionSummary();
    }

    private void refreshPermissionSummary() {
        StringBuilder sb = new StringBuilder();
        sb.append("• 录屏权限：点击“开始录屏”时由系统弹窗手动确认\n");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            sb.append("• 通知权限（前台状态栏显示）：").append(permState(Manifest.permission.POST_NOTIFICATIONS)).append("\n");
            sb.append("• 视频读取权限（列表查看）：").append(permState(Manifest.permission.READ_MEDIA_VIDEO)).append("\n");
        } else if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            sb.append("• 存储写入权限：").append(permState(Manifest.permission.WRITE_EXTERNAL_STORAGE)).append("\n");
        } else {
            sb.append("• 视频存储：Android 10+ 写入系统 Movies/ScreenRecorder（免写权限）\n");
        }
        sb.append("• 麦克风权限（可选）：").append(permState(Manifest.permission.RECORD_AUDIO));
        tvPermSummary.setText(sb.toString());
    }

    private String permState(String perm) {
        return hasPerm(perm) ? getString(R.string.perm_granted) : getString(R.string.perm_not_granted);
    }

    private boolean hasPerm(String perm) {
        return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
    }

    private void openAppSettings() {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.fromParts("package", getPackageName(), null));
        startActivity(intent);
    }

    private void syncLiveAndLoadVideos() {
        final Context appContext = getApplicationContext();
        new Thread(() -> {
            List<String> synced = RecordingStorageHelper.syncPendingRecordingsToGallery(
                    appContext,
                    ScreenRecordService.getActiveLiveFile()
            );
            if (!synced.isEmpty()) {
                String time = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());
                String lastName = synced.get(synced.size() - 1);
                RecordPrefs.saveLastResultSync(
                        appContext,
                        "[" + time + "] 已从实时流缓存恢复并同步至相册：" + lastName
                );
            }
            handler.post(() -> {
                if (!isFinishing() && !isDestroyed()) {
                    refreshUi();
                    loadSavedVideos();
                }
            });
        }, "SyncLiveRecordingsThread").start();
    }

    private void loadSavedVideos() {
        llRecordsContainer.removeAllViews();
        List<VideoItem> items = queryRecordedVideos();
        if (items.isEmpty()) {
            tvEmptyRecords.setVisibility(View.VISIBLE);
            return;
        }
        tvEmptyRecords.setVisibility(View.GONE);
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US);
        int pad = Math.round(10 * getResources().getDisplayMetrics().density);

        for (final VideoItem item : items) {
            TextView row = new TextView(this);
            String info = item.name + "\n"
                    + Formatter.formatFileSize(this, item.size)
                    + "  |  " + sdf.format(new Date(item.dateAddedSec * 1000L));
            row.setText(info);
            row.setTextColor(0xFF1E293B);
            row.setTextSize(13f);
            row.setPadding(pad, pad, pad, pad);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setBackgroundColor(0xFFF8FAFC);

            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
            );
            lp.topMargin = Math.round(6 * getResources().getDisplayMetrics().density);
            row.setLayoutParams(lp);
            row.setOnClickListener(v -> playVideo(item.uri));
            llRecordsContainer.addView(row);
        }
    }

    private List<VideoItem> queryRecordedVideos() {
        List<VideoItem> list = new ArrayList<>();
        String[] projection = new String[]{
                MediaStore.Video.Media._ID,
                MediaStore.Video.Media.DISPLAY_NAME,
                MediaStore.Video.Media.SIZE,
                MediaStore.Video.Media.DATE_ADDED
        };
        String selection = MediaStore.Video.Media.DISPLAY_NAME + " LIKE ?";
        String[] selectionArgs = new String[]{"ScreenRec_%.mp4"};
        String sortOrder = MediaStore.Video.Media.DATE_ADDED + " DESC";

        try (Cursor cursor = getContentResolver().query(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                selectionArgs,
                sortOrder)) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID);
                int nameCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DISPLAY_NAME);
                int sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.SIZE);
                int dateCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_ADDED);
                while (cursor.moveToNext() && list.size() < 20) {
                    long id = cursor.getLong(idCol);
                    String name = cursor.getString(nameCol);
                    long size = cursor.getLong(sizeCol);
                    long dateSec = cursor.getLong(dateCol);
                    Uri uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id);
                    list.add(new VideoItem(uri, name, size, dateSec));
                }
            }
        } catch (Exception ignored) {
        }
        return list;
    }

    private void playVideo(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "video/mp4");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "未找到可用的视频播放器", Toast.LENGTH_SHORT).show();
        }
    }

    private static String formatDuration(long totalSeconds) {
        long h = totalSeconds / 3600L;
        long m = (totalSeconds % 3600L) / 60L;
        long s = totalSeconds % 60L;
        return String.format(Locale.US, "%02d:%02d:%02d", h, m, s);
    }

    private static final class VideoItem {
        final Uri uri;
        final String name;
        final long size;
        final long dateAddedSec;

        VideoItem(Uri uri, String name, long size, long dateAddedSec) {
            this.uri = uri;
            this.name = name;
            this.size = size;
            this.dateAddedSec = dateAddedSec;
        }
    }
}
