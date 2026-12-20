# KokoType

跨平台输入法，支持中文（拼音）与英文输入。当前处于脚手架阶段，本阶段覆盖 **Android** 与 **Windows**，macOS、iOS、Linux 留待后续阶段。

## 技术方案

- 共享核心使用 Rust：输入状态机、拼音引擎、英文纠错、候选排序、跨平台 FFI 接口
- Android：Kotlin + `InputMethodService`，通过 JNI 调用 Rust 核心
- Windows：TSF（Text Services Framework）适配层（C++/COM），以 staticlib 链接 Rust 核心
- 各平台 UI 使用原生控件实现，核心库不包含平台 UI 代码

## 目录结构

```
kokoIme/
├── Cargo.toml                 # Rust workspace
├── crates/                    # Rust 共享核心
│   ├── input-core/            # 输入状态机：按键处理、组合文本、光标操作
│   ├── chinese-engine/        # 中文拼音引擎：词典、候选生成
│   ├── english-engine/        # 英文引擎：补全、纠错
│   ├── ranking-engine/        # 候选排序：词频、上下文、AI 重排
│   └── ffi-api/               # 跨平台 FFI 接口（Android/Windows 调用入口）
├── android/                   # Android 输入法（Kotlin + InputMethodService）
│   ├── settings.gradle.kts
│   ├── build.gradle.kts
│   ├── gradle.properties
│   └── app/
│       ├── build.gradle.kts
│       └── src/main/
│           ├── AndroidManifest.xml          # 声明 InputMethodService 与 IME 元数据
│           ├── java/com/koko/ime/
│           │   ├── KokoInputMethodService.kt # 输入法服务入口
│           │   ├── engine/                   # 对接 Rust 核心的 JNI 桥接
│           │   ├── keyboard/                 # 键盘与候选栏 UI（待实现）
│           │   └── settings/                 # 设置与隐私页（待实现）
│           └── res/                          # 字符串、IME 配置（method.xml）
└── windows/
    └── tsf-adapter/           # Windows TSF 输入法适配层（C++/COM，构建文件待添加）
```

## 当前状态

脚手架阶段：仅目录结构与构建配置骨架，**尚无实现代码**。

- Rust 各 crate 仅为占位注释
- Android 工程缺少 Gradle wrapper，用 Android Studio 首次打开或执行 `gradle wrapper` 后生成
- Windows TSF 适配层尚无构建文件，待 C++/COM 工程启动时补充

## 开发入口

### Rust 核心

```bash
cargo check
cargo test
cargo fmt
cargo clippy
```

### Android

用 Android Studio 打开 `android/` 目录，或命令行：

```bash
cd android
gradle wrapper            # 首次生成 wrapper
gradlew :app:assembleDebug # Windows 下使用 gradlew.bat
```

### Windows

`windows/tsf-adapter/` 目前为占位目录。启动 TSF 适配层开发时补充 CMake + COM 工程及构建说明。

## 计划里程碑

1. Rust 核心：输入状态机 + 拼音候选 + 英文纠错，单元测试先行
2. Android 版：按键、候选栏、中英文切换、上屏、删除
3. Windows 版：TSF 接入、候选窗口
4. AI：本地模型候选重排与纠错；云端改写仅限用户主动触发
5. 其他平台：macOS、iOS、Linux
