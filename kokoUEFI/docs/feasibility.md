# kokoUEFI 可行性评估

> 评估对象：一个带图形界面的 UEFI 程序，用于在 Windows + Ubuntu 双系统（两块独立硬盘）之间切换"下一次启动"的目标系统，一套代码覆盖两个平台。
>
> 评估日期：2026-12-06　｜　评估环境：本机实测（Windows 11 26300 / UEFI / 双 ESP）

---

## 0. 一句话结论

**可行，但不要把目标定成"直接改写固件 BootOrder"。** 在开启 Secure Boot 的机器上，写 `BootNext` / `BootOrder` 很可能被固件拒绝（返回 `Security Policy Violation`），而且自研的 `.efi` 本身默认就不被信任。

正确形态是做一个**自带图形界面的启动管理器**：把自己设成第一启动项，用图形菜单选择下次进 Windows 还是 Ubuntu，然后 chainload 两个系统各自的官方签名 loader。这样：

- 不需要写认证变量，Secure Boot 可以保持开启（前提是自身被信任，见 §5.1）；
- 一套 C 代码、一个 `.efi` 二进制，Windows 和 Ubuntu 通用，不需要"打包两个平台"；
- 真正需要两个平台产物的只是安装器，工作量很小。

核心工作量在**图形界面**和**安装/签名**，不在启动逻辑。

---

## 1. 本机现状（实测）

| 磁盘 | 型号 | 分区 | 用途 |
|---|---|---|---|
| Disk 3 | Samsung 990 EVO Plus 1TB (GPT) | ESP 1.05 GB + 150 GB + 32 GB + 748 GB（均为 Linux 分区类型） | Ubuntu |
| Disk 4 | Samsung 980 500GB (GPT) | ESP 100 MB + MSR + C: 464 GB + Recovery 1 GB | Windows |
| Disk 0 | Samsung 870 QVO 1TB (MBR) | D: 931 GB | 数据 |
| Disk 1 | Kingston SA400 960G (GPT) | E: 894 GB | 数据 |
| Disk 5 | 存储空间 | F: 231 GB | 工作区 |

- 固件：`BiosFirmwareType = Uefi`，x64，Windows 11 专业版 26300。
- **两个独立 ESP**，意味着固件里至少已有两条启动项：`Windows Boot Manager`（指向 Disk 4）和 `ubuntu`（指向 Disk 3）。
- 本次会话未提权，因此 **Secure Boot 状态、BitLocker 状态、BootOrder 内容均未读到**，需要你手动跑 §8 的命令补上。

### 由现状得出的三个关键推论

1. **双 ESP 是好事。** Ubuntu 的 ESP 有 1 GB，空间充足，适合放启动管理器；Windows 的 ESP 只有 100 MB，且被 Windows 更新视作"自己的地盘"，不建议往里塞东西。
2. **两套 loader 的签名链路都是完整的。** Windows 的 `bootmgfw.efi` 由微软签名；Ubuntu 的 `shimx64.efi` 由微软签名、`grubx64.efi` 由 Canonical 签名。只要我们不破坏它们，在 Secure Boot 下 chainload 是合法且被固件认可的。
3. **第一启动项会被抢。** Windows 大版本更新可能重写 `bootmgfw.efi` 并调整 BootOrder；Ubuntu 内核/grub 更新会改写 `grub.cfg`。所以"把 kokoUEFI 设成第一启动项"这件事需要一个守护或恢复机制。

---

## 2. 先把三个概念拆开

### 2.1 "UEFI 软件" 和 "平台"

UEFI 应用是 PE32+ 格式的 `.efi`，由固件直接执行，**与 Windows / Linux 无关**。x86_64 机器上同一个 `.efi` 两个系统都能用。

所以"一套代码打包成 2 个平台"这个诉求，对 UEFI 部分**天然成立**——不需要打包两次。真正需要两份产物的是运行在操作系统里的那部分（安装器、托盘工具）。

