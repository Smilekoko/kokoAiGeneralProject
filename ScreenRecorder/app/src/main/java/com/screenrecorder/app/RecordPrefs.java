package com.screenrecorder.app;

import android.content.Context;
import android.content.SharedPreferences;

public final class RecordPrefs {
    private static final String PREFS = "screen_recorder_prefs";
    private static final String KEY_LAST_MESSAGE = "last_save_message";
    private static final String KEY_RECORD_AUDIO = "record_audio";

    private RecordPrefs() {}

    private static SharedPreferences sp(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** 使用同步 commit，确保关机/重启瞬间能将保存记录落盘。 */
    public static void saveLastResultSync(Context context, String message) {
        sp(context).edit().putString(KEY_LAST_MESSAGE, message).commit();
    }

    public static String getLastResult(Context context) {
        return sp(context).getString(KEY_LAST_MESSAGE, "");
    }

    public static void setRecordAudio(Context context, boolean enabled) {
        sp(context).edit().putBoolean(KEY_RECORD_AUDIO, enabled).apply();
    }

    public static boolean isRecordAudio(Context context) {
        return sp(context).getBoolean(KEY_RECORD_AUDIO, false);
    }
}
