# ScreenRecorder（Android 录屏助手）

一款完全在 Android 设备端运行的本地录屏 App（`com.screenrecorder.app`，v1.1.0）。它使用 MediaProjection + MediaCodec 录制屏幕，并通过自研的零依赖 fMP4 封装器把音视频按约 1 秒一个分片实时写入文件并 `fsync`；即使遇到突然断电、强制重启、OTA 重启或进程被杀，已经落盘的视频分片依然可播放，下次开机或打开 App 时会自动校验、修复并同步到相册 `Movies/ScreenRecorder`。

- **包名**：`com.screenrecorder.app`
- **版本**：1.1.0（versionCode 2）
- **系统要求**：Android 7.0+（minSdk 24），targetSdk / compileSdk 33
- **技术栈**：Java、Android SDK（MediaProjection、MediaCodec、MediaStore）、Gradle
- **第三方依赖**：无

> 本项目与仓库中的 Windows 端 `AdbScreenRecorder`（通过 ADB + scrcpy + OBS 录屏）相互独立；`ScreenRecorder` 直接安装在 Android 设备上使用。

## 功能特点

- **流媒体式实时落盘**：把 H.264 视频与可选 AAC 音频封装成标准 Fragmented MP4，约每 1 秒按关键帧边界写出一个独立分片并刷盘，异常中断最多损失最后一个尚未落盘的小分片。
- **断电 / 重启恢复**：录制中的文件先保存在应用私有实时目录，不依赖 MediaStore；正常停止、下次开机或再次打开 App 时会自动校验尾部并导出到系统相册。
- **可选麦克风声音**：打开「同时录制麦克风声音」后以 AAC-LC 录制麦克风音频；未授权或音频初始化失败时自动回退为仅录画面。
- **前台服务录制**：录制在媒体投影类型的前台服务中进行，通知栏显示录制状态并提供「停止并保存」操作。
- **简单界面**：状态与计时、开始/停止、权限状态与手动授权入口、最近保存的录屏列表（点击播放）以及上次保存结果提示。

## 快速使用

1. 安装并打开「录屏助手」。
2. 需要声音时打开「同时录制麦克风声音」；如需查看已保存列表，可点击「手动授予权限」补充授权（可选）。
3. 点击「开始录屏」，在系统弹出的录屏授权框中选择共享整个屏幕并确认（每次开始录屏都需要确认）。
4. 录制中可通过 App 的「停止并保存」，或通知栏的「停止并保存」结束。成功后视频保存到相册 `Movies/ScreenRecorder`，文件名形如 `ScreenRec_20261226_233000.mp4`。
5. 如果设备突然断电或异常重启：已落盘的分片会保留；设备开机后 `BootSyncReceiver` 会自动同步到相册，也可以手动打开 App 触发同步。列表中的录屏点击即可调用系统播放器播放。

> 重启后只恢复、同步此前的录屏文件，**不会自动开始新的录制**。

## 权限说明

| 权限 / 授权 | 用途 | 说明 |
| --- | --- | --- |
| 系统录屏授权（MediaProjection） | 捕获屏幕画面 | 每次点击「开始录屏」时由系统弹窗确认，无法在设置中预先授予 |
| `RECORD_AUDIO` | 同步录制麦克风声音 | 可选；只录麦克风，不录系统内部音频 |
| `POST_NOTIFICATIONS` | 显示前台录制通知（Android 13+） | 建议授予，便于查看状态和后台停止 |
| `READ_MEDIA_VIDEO` / `READ_EXTERNAL_STORAGE` | 在 App 内列出已保存的录屏 | Android 13+ 使用前者，Android 12 及以下使用后者 |
| `WRITE_EXTERNAL_STORAGE` | 写入公共相册目录 | 仅 Android 9 及以下需要；Android 10+ 通过 MediaStore 写入，无需此权限 |
| `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MEDIA_PROJECTION`、`WAKE_LOCK`、`RECEIVE_BOOT_COMPLETED` | 前台服务、保持录制、开机后恢复同步 | 已在 Manifest 中声明，安装时自动授予 |

## 工作原理