| 组件 | 运行环境 | 产物 | 数量 |
|---|---|---|---|
| 启动管理器（图形界面 + 切换） | UEFI 固件 | `koko.efi` | **1 个，两系统通吃** |
| 安装 / 配置器 | Windows | `koko-setup.exe`（或 MSI） | 1 |
| 安装 / 配置器 | Ubuntu | `koko-setup`（.deb / AppImage） | 1 |
| 共享核心逻辑 | 两边 | 静态库 | 1 份源码 |

> 注：原话"支持 window 系统和 ubuntu 系统安装"有两种理解——(a) 软件本身能装在两个系统上；(b) 软件能安装这两个操作系统。按上下文取 (a)，这也是唯一合理的工程目标。

### 2.2 "下一次启动" 的两种语义

| 语义 | 含义 | 典型实现 |
|---|---|---|
| 一次性 one-shot | 这次重启进 Ubuntu，之后再重启回到默认 | `BootNext` / `grub-reboot` / state 文件 |
| 持久默认 default | 以后都进 Ubuntu，直到再次修改 | `BootOrder` / `grub-set-default` / state 文件 |

你描述的"让下一次启动默认启动那个系统"两者都要。在启动管理器方案里，两者成本完全一样（都是写一个状态文件），界面上给"仅本次 / 设为默认"两个按钮即可。

### 2.3 谁来"执行"这个决定

- **A. 固件执行**：改 `BootOrder` / `BootNext`，下次固件自己选。
- **B. 自己的启动管理器执行**：自己当第一启动项，读状态，chainload 目标。
- **C. 借用现成 bootloader 执行**：GRUB 的 `grub-reboot`、systemd-boot 的 `set-oneshot`。

下面的路线对比就建立在这个区分上。

---

## 3. 四条路线对比

| # | 路线 | 原理 | Secure Boot 下可行性 | 工作量 | 结论 |
|---|---|---|---|---|---|
| A | 直接写 `BootNext`/`BootOrder` | 一个很小的 `.efi` 或 OS 内小工具改 NVRAM | **取决于固件**。多数平台不把 BootNext 作为认证变量，可写；部分品牌机会拒绝 | 3–5 人日 | 可作为"快速切换"的加速路径，不能作为唯一方案 |
| B | 自建启动管理器 + chainload | 自己第一启动项，图形菜单，`LoadImage` 目标 loader | 需要自身被信任（关 SB / 自签入 db / 微软签名）；chainload 官方 loader 没问题 | 40–60 人日 | **推荐主线** |
| C | 复用 GRUB | Ubuntu 的 grub + 主题 + `grub-reboot` | 完全合规（Canonical 签名） | 1–3 人日 | 成本最低，但界面不是你的，且 Windows 侧仍要 `bcdedit` |
| D | OS 内小工具 | Windows 服务/托盘 + Linux 脚本调 `bcdedit`/`efibootmgr` | 与 A 同样受固件限制 | 5–10 人日 | 不是"UEFI 软件"，只能做辅助 |

### 为什么 A 不可靠

UEFI 规范把 `Boot####`、`BootOrder`、`BootNext` 列为"可能被认证"的变量。是否真的要求签名，**由固件厂商决定**：

- 大部分消费级主板：不要求，`efibootmgr` / `bcdedit` 可以改；
- 部分品牌机（联想、戴尔的部分型号）：要求，写入返回 `Security Policy Violation`，Windows 自己也改不了。

