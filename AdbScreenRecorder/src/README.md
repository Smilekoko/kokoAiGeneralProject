# ADB 自动重连录屏守护工具 (scrcpy + OBS Studio)

专为 **Android 设备运行 → 重启 → 再运行** 全程无人值守录屏打造的桌面工具（默认适配 `AAAAAAAA1357925001` 主屏 `1920x1080`）。

## 目录结构

- `..\AdbScreenRecorder.exe`：双击直接运行的图形化工具
- `src\`：完整 C# (.NET 10 WinForms) 源码
- `src\build.bat`：修改源码后双击即可重新编译并覆盖上层 `AdbScreenRecorder.exe`

## 快速使用（OBS 单条连续视频模式）

1. 双击运行 **`AdbScreenRecorder.exe`**。
2. 确认设备 SN（默认 `AAAAAAAA1357925001`）、显示屏 ID（`0` 主屏）和录像目录（默认 `D:\adb_records`）。
3. 点击 **【▶ 启动自动重连守护】**，设备画面窗口会自动弹出（窗口标题固定为 `REC_MAIN_AAAAAAAA1357925001`）。
4. 首次使用点击 **【⚙ 一键配置 OBS 场景】**（需 OBS 未运行），工具会自动生成：
   - 场景集合 `ADB_Screen_Record`（上层窗口捕获 `REC_MAIN_AAAAAAAA1357925001`，底层重启等待提示文字）
   - 配置文件 `ADB_Screen_Record`（1920×1080 @ 60fps，MKV 防断电损坏格式，输出到 `D:\adb_records`）
5. 点击 **【🎬 启动 OBS Studio】**，在 OBS 右下角点击 **开始录制**（或勾选“启动 OBS 自动开录”）。
6. 设备任意重启时：
   - OBS 继续录制（画面显示“设备重启中 / 等待 ADB 自动重连...”，时间轴不断档）；
   - 设备开机且 `sys.boot_completed=1` 后，工具自动重新弹出同名 `scrcpy` 窗口，OBS 自动接续实时画面，最终得到**单条完整连续视频**。

## 其它模式

- **OBS 窗口 + 本地分段 MKV 双保险**：在配合 OBS 录单条视频的同时，每次重连额外用 `scrcpy` 在 `D:\adb_records` 存一份独立 `.mkv`。
- **纯后台无窗口录 MKV**：不打开 OBS，静默守护录屏，重启自动切下一段 `.mkv`。
