# 在 Windows 里预约「下一次重启进入 Ubuntu」

> 结论：**能做**，而且不需要写 UEFI 程序、不需要改 BootOrder、不需要重装引导。
> 原理就是给固件写一个 2 字节的 `BootNext` 变量，固件在下次启动时优先用它，用完自动清除。

---

## 1. 为什么这只是个 2 字节的事

UEFI 固件里有一组全局变量（`EFI_GLOBAL_VARIABLE`，GUID `{8BE4DF61-93CA-11D2-AA0D-00E098032B8C}`）：

| 变量 | 作用 |
|---|---|
| `BootOrder` | 持久启动顺序 |
| `Boot####` | 每个启动项的描述 + 设备路径 + 加载器路径 |
| `BootNext` | **下一次启动**用哪个 `Boot####`，用完即清 |
| `BootCurrent` | 本次是从哪个启动项进来的 |

`BootNext` 是一个 `UINT16`，值为 `Boot####` 的编号。写进去之后，下次上电固件先读它，命中就直接启动那一项，然后把它删掉。

所以"只对下一次生效"是**固件原生支持的语义**，不是我们模拟出来的。

---

## 2. 三种用法

### 2.1 图形界面（本仓库已实现）

`dist/win/koko-bootnext.exe`（175 KB 单文件，需 .NET 8 桌面运行时，你机器上已有）

1. 双击，UAC 提权；
2. 程序列出所有固件启动项，自动选中 Ubuntu（按描述或 `\EFI\ubuntu\` 路径识别）；
3. 点「仅下一次重启进入所选系统」；
4. 确认后点「立即重启」。

写入后会**回读校验**，确保固件真的接受了，而不是静默忽略。

### 2.2 命令行

```powershell
# 管理员 PowerShell
.\tools\uefi-boot.ps1 -List                  # 看现有启动项 + BootNext + Secure Boot
.\tools\uefi-boot.ps1 -SetNext ubuntu        # 预约下一次进 Ubuntu
.\tools\uefi-boot.ps1 -Clear                 # 取消预约
.\tools\uefi-boot.ps1 -Report -OutFile .\r.txt
```

### 2.3 一条 bcdedit 也行

```cmd
bcdedit /enum firmware
bcdedit /set {fwbootmgr} bootsequence {<ubuntu 那一项的 GUID>}
```

`{fwbootmgr}` 的 `bootsequence` 就是 `BootNext`。不想写代码的话这条就够了——缺点是要自己从输出里找 GUID，容易抄错。

---

## 3. 前提与坑

### 3.1 Secure Boot 可能拒绝写入（唯一的不确定项）

UEFI 规范允许固件把 `Boot####` / `BootOrder` / `BootNext` 当作**认证变量**，此时普通写入会失败。是否这样由厂商决定：

- 多数消费级主板（华硕、微星、技嘉）：不锁，能写；
- 部分品牌机（联想、戴尔的部分型号）：锁，`efibootmgr` 报 `Security Policy Violation`，Windows 自己也改不了。

你这块是 **ASUS ROG STRIX B760-G**，且 Secure Boot 处于开启状态（`UEFISecureBootEnabled = 1`）。华硕一般不改这个策略，**大概率能写**，但必须实测——程序会把 Win32 错误码原样打出来，`5` 就是被拒。

### 3.2 必须用「重启」，不能用「关机再开机」

你机器上 `HiberbootEnabled = 1`，**快速启动是开着的**。

快速启动的"关机"其实是休眠：下次开机直接从休眠镜像恢复 Windows，**根本不经过固件启动流程**，`BootNext` 不会被消费。所以：

- ✅ 开始菜单 → 重启
- ❌ 开始菜单 → 关机 → 按电源键

程序会检测并提示这一点。要彻底避免，可以关掉快速启动（`powercfg /h off`，副作用是休眠也没了）。

### 3.3 其他

- `BootNext` 指向一个不存在的项：固件会忽略并回退到 `BootOrder`，不会变砖。
- Ubuntu 那一项启动后可能进 GRUB 菜单，再选一次内核——这是正常的，`BootNext` 只管"进哪个引导器"。
- 如果 Ubuntu 的引导坏了，重启会停在 GRUB 或黑屏；此时强制关机再开，`BootNext` 已被消费，会回到 Windows。
- 写入需要管理员权限（`SeSystemEnvironmentPrivilege`），普通用户做不了。

---

## 4. 验证步骤（3 分钟）

1. 右键 `dist\win\koko-bootnext.exe` →「以管理员身份运行」；
2. 看列表里有没有 `ubuntu` 那一项，路径是否为 `\EFI\ubuntu\shimx64.efi`；
3. 点「仅下一次重启进入所选系统」；
4. 不要重启，先点「刷新」，确认顶部状态显示 `当前已预定：下一次启动 → Boot000X ubuntu`；
5. 重启，看是否进 Ubuntu；
6. 再重启一次，确认自动回到 Windows。

第 1–4 步就能确认可行性。如果第 3 步报「访问被拒绝」，说明固件锁了，见 §5。

---

## 5. 如果固件拒绝写入

按代价从低到高：

1. **进 BIOS 关掉 Secure Boot** 再试一次（30 秒，可逆）。关掉后 Windows 侧无影响，但部分反作弊游戏要求开启。
2. **改用 GRUB 做一次性切换**：把 Ubuntu 的 shim 设为第一启动项，GRUB 的 `grubenv` 里 `next_entry` 由 Windows 侧写文件来改。不需要写 NVRAM，但默认启动会变成 GRUB 菜单。
3. **上「启动管理器」方案**：就是 [feasibility.md](feasibility.md) 里的 B 路线，自己接管第一启动项。

---

## 6. 这个方案和「UEFI 软件」的关系

它是同一套代码里 `host/win` 那部分，**不是**最终形态。它的价值在于：

- 成本极低（半天），能立刻解决"我要从 Windows 切到 Ubuntu"这个具体问题；
- 是一个**零成本的探针**：它能不能写成功，直接告诉你固件锁不锁启动变量——这个信息决定后面要不要做完整的启动管理器。

如果它在你机器上跑通了，你大概率就不需要那个 40–66 人日的 UEFI 项目了。
