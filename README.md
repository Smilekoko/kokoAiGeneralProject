# kokoAiGeneralProject

本仓库汇总了多个独立工具与应用项目，按目录划分如下。

## 目录与项目对应关系

| 目录 | 项目名称 / 定位 | 主要技术栈 | 详细说明 |
| --- | --- | --- | --- |
| [`AdbScreenRecorder/`](./AdbScreenRecorder) | **ADB 自动重连录屏守护工具**：面向 Android 设备“运行 → 重启 → 再运行”场景的 Windows 桌面无人值守录屏工具，集成 `scrcpy` 与 `OBS Studio`，支持单条连续视频录制、本地分段 MKV 双保险及纯后台静默录屏。 | C# (.NET 10 WinForms)、scrcpy、OBS Studio | [AdbScreenRecorder/src/README.md](./AdbScreenRecorder/src/README.md) |
| [`ScreenRecorder/`](./ScreenRecorder) | **Android 录屏助手 App**（`com.screenrecorder.app`）：采用流媒体式 fMP4（每 1 秒按关键帧实时落盘并 `fsync`）的 Android 端录屏应用，支持同步录制麦克风声音；在突然断电、强制重启或 OTA 重启时仍保留已录画面，并在下次开机时自动恢复同步至相册 `Movies/ScreenRecorder`。 | Java、Android SDK (MediaCodec / fMP4)、Gradle | [ScreenRecorder/README.md](./ScreenRecorder/README.md) |
| [`deepseek-immersive-translate/`](./deepseek-immersive-translate) | **DeepSeek 沉浸式滑词翻译**：基于 DeepSeek API（及 OpenAI 兼容接口）的 Chrome Manifest V3 浏览器翻译扩展，提供视口优先的沉浸式双语网页对照翻译、划词实时流式翻译、单词/短语词典卡片（含音标、按需例句与 TTS 发音）以及弹窗快速翻译。 | JavaScript、Chrome Extension (Manifest V3)、Node.js 构建脚本 | [deepseek-immersive-translate/README.md](./deepseek-immersive-translate/README.md) |
| [`kokoIme/`](./kokoIme) | **KokoType 跨平台输入法**（当前为脚手架阶段）：支持中文拼音与英文输入的跨平台输入法，首批覆盖 Android 与 Windows。共享核心负责输入状态机、中英文引擎与候选排序，各端使用原生界面接入。 | Rust（共享核心 + FFI）、Android (Kotlin / JNI)、Windows (C++ / COM TSF) | [kokoIme/README.md](./kokoIme/README.md) |
| [`LeiGodAutoPause/`](./LeiGodAutoPause) | **雷神自动暂停**（`LeiGodAutoPause.exe`）：Windows 托盘小工具，在键鼠空闲 5 分钟、雷神客户端退出、或系统关机/睡眠前自动调用官方接口暂停雷神加速器计时；支持令牌/手机号密码登录、开机自启、托盘常驻与日志。 | C# (.NET Framework 4.x WinForms) | [LeiGodAutoPause/README.md](./LeiGodAutoPause/README.md) |
| [`kokoUEFI/`](./kokoUEFI) | **kokoUEFI 启动切换器**：面向 Windows / Ubuntu 双系统（各自独立硬盘）的「下一次启动」切换工具，通过写入 UEFI `BootNext` 实现一次性预约重启进入指定系统，提供 Windows 图形界面与 PowerShell 命令行版，并附 GRUB 修复/诊断脚本；完整自研 UEFI 启动管理器仍在规划中。 | C# (.NET 8 WinForms)、UEFI BootNext、PowerShell、GRUB | [kokoUEFI/README.md](./kokoUEFI/README.md) |

## 各项目简要说明

### 1. `AdbScreenRecorder`
- **适用场景**：在 PC（Windows）端通过 ADB 对 Android 设备进行长时间或跨重启过程的连续录屏。
- **核心文件**：`AdbScreenRecorder.exe`（可直接运行）、`src/`（C# 源码与 `build.bat` 编译脚本）。

### 2. `ScreenRecorder`
- **适用场景**：直接在 Android 设备端进行防断电/防重启丢帧的本地录屏。
- **核心文件**：`app/src/main/java/com/screenrecorder/app/`（`Fmp4ScreenRecorder`、`FragmentedMp4Muxer`、`ScreenRecordService`、`BootSyncReceiver` 等）。
- **详细说明**：[ScreenRecorder/README.md](./ScreenRecorder/README.md)（功能、权限、使用步骤、录制与恢复机制、构建方法）。

### 3. `deepseek-immersive-translate`
- **适用场景**：Chrome 浏览器网页沉浸式双语阅读与划词精译。
- **核心文件**：`src/`（扩展源码）、`dist/`（可直接通过 Chrome 开发者模式加载的构建产物）、`deepseek-immersive-translate.zip`（打包产物）。

### 4. `kokoIme`
- **适用场景**：自研跨平台中英文输入法（含规划中的本地/云端 AI 候选优化能力）。
- **核心文件**：`crates/`（Rust 共享引擎工作区）、`android/`（Android `InputMethodService` 工程）、`windows/tsf-adapter/`（Windows TSF 适配层占位目录）。

### 5. `LeiGodAutoPause`
- **适用场景**：Windows 上使用雷神加速器时经常忘记手动暂停，导致时长被白白消耗。
- **核心文件**：`LeiGodAutoPause.exe`（可直接运行）、`src/`（C# 源码）、`build.ps1`（调用系统自带 `csc.exe` 一键编译）。

### 6. `kokoUEFI`
- **适用场景**：Windows / Ubuntu 双系统（各自独立硬盘），在 Windows 中预约下一次重启直接进入 Ubuntu，只生效一次。
- **核心文件**：`dist/win/koko-bootnext.exe`（图形工具，需管理员运行）、`host/win/KokoBootNext/`（C# 源码）、`tools/uefi-boot.ps1`（命令行版）、`docs/`（原理、使用与 GRUB 修复文档）。
- **使用提示**：需管理员权限；部分主板的 Secure Boot / 固件策略可能拒绝写入；预约后需使用「重启」而不是「关机再开机」。
