using System.Runtime.InteropServices;
using System.Text;

namespace KokoBootNext;

/// <summary>
/// 直接读写固件的 UEFI 全局变量（EFI_GLOBAL_VARIABLE）。
/// 只依赖 kernel32 / advapi32，不需要 bcdedit。
/// </summary>
internal static class Uefi
{
    public const string GlobalVariableGuid = "{8BE4DF61-93CA-11D2-AA0D-00E098032B8C}";

    // 固件变量属性
    public const uint EFI_VARIABLE_NON_VOLATILE = 0x00000001;
    public const uint EFI_VARIABLE_BOOTSERVICE_ACCESS = 0x00000002;
    public const uint EFI_VARIABLE_RUNTIME_ACCESS = 0x00000004;
    public const uint BootVarAttributes =
        EFI_VARIABLE_NON_VOLATILE | EFI_VARIABLE_BOOTSERVICE_ACCESS | EFI_VARIABLE_RUNTIME_ACCESS;

    const uint ERROR_INSUFFICIENT_BUFFER = 122;
    const uint ERROR_ENVVAR_NOT_FOUND = 203;

    const uint TOKEN_ADJUST_PRIVILEGES = 0x0020;
    const uint TOKEN_QUERY = 0x0008;
    const uint SE_PRIVILEGE_ENABLED = 0x00000002;

    [StructLayout(LayoutKind.Sequential)]
    struct Luid { public uint LowPart; public int HighPart; }

    [StructLayout(LayoutKind.Sequential)]
    struct TokenPrivileges
    {
        public uint PrivilegeCount;
        public Luid Luid;
        public uint Attributes;
    }

