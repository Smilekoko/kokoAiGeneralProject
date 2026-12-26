<#
.SYNOPSIS
    koko 启动切换器 · 命令行版（读写 UEFI BootOrder / Boot#### / BootNext）

.DESCRIPTION
    以管理员身份运行。所有操作直接读写固件变量，不依赖 bcdedit。

.EXAMPLE
    .\uefi-boot.ps1 -List
    列出固件启动项、当前 BootNext、Secure Boot 状态。

.EXAMPLE
    .\uefi-boot.ps1 -SetNext ubuntu
    让下一次重启进入描述或路径里含 "ubuntu" 的启动项（只生效一次）。

.EXAMPLE
    .\uefi-boot.ps1 -SetNext Boot0003
    .\uefi-boot.ps1 -Clear
    .\uefi-boot.ps1 -Report -OutFile .\uefi-report.txt
#>
[CmdletBinding()]
param(
    [switch]$List,
    [string]$SetNext,
    [switch]$Clear,
    [switch]$Report,
    [string]$OutFile
)

$ErrorActionPreference = 'Stop'

$identity  = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host '需要管理员权限。请右键 PowerShell →「以管理员身份运行」，再执行本脚本。' -ForegroundColor Red
    exit 1
}

if (-not ('UefiVars' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class UefiVars
{
    public const string Guid = "{8BE4DF61-93CA-11D2-AA0D-00E098032B8C}";

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern uint GetFirmwareEnvironmentVariableW(string name, string guid, byte[] buf, uint size);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SetFirmwareEnvironmentVariableExW(string name, string guid, IntPtr buf, uint size, uint attrs);

    [DllImport("kernel32.dll")]
    static extern IntPtr GetCurrentProcess();

    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr h, uint access, out IntPtr token);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool LookupPrivilegeValueW(string sys, string name, ref long luid);

    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, ref TP newState, uint len, IntPtr prev, IntPtr ret);

    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr h);

    // 必须 Pack=4，否则 long 会按 8 字节对齐，TOKEN_PRIVILEGES 布局与原生不一致
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    struct TP { public uint Count; public long Luid; public uint Attr; }

    public static string EnablePrivilege()
    {
        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), 0x28, out token)) return "OpenProcessToken failed: " + Marshal.GetLastWin32Error();
        try
        {
            long luid = 0;
            if (!LookupPrivilegeValueW(null, "SeSystemEnvironmentPrivilege", ref luid))
                return "LookupPrivilegeValue failed: " + Marshal.GetLastWin32Error();
            var tp = new TP { Count = 1, Luid = luid, Attr = 2 };
            if (!AdjustTokenPrivileges(token, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero))
                return "AdjustTokenPrivileges failed: " + Marshal.GetLastWin32Error();
            int err = Marshal.GetLastWin32Error();
            return err == 0 ? null : "EnablePrivilege failed: " + err;
        }
        finally { CloseHandle(token); }
    }

    public static byte[] Read(string name)
    {
        var buf = new byte[65536];
        uint n = GetFirmwareEnvironmentVariableW(name, Guid, buf, (uint)buf.Length);
        if (n == 0) return null;
        var outBuf = new byte[n];
        Array.Copy(buf, outBuf, (int)n);
        return outBuf;
    }

    public static string Write(string name, byte[] data)
    {
        IntPtr p = Marshal.AllocHGlobal(data.Length == 0 ? 1 : data.Length);
        try
        {
            if (data.Length > 0) Marshal.Copy(data, 0, p, data.Length);
            bool ok = SetFirmwareEnvironmentVariableExW(name, Guid, p, (uint)data.Length, 7);
            return ok ? null : "Win32 " + Marshal.GetLastWin32Error();
        }
        finally { Marshal.FreeHGlobal(p); }
    }

    public static string Delete(string name)
    {
        bool ok = SetFirmwareEnvironmentVariableExW(name, Guid, IntPtr.Zero, 0, 0);
        return ok ? null : "Win32 " + Marshal.GetLastWin32Error();
    }

    static string FilePath(byte[] dp)
    {
        int p = 0;
        while (p + 4 <= dp.Length)
        {
            byte t = dp[p], s = dp[p + 1];
            int len = BitConverter.ToUInt16(dp, p + 2);
            if (len < 4) break;
            if (t == 0x7F) break;
            if (t == 0x04 && s == 0x04 && len > 4)
                return Encoding.Unicode.GetString(dp, p + 4, len - 4).TrimEnd('\0');
            p += len;
        }
        return "";
    }

    public class Entry
    {
        public ushort Index;
        public string Description = "";
        public string FilePath = "";
        public bool IsUbuntu
        {
            get
            {
                return Description.IndexOf("ubuntu", StringComparison.OrdinalIgnoreCase) >= 0
                    || FilePath.IndexOf(@"\EFI\ubuntu\", StringComparison.OrdinalIgnoreCase) >= 0
                    || FilePath.IndexOf("shimx64", StringComparison.OrdinalIgnoreCase) >= 0;
            }
        }
    }

    public static List<Entry> List()
    {
        var result = new List<Entry>();
        var order = Read("BootOrder");
        var indices = new List<ushort>();
        if (order != null && order.Length >= 2)
            for (int i = 0; i + 1 < order.Length; i += 2) indices.Add(BitConverter.ToUInt16(order, i));
        else
            for (int i = 0; i < 0x100; i++) indices.Add((ushort)i);

        foreach (var idx in indices)
        {
            var raw = Read(string.Format("Boot{0:X4}", idx));
            if (raw == null || raw.Length < 8) continue;
            int p = 6;
            while (p + 1 < raw.Length && !(raw[p] == 0 && raw[p + 1] == 0)) p += 2;
            var e = new Entry { Index = idx };
            e.Description = Encoding.Unicode.GetString(raw, 6, p - 6);
            int dpStart = p + 2;
            int dpLen = BitConverter.ToUInt16(raw, 4);
            if (dpStart + dpLen <= raw.Length)
            {
                var dp = new byte[dpLen];
                Array.Copy(raw, dpStart, dp, 0, dpLen);
                e.FilePath = FilePath(dp);
            }
            result.Add(e);
        }
        return result;
    }

    public static string BootNext()
    {
        var b = Read("BootNext");
        return (b != null && b.Length >= 2) ? string.Format("Boot{0:X4}", BitConverter.ToUInt16(b, 0)) : null;
    }

    public static string SecureBoot()
    {
        var b = Read("SecureBoot");
        return (b != null && b.Length >= 1) ? (b[0] != 0 ? "On" : "Off") : "Unknown";
    }

    public static string SetBootNext(ushort idx)
    {
        return Write("BootNext", BitConverter.GetBytes(idx));
    }

    public static string ClearBootNext() { return Delete("BootNext"); }
}
'@
}

