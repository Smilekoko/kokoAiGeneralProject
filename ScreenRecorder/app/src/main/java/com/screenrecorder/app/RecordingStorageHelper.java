package com.screenrecorder.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * 实时录制本地缓存与系统相册（Movies/ScreenRecorder）导出同步工具。
 *
 * <p>录制期间直接写入应用私有目录的真实文件，不挂 MediaStore IS_PENDING=1，
 * 避免关机/异常重启时 MediaProvider 提前停服导致视频永远停留在 .pending 隐藏文件。
 * 正常停止、下次开机或打开 App 时，自动校验修复文件尾并导出到系统相册。
 */
public final class RecordingStorageHelper {
    private static final String TAG = "RecordingStorage";
    private static final String LIVE_DIR_NAME = "LiveRecordings";
    private static final Object SYNC_LOCK = new Object();

    private RecordingStorageHelper() {}

    public static File getLiveRecordingsDir(Context context) throws IOException {
        File base = context.getExternalFilesDir(Environment.DIRECTORY_MOVIES);
        if (base == null) {
            base = context.getFilesDir();
        }
        File dir = new File(base, LIVE_DIR_NAME);
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("无法创建实时录制缓存目录: " + dir.getAbsolutePath());
        }
        return dir;
    }

    public static File createLiveOutputFile(Context context) throws IOException {
        File dir = getLiveRecordingsDir(context);
        String timeStamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
        String name = "ScreenRec_" + timeStamp + ".mp4";
        File file = new File(dir, name);
        int suffix = 1;
        while (file.exists()) {
            file = new File(dir, "ScreenRec_" + timeStamp + "_" + suffix + ".mp4");
            suffix++;
        }
        return file;
    }

    /**
     * 扫描私有实时录制目录，将所有非当前录制中的有效 fMP4 文件校验修复尾部后导出到系统相册。
     *
     * @param activeFile 当前正在录制的文件（需跳过），无录制时传 null
     * @return 成功导出到相册的文件名列表
     */
    public static List<String> syncPendingRecordingsToGallery(Context context, File activeFile) {
        List<String> exportedNames = new ArrayList<>();
        synchronized (SYNC_LOCK) {
            File dir;
            try {
                dir = getLiveRecordingsDir(context);
            } catch (IOException e) {
                Log.w(TAG, "Cannot access live dir", e);
                return exportedNames;
            }
            File[] files = dir.listFiles();
            if (files == null || files.length == 0) {
                return exportedNames;
            }
            Arrays.sort(files, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
            String activePath = activeFile != null ? activeFile.getAbsolutePath() : null;

            for (File file : files) {
                if (!file.isFile() || !file.getName().endsWith(".mp4")) {
                    continue;
                }
                if (activePath != null && activePath.equals(file.getAbsolutePath())) {
                    continue;
                }
                if (exportSingleFileToGallery(context, file)) {
                    exportedNames.add(file.getName());
                }
            }
        }
        return exportedNames;
    }

    /**
     * 将单个已完成或断电遗留的 fMP4 文件校验修复尾部后导出到系统 Movies/ScreenRecorder。
     * 导出成功才删除私有目录副本；无效空文件直接清理。
     */
    public static boolean exportSingleFileToGallery(Context context, File liveFile) {
        synchronized (SYNC_LOCK) {
            if (liveFile == null || !liveFile.exists()) {
                return false;
            }
            boolean valid = FragmentedMp4Muxer.validateAndRepairTail(liveFile);
            if (!valid) {
                Log.w(TAG, "Discard invalid/empty live recording: " + liveFile.getName()
                        + ", size=" + liveFile.length());
                liveFile.delete();
                return false;
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    exportViaMediaStoreQ(context, liveFile);
                } else {
                    exportViaLegacyDir(context, liveFile);
                }
                boolean deleted = liveFile.delete();
                Log.i(TAG, "Exported live fMP4 to gallery: " + liveFile.getName() + ", cleanup=" + deleted);
                return true;
            } catch (Exception e) {
                Log.e(TAG, "Export to gallery failed, keep live copy: " + liveFile.getName(), e);
                return false;
            }
        }
    }

    private static void exportViaMediaStoreQ(Context context, File srcFile) throws IOException {
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Video.Media.DISPLAY_NAME, srcFile.getName());
        values.put(MediaStore.Video.Media.MIME_TYPE, "video/mp4");
        values.put(MediaStore.Video.Media.RELATIVE_PATH, ScreenRecordService.RELATIVE_SAVE_DIR);
        values.put(MediaStore.Video.Media.IS_PENDING, 1);

        Uri uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values);
        if (uri == null) {
            throw new IOException("MediaStore insert returned null");
        }
        long expectedBytes = srcFile.length();
        long copiedBytes = 0L;
        try (InputStream in = new FileInputStream(srcFile);
             OutputStream out = resolver.openOutputStream(uri, "w")) {
            if (out == null) {
                throw new IOException("Cannot open MediaStore output stream");
            }
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                copiedBytes += n;
            }
            out.flush();
        } catch (IOException e) {
            try {
                resolver.delete(uri, null, null);
            } catch (Exception ignored) {
            }
            throw e;
        }

        if (copiedBytes != expectedBytes) {
            try {
                resolver.delete(uri, null, null);
            } catch (Exception ignored) {
            }
            throw new IOException("Incomplete copy: " + copiedBytes + " != " + expectedBytes);
        }

        ContentValues done = new ContentValues();
        done.put(MediaStore.Video.Media.IS_PENDING, 0);
        resolver.update(uri, done, null, null);
    }

    private static void exportViaLegacyDir(Context context, File srcFile) throws IOException {
        File dir = new File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES),
                "ScreenRecorder"
        );
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("Cannot create public directory: " + dir.getAbsolutePath());
        }
        File dstFile = new File(dir, srcFile.getName());
        try (InputStream in = new FileInputStream(srcFile);
             FileOutputStream out = new FileOutputStream(dstFile)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            out.flush();
            out.getFD().sync();
        }
        MediaScannerConnection.scanFile(
                context.getApplicationContext(),
                new String[]{dstFile.getAbsolutePath()},
                new String[]{"video/mp4"},
                null
        );
    }
}
