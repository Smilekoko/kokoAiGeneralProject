# kokoUEFI

一套代码的 UEFI 启动管理器：在 Windows / Ubuntu 双系统（独立硬盘）之间切换"下一次启动"，带图形界面。

## 当前进度

| 部分 | 状态 | 说明 |
|---|---|---|
| 可行性评估 | ✅ 完成 | [docs/feasibility.md](docs/feasibility.md) |
| Windows 侧一次性切换 | ✅ 已实现 | [docs/windows-oneshot.md](docs/windows-oneshot.md) |
| GRUB 修复（让切换真正生效） | ⬅ 当前这一步 | [docs/fix-grub.md](docs/fix-grub.md) |
| UEFI 启动管理器 | ⏸ 待定 | 如果 BootNext 不被固件支持才需要 |

## 两个结论

1. **UEFI 侧一个 `.efi` 两系统通吃**，不需要"打包两个平台"；需要两份的只有安装器。
2. **最大的坑是 Secure Boot 会拒绝未签名的自研 `.efi`**，以及固件可能锁住启动变量。

## 现在能用的东西

```
dist/win/koko-bootnext.exe     图形界面，管理员运行，预约下一次重启进 Ubuntu
tools/uefi-boot.ps1            命令行版（-List / -SetNext ubuntu / -Clear）
```

原理是给固件写 2 字节的 `BootNext`：下次启动优先用它，用完自动清除，所以"只生效一次"是固件原生语义。

## 目录

```
docs/                       评估与设计文档
host/win/KokoBootNext/      Windows 图形工具（C# / WinForms）
tools/                      命令行脚本
core/ uefi/                 （待建）跨平台核心 + 固件内程序
```

## 验证

见 [docs/windows-oneshot.md §4](docs/windows-oneshot.md)。核心是看 `koko-bootnext.exe` 写 `BootNext` 时会不会返回「访问被拒绝」——这一条决定后面要不要做完整的启动管理器。
