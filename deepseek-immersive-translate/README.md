# DeepSeek 沉浸式滑词翻译（Chrome 扩展）

一款由 **DeepSeek** 驱动的 Chrome Manifest V3 翻译扩展，同时提供**划词实时流式翻译**与类 **Immersive Translate** 的**沉浸式双语网页翻译**体验，支持用户自行配置 DeepSeek API Key 与兼容接口。

## 核心功能

- **自定义 API 配置与动态模型拉取**：内置 DeepSeek V4 系列（`deepseek-flash` / `deepseek-v4-pro`）及兼容模型（`deepseek-chat` / `deepseek-reasoner`）；支持填写 API Key 后通过 `/v1/models` 接口**实时拉取并展示全部可用模型**（支持搜索筛选与一键切换），兼容自定义 OpenAI 协议中转接口，提供一键连通性测试与延迟显示。
- **沉浸式双语网页翻译（Immersive Translate 风格）**：
  - 智能识别正文段落与标题，自动跳过代码块、导航栏、按钮、纯数字/URL 及已是目标语言的段落。
  - **视口优先翻译（IntersectionObserver）** + **邻近段落智能批量合并**，随滚动即时翻译，节省 Token 并提升速度。
  - 支持 SPA 动态加载网页（如 X/Twitter、Reddit、GitHub 等）自动跟进翻译。
  - **双语对照 / 仅译文 / 还原原文** 零延迟一键切换，不破坏原网页结构。
  - 提供 5 套双语译文排版样式：**柔和双语、虚线下划线、引用左边框、浅色卡片、柔和荧光**。
  - 支持 **悬停段落 + 快捷键（默认 `Alt`）** 原地单段双语翻译 / 还原。
  - 右侧边缘可折叠悬浮控制球，**点击小圆点展开 / 收起菜单**，支持实时进度展示；**按住可上下拖动调整位置**，松手后自动记住（下次打开任意网页仍在同一高度）。
- **滑词实时流式翻译 & 单词词典精解卡片**：
  - 选中网页任意文本后点击悬浮图标（或设为划词直接弹窗 / 快捷键 `Alt+S` / 右键菜单），逐字流式展示 DeepSeek 译文。
  - **单词 / 短语自动词典模式**：划选或输入单词/短语时自动快速展示 **美/英音标（必填）**、词性释义与词形变化；**双语例句**与 **DeepSeek AI 发音**（`/v1/tools/tts`，支持 `Stella` / `Tide` 音色与本地音频缓存）均严格**点击按钮后才触发 AI 调用**，既省 Token 又零自动扣费。
  - 使用推理模型时可折叠查看深度思考过程；支持拖拽、固定窗口、快速切换目标语言与翻译风格、一键复制。
- **弹窗快速翻译**：点击浏览器工具栏扩展图标即可快速开关当前页沉浸式翻译，或在弹窗内直接粘贴文本流式翻译。

## 目录结构

```text
deepseek-immersive-translate/
├── dist/                               # ★ Chrome 插件最终构建产物（加载此文件夹）
├── deepseek-immersive-translate.zip    # ★ 打包好的扩展压缩包产物
├── src/                                # 扩展源码
│   ├── manifest.json
│   ├── background/service-worker.js    # 后台流式通信、批量队列、LRU 缓存、快捷键
│   ├── content/                        # Shadow DOM 滑词弹窗 + 沉浸式双语引擎
│   ├── popup/                          # 工具栏弹窗
│   ├── options/                        # 完整设置页（API Key 配置与样式预览）
│   ├── shared/                         # DeepSeek API 客户端、配置与语言检测
│   └── icons/                          # 扩展图标
├── scripts/                            # 构建与图标生成脚本
└── tests/                              # 单元测试
```

## 安装到 Chrome

1. 打开 Chrome 地址栏输入 `chrome://extensions/` 并回车。
2. 打开右上角的 **开发者模式（Developer mode）**。
3. 点击左上角 **加载已解压的扩展程序（Load unpacked）**。
4. 选择本目录下的 **`dist`** 文件夹即可完成安装。

## 配置 DeepSeek API Key

1. 点击 Chrome 工具栏中的「DeepSeek 沉浸式翻译」图标，点击右上角 **未配置 Key**（或底部 **完整设置 / 配置 API Key**）。
2. 在设置页填入你的 DeepSeek API Key（可在 [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys) 获取）。
3. 点击 **测试 API 连接** 确认连通，然后点击 **保存设置**。

> API Key 仅存储在你的本地浏览器 `chrome.storage.local` 中，直连所配置的 API 地址，不经过任何第三方中转。

## 常用快捷键

- `Alt + T`：开启 / 关闭当前网页沉浸式双语翻译
- `Alt + S`：翻译当前选中文本
- 鼠标悬停段落 + 轻按 `Alt`：原地翻译 / 还原单个段落（可在设置中改为 `Ctrl` 或 `Shift`）

## 开发与重新构建

修改 `src/` 中的代码后，在项目根目录执行：

```bash
npm run build
npm test
```

然后在 `chrome://extensions/` 点击扩展的刷新按钮即可生效。
