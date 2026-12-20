# windows/tsf-adapter

Windows 输入法适配层，基于 TSF（Text Services Framework）+ C++/COM 实现。

- 职责：捕获键盘输入、维护组合文本与候选窗口、调用共享 Rust 核心（以 staticlib 链接 `crates/ffi-api`）、向编辑器上屏
- 现状：占位目录，尚无源码与构建文件；启动开发时补充 CMake 工程、COM 注册与安装脚本
- `src/`：源码（待添加）
- `include/`：公共头文件（待添加）