    [DllImport("kernel32.dll")]
    static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern uint GetFirmwareEnvironmentVariableW(
        string lpName, string lpGuid, byte[]? pBuffer, uint nSize);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SetFirmwareEnvironmentVariableExW(
        string lpName, string lpGuid, IntPtr pBuffer, uint nSize, uint dwAttributes);

    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr processHandle, uint desiredAccess, out IntPtr tokenHandle);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool LookupPrivilegeValueW(string? systemName, string name, ref Luid luid);

    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool AdjustTokenPrivileges(
        IntPtr tokenHandle, bool disableAllPrivileges, ref TokenPrivileges newState,
        uint bufferLength, IntPtr previousState, IntPtr returnLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr handle);

    /// <summary>打开当前进程令牌里的 SeSystemEnvironmentPrivilege。</summary>
    public static bool EnableSystemEnvironmentPrivilege(out string message)
    {
        message = string.Empty;
        if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, out var token))
        {
            message = $"OpenProcessToken 失败，Win32 {Marshal.GetLastWin32Error()}";
            return false;
        }

        try
        {
            var luid = new Luid();
            if (!LookupPrivilegeValueW(null, "SeSystemEnvironmentPrivilege", ref luid))
            {
                message = $"LookupPrivilegeValue 失败，Win32 {Marshal.GetLastWin32Error()}";
                return false;
            }

            var tp = new TokenPrivileges { PrivilegeCount = 1, Luid = luid, Attributes = SE_PRIVILEGE_ENABLED };
            if (!AdjustTokenPrivileges(token, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero))
            {
                message = $"AdjustTokenPrivileges 失败，Win32 {Marshal.GetLastWin32Error()}";
                return false;
            }

            // AdjustTokenPrivileges 在“没有该特权”时也返回 true，必须看 LastError
            var err = Marshal.GetLastWin32Error();
            if (err != 0)
            {
                message = err == 1314
                    ? "当前进程没有「管理固件环境」权限——请以管理员身份运行。"
                    : $"启用特权失败，Win32 {err}";
                return false;
            }

            return true;
        }
        finally
        {
            CloseHandle(token);
        }
    }

    public static bool IsElevated()
    {
        using var identity = System.Security.Principal.WindowsIdentity.GetCurrent();
        var principal = new System.Security.Principal.WindowsPrincipal(identity);
        return principal.IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
    }

    /// <summary>读一个固件变量；不存在或读不到返回 null 并给出 Win32 错误码。</summary>
    public static byte[]? ReadVariable(string name, out uint error)
    {
        error = 0;
        var buffer = new byte[64 * 1024];
        uint size = GetFirmwareEnvironmentVariableW(name, GlobalVariableGuid, buffer, (uint)buffer.Length);
        if (size == 0)
        {
            error = (uint)Marshal.GetLastWin32Error();
            if (error == ERROR_ENVVAR_NOT_FOUND || error == ERROR_INSUFFICIENT_BUFFER) return null;
            return null;
        }

        Array.Resize(ref buffer, (int)size);
        return buffer;
    }

    /// <summary>写固件变量（NV|BS|RT）。</summary>
    public static bool WriteVariable(string name, byte[] data, out uint error)
    {
        var ptr = Marshal.AllocHGlobal(data.Length == 0 ? 1 : data.Length);
        try
        {
            if (data.Length > 0) Marshal.Copy(data, 0, ptr, data.Length);
            var ok = SetFirmwareEnvironmentVariableExW(
                name, GlobalVariableGuid, ptr, (uint)data.Length, BootVarAttributes);
            error = ok ? 0 : (uint)Marshal.GetLastWin32Error();
            return ok;
        }
        finally
        {
            Marshal.FreeHGlobal(ptr);
        }
    }

    /// <summary>删除固件变量。</summary>
    public static bool DeleteVariable(string name, out uint error)
    {
        var ok = SetFirmwareEnvironmentVariableExW(name, GlobalVariableGuid, IntPtr.Zero, 0, 0);
        error = ok ? 0 : (uint)Marshal.GetLastWin32Error();
        return ok;
    }

    // ---------------------------------------------------------------- 启动项

    public sealed class BootEntry
    {
        public ushort Index;
        public uint Attributes;
        public string Description = string.Empty;
        public byte[] DevicePath = Array.Empty<byte>();
        public string FilePath = string.Empty;

        public bool LooksLikeUbuntu =>
            Description.Contains("ubuntu", StringComparison.OrdinalIgnoreCase) ||
            FilePath.Contains(@"\EFI\ubuntu\", StringComparison.OrdinalIgnoreCase) ||
            FilePath.Contains("shimx64", StringComparison.OrdinalIgnoreCase);

        public bool LooksLikeWindows =>
            Description.Contains("Windows Boot Manager", StringComparison.OrdinalIgnoreCase) ||
            FilePath.Contains(@"\EFI\Microsoft\Boot\", StringComparison.OrdinalIgnoreCase);

        public override string ToString() => $"Boot{Index:X4} {Description}";
    }

    public static List<BootEntry> ReadBootEntries(out string diagnostic)
    {
        var sb = new StringBuilder();
        var result = new List<BootEntry>();

        var order = ReadVariable("BootOrder", out var orderErr);
        var indices = new List<ushort>();
        if (order is { Length: >= 2 })
        {
            for (int i = 0; i + 1 < order.Length; i += 2)
                indices.Add(BitConverter.ToUInt16(order, i));
            sb.AppendLine($"BootOrder: {string.Join(", ", indices.Select(i => $"Boot{i:X4}"))}");
        }
        else
        {
            sb.AppendLine($"BootOrder 读不到（Win32 {orderErr}），退化为扫描 Boot0000..Boot00FF");
            for (int i = 0; i < 0x100; i++) indices.Add((ushort)i);
        }

        foreach (var idx in indices)
        {
            var raw = ReadVariable($"Boot{idx:X4}", out _);
            if (raw is not { Length: >= 8 }) continue;
            var entry = ParseBootEntry(idx, raw);
            if (entry is not null) result.Add(entry);
        }

        diagnostic = sb.ToString();
        return result;
    }

    static BootEntry? ParseBootEntry(ushort index, byte[] raw)
    {
        try
        {
            uint attributes = BitConverter.ToUInt32(raw, 0);
            ushort filePathLength = BitConverter.ToUInt16(raw, 4);

            int descStart = 6;
            int p = descStart;
            while (p + 1 < raw.Length && !(raw[p] == 0 && raw[p + 1] == 0)) p += 2;
            string description = Encoding.Unicode.GetString(raw, descStart, p - descStart);

            int dpStart = p + 2;
            if (dpStart + filePathLength > raw.Length) filePathLength = (ushort)Math.Max(0, raw.Length - dpStart);
            var devicePath = new byte[filePathLength];
            Array.Copy(raw, dpStart, devicePath, 0, filePathLength);

            return new BootEntry
            {
                Index = index,
                Attributes = attributes,
                Description = description,
                DevicePath = devicePath,
                FilePath = ExtractFilePath(devicePath),
            };
        }
        catch
        {
            return null;
        }
    }

    /// <summary>从 EFI_DEVICE_PATH 里抽出 Media/FilePath 节点的路径字符串。</summary>
    static string ExtractFilePath(byte[] devicePath)
    {
        int p = 0;
        while (p + 4 <= devicePath.Length)
        {
            byte type = devicePath[p];
            byte subType = devicePath[p + 1];
            ushort length = BitConverter.ToUInt16(devicePath, p + 2);
            if (length < 4) break;
            if (type == 0x7F) break; // End of device path

            if (type == 0x04 && subType == 0x04 && length > 4)
            {
                var s = Encoding.Unicode.GetString(devicePath, p + 4, length - 4);
                return s.TrimEnd('\0');
            }

            p += length;
        }
        return string.Empty;
    }

    // ---------------------------------------------------------------- 工具

    public static ushort? ReadBootNextIndex()
    {
        var raw = ReadVariable("BootNext", out _);
        if (raw is not { Length: >= 2 }) return null;
        return BitConverter.ToUInt16(raw, 0);
    }

    public static bool SetBootNext(ushort index, out uint error)
        => WriteVariable("BootNext", BitConverter.GetBytes(index), out error);

    public static bool ClearBootNext(out uint error)
        => DeleteVariable("BootNext", out error);

    public static string DescribeError(uint code) => code switch
    {
        5 => "访问被拒绝（ERROR_ACCESS_DENIED）。常见原因：固件在 Secure Boot 下把启动项当成认证变量，拒绝普通写入。",
        87 => "参数错误（ERROR_INVALID_PARAMETER），变量名或数据长度不被固件接受。",
        1314 => "权限不足（ERROR_PRIVILEGE_NOT_HELD），请以管理员身份运行。",
        203 => "变量不存在（ERROR_ENVVAR_NOT_FOUND）。",
        _ => $"Win32 错误 {code}",
    };

    public static bool? SecureBootEnabled()
    {
        var raw = ReadVariable("SecureBoot", out _);
        if (raw is { Length: >= 1 }) return raw[0] != 0;
        return null;
    }
}