### 录制链路

```text
MediaProjection → VirtualDisplay → MediaCodec(H.264/AVC, 30fps) ┐
                                                                 ├→ FragmentedMp4Muxer
AudioRecord(MIC) → MediaCodec(AAC-LC, 44.1kHz 单声道) ──────────┘      │
                                                                      ├→ moof + mdat 分片
                                                                      ├→ fsync 刷盘
                                                                      ▼
                             Android/data/com.screenrecorder.app/files/Movies/LiveRecordings/*.mp4
```

- **画面**：H.264/AVC，30fps，VBR，码率限制在 2–6 Mbps；长边不超过 1920、短边不超过 1080，并对齐到 16 的倍数（不小于 320）。对静止画面每 100ms 补重复帧，保证编码器按 1 秒间隔输出关键帧。
- **声音（可选）**：麦克风 PCM 经 AAC-LC 编码（44.1kHz、单声道、128kbps），与视频一起写入 fMP4。
- **分片落盘**：收到 SPS/PPS（以及可选 AAC 配置）后立即写出 `ftyp + moov` 并 `fsync`；之后在关键帧边界且距上个分片约 1 秒时写出 `moof + mdat`，每次写出后调用 `FileChannel.force(false)`；若编码器迟迟不出关键帧，最多 2 秒也会强制切分。停止时会刷出最后不足 1 秒的缓冲。
- **尾部修复**：导出前 `FragmentedMp4Muxer.validateAndRepairTail` 顺序扫描顶层 Box（`ftyp / moov / moof / mdat`），只保留完整成对的分片，若文件末尾有断电写了一半的数据则精确截断到最后一个完整分片末尾；没有完整分片或没有有效帧的空文件会被丢弃。

### 保存与恢复流程

1. **录制中**：写入应用私有外部目录 `Android/data/com.screenrecorder.app/files/Movies/LiveRecordings/ScreenRec_yyyyMMdd_HHmmss.mp4`（若外部存储不可用则回退到内部 `files` 目录）。该目录不挂 MediaStore 的 `IS_PENDING`，避免设备重启时 MediaProvider 停服导致文件残留为隐藏的 pending 文件。
2. **正常停止 / 系统收回录屏权限**：同步停止采集和编码、刷盘收尾，校验后调用 `RecordingStorageHelper` 导出到相册 `Movies/ScreenRecorder`；Android 10+ 通过 MediaStore 写入（先 `IS_PENDING=1`，完整拷贝后置 0），Android 9 及以下直接写公共目录并通知媒体扫描。导出成功才删除私有副本，失败则保留待下次重试。
3. **关机 / 重启**：`ScreenRecordService` 监听 `ACTION_SHUTDOWN` 等关机广播，最多等待约 500ms 把最后一个缓冲分片落盘，不做耗时的相册导出；重启后 `BootSyncReceiver`（`BOOT_COMPLETED`）或打开 App 时自动扫描私有目录，校验修复后导出到相册。
4. **异常断电 / 强杀**：操作系统可能来不及发关机广播，但已经 `fsync` 的完整分片仍在私有目录中，下次打开 App 或开机后同样会被扫描导出；最后不到一个分片的缓冲数据可能丢失。

### 存储位置

| 内容 | 位置 |
| --- | --- |
| 录制中的实时缓存 | `Android/data/com.screenrecorder.app/files/Movies/LiveRecordings/ScreenRec_*.mp4`（应用外部私有目录，卸载 App 时会被清除） |
| 最终录屏视频 | 公共相册 `Movies/ScreenRecorder/ScreenRec_*.mp4`，可在系统相册或 App 列表中查看 |
| 音频开关、上次保存结果 | `SharedPreferences`：`screen_recorder_prefs` |

## 项目结构