$privErr = [UefiVars]::EnablePrivilege()
if ($privErr) { Write-Host "启用固件变量权限失败：$privErr" -ForegroundColor Red; exit 1 }

$lines = New-Object System.Collections.Generic.List[string]
function Emit([string]$s) { $lines.Add($s); Write-Host $s }

Emit "== koko 启动切换器 · $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') =="
Emit "Secure Boot : $([UefiVars]::SecureBoot())"
Emit "BootNext    : $(if ([UefiVars]::BootNext()) { [UefiVars]::BootNext() } else { '(未设置)' })"
Emit ""

$entries = [UefiVars]::List()
if ($entries.Count -eq 0) { Emit '没有读到任何启动项。' }

Emit "编号    名称                                    路径"
Emit ('-' * 100)
foreach ($e in $entries) {
    $mark = if ($e.IsUbuntu) { ' <== ubuntu' } else { '' }
    Emit ("{0,-7} {1,-40} {2}{3}" -f ("Boot{0:X4}" -f $e.Index), $e.Description, $e.FilePath, $mark)
}

if ($SetNext) {
    $target = $entries | Where-Object {
        ("Boot{0:X4}" -f $_.Index) -eq $SetNext -or
        $_.Description -like "*$SetNext*" -or
        $_.FilePath -like "*$SetNext*"
    } | Select-Object -First 1

    if (-not $target) { Write-Host "找不到匹配 '$SetNext' 的启动项。" -ForegroundColor Red; exit 2 }

    $err = [UefiVars]::SetBootNext($target.Index)
    if ($err) {
        Write-Host "写入 BootNext 失败：$err" -ForegroundColor Red
        Write-Host "如果 Win32 错误是 5（拒绝访问），说明固件在 Secure Boot 下不允许修改启动变量。" -ForegroundColor Yellow
        exit 3
    }
    $readBack = [UefiVars]::BootNext()
    Emit ""
    Emit "已设置 BootNext = Boot$('{0:X4}' -f $target.Index)  ($($target.Description))"
    Emit "回读校验     = $readBack"
    if ($readBack -ne ("Boot{0:X4}" -f $target.Index)) {
        Write-Host "回读与写入不一致，固件可能忽略了这次写入。" -ForegroundColor Yellow
        exit 4
    }
    Emit "提示：请用「重启」，不要用「关机再开机」——快速启动会跳过固件启动流程。"
}

if ($Clear) {
    $err = [UefiVars]::ClearBootNext()
    if ($err) { Write-Host "清除 BootNext 失败：$err" -ForegroundColor Red; exit 3 }
    Emit ""
    Emit "已清除 BootNext。"
}

if ($OutFile) {
    $lines | Out-File -FilePath $OutFile -Encoding utf8
    Write-Host "报告已写入 $OutFile"
}

if (-not ($SetNext -or $Clear -or $List -or $Report)) { }