[CERT/CC 的 VU#226679](https://kb.cert.org/vuls/id/226679) 甚至把"`BootNext` 未被认证、可被任意高权限软件改写"当作一个安全弱点来记录——这说明现实中确实存在大量"不认证"的固件，但也说明这块行为是**不可移植**的：同一份代码在 A 机器上能用，在 B 机器上就废。

工程结论：**A 只能作为可选优化，不能作为产品的地基。**

---

## 4. 推荐架构

### 4.1 启动流程

```
 固件 POST
    │
    ▼
 BootOrder[0] = koko.efi          ← 安装时设置一次
    │
    ▼
 ┌──────────────────────────────┐
 │ koko.efi                     │
 │  1. 读 state（ESP 上的文件）  │
 │  2. oneshot 有效？            │
 │     是 → 倒计时 3s → 直接进  │
 │     否 → 显示图形菜单        │
 │  3. 用户选择 → 写 state      │
 │  4. LoadImage(目标 loader)   │
 │     StartImage()             │
 └──────────┬───────────────────┘
            │
   ┌────────┴─────────┐
   ▼                  ▼
 Windows            Ubuntu
 bootmgfw.efi       shimx64.efi → grubx64.efi
```

失败保护（必须有）：

- chainload 失败 → 清 one-shot → 回菜单 → 提供"进入固件设置"（`OsIndications = EFI_OS_INDICATIONS_BOOT_TO_FW_UI` 后复位）。
- state 文件损坏或不存在 → 直接显示菜单，绝不卡死。
- 启动前设 watchdog（`gBS->SetWatchdogTimer`），卡死自动重启。
- 菜单里保留"固件启动菜单"入口，用户永远有退路。

### 4.2 代码分层

```
kokoUEFI/
├── core/                 # 纯 C，无 OS 依赖，两平台共用
│   ├── bootenum.c        # 枚举 Boot#### / BootOrder
│   ├── espfind.c         # 枚举所有 FAT 卷，定位两个 ESP
│   ├── policy.c          # one-shot / default / timeout 规则
│   ├── state.c           # 读写 \EFI\kokoUEFI\state.ini
│   └── log.c
├── uefi/                 # 只在固件里跑
│   ├── main.c
│   ├── ui/               # LVGL 或自绘
│   ├── chainload.c       # LoadImage + StartImage
│   └── koko.inf
├── host/                 # 只在 OS 里跑
│   ├── win/              # 安装器 + 可选托盘
│   └── linux/            # 安装器 + 可选托盘
├── tools/                # 签名、打包、镜像制作
└── docs/
```

UEFI 侧可以直接用 EDK2 的 `UefiBootManagerLib`：

- `EfiBootManagerGetLoadOptions()` → 拿到全部启动项（描述、DevicePath、属性）；
- 自己决定顺序和显示；
- `LoadImage()` + `StartImage()` 启动目标（或 `EfiBootManagerBoot()`，但要注意它可能写 `BootNext`，在锁死的固件上会失败，所以**建议手工 LoadImage**）。

这基本就是 rEFInd / OpenCore 的做法，成熟、可参考。

### 4.3 为什么把状态放文件而不是 NVRAM

- 写 ESP 上的 `state.ini` 不需要任何权限（UEFI 下没有权限概念），也不会耗尽 NVRAM；
- NVRAM 写满会导致**变砖级别**的故障（变量存储耗尽），这是真实存在的风险；
- 文件读写用 `EFI_SIMPLE_FILE_SYSTEM_PROTOCOL`，几十行代码；
- 附带好处：OS 侧只要写这个文件就能"预约下次启动"，**完全不用碰 BootOrder**。

代价：ESP 是 FAT32，无事务保证。对策是双份文件 + CRC + 损坏即回菜单。

---

## 5. 关键风险

| # | 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|---|
| 1 | **Secure Boot 拒绝加载自研 `.efi`** | 高 | 阻断 | 见 §5.1，三选一 |
| 2 | 固件差异（变量写入、Boot#### 解析） | 中 | 中 | 只读为主；写失败降级为文件；不新建 Boot#### |
| 3 | 双 ESP 认错盘，进错系统 | 中低 | 高 | 用分区 GUID 而非序号；界面显示磁盘型号+容量供确认 |
| 4 | Windows 更新抢回第一启动项 | 中 | 中 | OS 侧守护任务；或文档说明"更新后需手动改回" |
| 5 | **BitLocker 恢复** | 中 | 高 | 关闭 Secure Boot 会改变 PCR7 度量，可能触发恢复密钥提示。安装前检测并警告，提示备份恢复密钥 |
| 6 | 变砖 | 低 | 极高 | 不动分区表；只碰自己的目录；安装前导出 `efibootmgr -v`；提供一键回滚；先在 OVMF 虚拟机验证 |
| 7 | 图形界面工程量 | 高 | 中 | 用 LVGL；先做 1080p 单分辨率；HiDPI 后置 |
| 8 | 分发签名成本 | 中 | 中 | 自签 + 文档；只有商业分发才需微软签名 |

### 5.1 Secure Boot 是本项目最大的落地门槛

固件只加载 `db` 里有对应证书的 `.efi`。自研程序默认不在 `db` 里，有三条路：

| 方案 | 做法 | 成本 | 适用 |
|---|---|---|---|
| ① 关闭 Secure Boot | 固件设置里关掉 | 0 | 个人自用；但降低安全性，部分反作弊游戏（Valorant 等）要求开启 |
| ② 自签证书入 db | 自己生成密钥，签名 `koko.efi`，在固件设置里"从文件注册"证书 | 低（需要主板支持从文件 enroll） | 个人 / 小范围；多数消费级主板支持 |
| ③ 微软签名 | EV 代码签名证书 + 微软 attestation 签名 | 高（数千元/年 + 审核） | 商业分发 |

注意：`mokutil` 导入的是 MOK，**只对 shim 链有效，固件不认**。要把证书放进 `db`，通常得进固件设置界面操作，或者用 `KeyTool`/`sbctl`（需要 Setup Mode）。这一点必须在产品文档里写清楚，否则用户装完发现"启动项在，但进不去"。

**建议**：v1 明确支持"关闭 Secure Boot"和"自签 enroll"两种模式，安装器自动检测并给出对应指引；把微软签名放到 v2。

---

## 6. 图形界面选型

| 方案 | 观感 | 工作量 | 依赖 | 评价 |
|---|---|---|---|---|
| EDK2 自绘（GOP `Blt` + 内嵌字体 + 手写控件） | 完全可控 | 大 | 无 | 只在追求极致小巧时选；滚动、焦点、点击命中都要自己写 |
| EDK2 HII Forms（VFR/UNI + SetupBrowser） | BIOS Setup 风格 | **小** | EDK2 内置 | 最快出可用界面，多语言免费；但"土"，定制受限 |
| **LVGL 9 + GOP** | 现代，可做动效/触摸 | 中 | LVGL + 一个 flush 驱动 | **推荐**。LVGL 官方已提供 UEFI 集成文档，同时支持 EDK2 与 GNU-EFI 头文件 |
| GNU-EFI + LVGL | 同上 | 中 | 构建更简单 | 备选；缺 EDK2 的库（UefiBootManagerLib 等要自己补） |

LVGL 官方文档明确列出了 UEFI 需要的协议：`EFI_SIMPLE_FILE_SYSTEM_PROTOCOL`（文件）和 `EFI_GRAPHICS_OUTPUT_PROTOCOL`（绘图），并内置了 EDK2 与 GNU-EFI 两套类型定义（见 [LVGL UEFI 集成文档](https://lvgl.io/docs/open/integration/pc/uefi)）。Framework 甚至用 LVGL 重写了 EDK2 的 HII 渲染层（`LvglPkg`），说明这条路在生产环境是通的。

UEFI 图形化的几个坑，提前知道能省很多时间：

- **没有浮点**：LVGL 要开定点/软件浮点配置。
- **没有 libc**：`malloc`/`printf` 要用 EDK2 的 `AllocatePool`/`AsciiPrint` 适配。
- **没有字体**：中文必须做子集嵌入（只放用到的几百个字），否则一个全字库 10 MB+。
- **没有双缓冲**：GOP 直接写显存，注意闪烁；可以申请一块 off-screen buffer 再整块 `Blt`。
- **高分屏**：4K 下 `GOP->Mode->Info` 的像素格式可能是 BGRx，字体要按 DPI 缩放。
- **鼠标**：`EFI_SIMPLE_POINTER_PROTOCOL`（相对）+ `EFI_ABSOLUTE_POINTER_PROTOCOL`（触摸/绝对），两者都要处理。

---

## 7. 工作量估算

| 阶段 | 内容 | 人日 |
|---|---|---|
| P0 环境 | EDK2 + 工具链 + QEMU/OVMF，跑通 HelloWorld.efi，读一个变量 | 2–4 |
| P1 只读内核 | 枚举 Boot####、定位双 ESP、解析 DevicePath、文本菜单、chainload | 8–12 |
| P2 图形界面 | LVGL 接入、鼠标、倒计时、图标、中英文 | 12–20 |
| P3 安装器 | Win 与 Linux 两个安装器、写 ESP、注册启动项、签名、回滚 | 8–12 |
| P4 加固 | watchdog、失败回退、BitLocker/SB 检测、日志、恢复模式 | 5–8 |
| P5 真机验证 | 你的双硬盘机器 + 至少一台不同品牌的机器 | 5–10 |
| **合计** | | **40–66 人日** |

单人约 2–3 个月；熟悉 EDK2 的人可压到 1 个月左右。最大不确定性在 P5——不同固件的坑只有真机能暴露。

---

## 8. 现在就能做的 5 分钟实测

需要**管理员 / root**。只读命令，安全。

**Windows（管理员 PowerShell）**

```powershell
bcdedit /enum firmware
Confirm-SecureBootUEFI
manage-bde -status C:
```

**Ubuntu**

```bash
sudo efibootmgr -v
sudo mokutil --sb-state
sudo ls -R /boot/efi/EFI
```

**看三件事**

1. `BootOrder` 的顺序，以及 Windows / ubuntu 各自的 `Boot####` 编号与 DevicePath；
2. Secure Boot 是否 `enabled`；
3. BitLocker 是否开启（开了就先备份恢复密钥，再谈改造）。

**可写性测试（可选，先记下原顺序再动）**

在 Ubuntu 里：

```bash
sudo efibootmgr -v            # 先记录原样
sudo efibootmgr -n 0000       # 尝试临时设置 BootNext
sudo efibootmgr -v            # 看 BootNext 是否真的被写入
```

如果报 `Security Policy Violation` 或写入后被静默忽略，说明固件锁了启动变量——那就必须走 B 路线。这条测试能在半小时内把最大的未知数干掉。

---

## 9. 需要你拍板的四件事

1. **Secure Boot**：能接受关闭吗？还是必须保持开启？这直接决定 §5.1 走哪条路。
2. **产品形态**：只做"重启时看到的图形菜单"，还是也要 Windows 托盘 / Ubuntu 桌面里的一键切换？
3. **语义**：只要"仅本次"，还是"仅本次 + 设为默认"都要？
4. **界面风格**：BIOS 风格的快速实现（HII），还是现代卡片风格（LVGL，多花 2–3 周）？

---

## 10. 建议的下一步

先做 P0，**不碰你真实的 ESP**：

1. 在 `F:\kokoUEFI` 建 EDK2 工作区（推荐 Docker 镜像 `ghcr.io/tianocore/containers/ubuntu-22-dev`，避开 VS 2026 工具链兼容问题）；
2. 编译一个 `HelloWorld.efi`，在 QEMU + OVMF 里启动；
3. 加两个功能：`GetVariable(BootOrder)` 打印现有启动项、`EFI_SIMPLE_FILE_SYSTEM` 列出各 ESP 下的 `\EFI\*\*.efi`；
4. 你把 §8 的输出贴回来，我据此确认固件是否可写、loader 路径是否正确，再定 A/B 混合策略。

这一步 2–4 天，风险为零（全在虚拟机里）。

---

## 11. 补充：如果只要「Windows 里切到 Ubuntu，仅下一次」

如果需求收缩成"在 Windows 里点一下，下次重启进 Ubuntu"，那不需要上面这套东西——写 2 个字节的 `BootNext` 就够了，成本从 2 个月降到半天，见 [windows-oneshot.md](windows-oneshot.md)。

它同时是一个**零成本探针**：能不能写成功，直接说明你的固件锁不锁启动变量。这一条信息决定 §3 的 A/B 路线怎么选——如果 A 能用，B 就不必做。