```text
ScreenRecorder/
├─ README.md                          # 本文件
├─ build.gradle                       # 根构建脚本（AGP 8.5.2、仓库配置）
├─ settings.gradle                    # 工程名与 :app 模块
├─ gradle.properties
├─ gradlew / gradlew.bat              # Gradle Wrapper（Gradle 8.7）
├─ gradle/wrapper/                    # wrapper 配置与 jar
└─ app/
   ├─ build.gradle                    # applicationId、minSdk/targetSdk、版本、输出文件名
   └─ src/main/
      ├─ AndroidManifest.xml          # 权限、Activity、前台 Service、开机 Receiver
      ├─ java/com/screenrecorder/app/ # 源码入口（见下表）
      └─ res/                         # 布局、字符串、样式与 drawable
```

### 核心源码（`app/src/main/java/com/screenrecorder/app/`）

| 文件 | 职责 |
| --- | --- |
| `MainActivity.java` | 界面与交互：开始/停止流程、运行时权限申请、MediaProjection 授权、保存结果提示；查询 MediaStore 中匹配 `ScreenRec_%.mp4` 的最近 20 个录屏并点击播放；启动时同步遗留缓存 |
| `ScreenRecordService.java` | 媒体投影前台服务：创建 `VirtualDisplay`，管理 `Fmp4ScreenRecorder` 生命周期，持有 `PARTIAL_WAKE_LOCK`，监听关机广播并同步收尾，发送状态广播、构建带停止按钮的通知 |
| `Fmp4ScreenRecorder.java` | 音视频编码管线：MediaCodec H.264 视频编码、可选 AudioRecord + AAC-LC 音频编码、视频/音频取帧线程，以及带超时的同步停止刷盘 |
| `FragmentedMp4Muxer.java` | 零依赖的 Fragmented MP4/CMAF 封装器：生成 `ftyp/moov(mvex)/moof/mdat` 等 Box，控制约 1 秒分片并 `fsync`；`validateAndRepairTail` 校验并截断异常文件尾部 |
| `RecordingStorageHelper.java` | 私有实时目录与文件命名、扫描未同步文件、MediaStore/公共目录导出、导出成功后清理私有副本 |
| `BootSyncReceiver.java` | 监听 `BOOT_COMPLETED`，开机后在后台线程扫描并恢复同步遗留的实时录制文件 |
| `RecordPrefs.java` | SharedPreferences：麦克风开关、同步写入的上次保存结果提示 |

## 构建与安装

环境要求：JDK 17（AGP 8.5.2 要求）、Android SDK Platform 33、可用的 Android SDK；工程使用 Gradle Wrapper 8.7，无需单独安装 Gradle。若 SDK 未被自动定位，请设置 `ANDROID_HOME`，或在 `ScreenRecorder/` 下创建 `local.properties` 写入 `sdk.dir=<Android SDK 路径>`。

```powershell
# 在 ScreenRecorder 目录下执行（Windows）
.\gradlew.bat assembleDebug

# macOS / Linux
./gradlew assembleDebug
```

调试包输出：`app/build/outputs/apk/debug/ScreenRecorder_v1.1.0_debug.apk`

```powershell
adb install -r app\build\outputs\apk\debug\ScreenRecorder_v1.1.0_debug.apk
```

发布构建：`.\gradlew.bat assembleRelease`，输出 `app/build/outputs/apk/release/ScreenRecorder_v1.1.0_release.apk`。当前配置里 `release` 仍使用 debug 签名且未开启混淆，只适合本地安装测试；正式分发前请改为正式签名。

## 注意事项与当前限制

- 录制开始时使用当时的屏幕分辨率与方向，录制过程中不会跟随横竖屏切换重新配置。
- 麦克风为可选来源，录不到系统内部音频；音频初始化失败时自动回退为仅录视频。
- 每次点击开始都需要重新确认系统录屏授权；一次录制对应一个文件，停止后再次开始会生成新文件。
- 录制时长过短、尚未写出任何完整分片时会判定为无有效视频并丢弃。
- 断电 / 重启后的自动恢复只做「校验并同步已落盘内容」，不会自动恢复录制；视频读取列表最多显示最近 20 条。
- 受 DRM 等保护的系统安全画面可能无法被录屏捕获（Android 平台限制）。
- 录制期间持有 4 小时超时的 `PARTIAL_WAKE_LOCK`；长时间录制时请结合实际系统电池策略评估后台存活情况。
