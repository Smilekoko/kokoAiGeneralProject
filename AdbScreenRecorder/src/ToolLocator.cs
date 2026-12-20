using System.Diagnostics;
using System.Text.Json;

namespace AdbScreenRecorder;

public sealed class AppSettings
{
    public string? CustomAdbPath { get; set; }
    public string? CustomScrcpyPath { get; set; }
    public string? CustomObsPath { get; set; }
    public string? LastSerial { get; set; }
    public string? LastOutputDir { get; set; }

    private static string ConfigFilePath => Path.Combine(AppContext.BaseDirectory, "config.json");

    public static AppSettings Load()
    {
        try
        {
            if (File.Exists(ConfigFilePath))
            {
                var json = File.ReadAllText(ConfigFilePath);
                return JsonSerializer.Deserialize<AppSettings>(json) ?? new AppSettings();
            }
        }
        catch { }
        return new AppSettings();
    }

    public void Save()
    {
        try
        {
            var json = JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(ConfigFilePath, json);
        }
        catch { }
    }
}

public static class ToolLocator
{
    public static string? FindAdb(string? customPath = null, string? resolvedScrcpyPath = null)
    {
        if (!string.IsNullOrWhiteSpace(customPath) && File.Exists(customPath)) return customPath;

        var candidates = new List<string?>
        {
            Path.Combine(AppContext.BaseDirectory, "adb.exe"),
            FindInAllPaths("adb.exe"),
            @"D:\AndroidSdk\platform-tools\adb.exe",
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Android\Sdk\platform-tools\adb.exe"),
            @"C:\Android\Sdk\platform-tools\adb.exe",
            @"C:\platform-tools\adb.exe",
            @"D:\platform-tools\adb.exe"
        };

        var scrcpy = !string.IsNullOrWhiteSpace(resolvedScrcpyPath) ? resolvedScrcpyPath : FindScrcpy();
        if (!string.IsNullOrEmpty(scrcpy))
        {
            var scrcpyDir = Path.GetDirectoryName(scrcpy);
            if (!string.IsNullOrEmpty(scrcpyDir))
            {
                candidates.Add(Path.Combine(scrcpyDir, "adb.exe"));
            }
        }

        return candidates.FirstOrDefault(p => !string.IsNullOrWhiteSpace(p) && File.Exists(p));
    }

    public static string? FindScrcpy(string? customPath = null)
    {
        if (!string.IsNullOrWhiteSpace(customPath) && File.Exists(customPath)) return customPath;

        // 1. 优先检查工具自身目录及直接子目录（方便把 scrcpy 文件夹放旁边做成绿色便携包）
        var localExe = Path.Combine(AppContext.BaseDirectory, "scrcpy.exe");
        if (File.Exists(localExe)) return localExe;
        var inAppSubDir = FindExeInMatchingSubDirs(AppContext.BaseDirectory, "*scrcpy*", "scrcpy.exe");
        if (!string.IsNullOrEmpty(inAppSubDir)) return inAppSubDir;

        // 2. 检查当前进程 + 注册表最新 User/Machine PATH
        var fromPath = FindInAllPaths("scrcpy.exe");
        if (!string.IsNullOrEmpty(fromPath)) return fromPath;

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);

        // 3. WinGet / Scoop / Chocolatey 常见安装位置
        var directCandidates = new[]
        {
            Path.Combine(localAppData, @"Microsoft\WinGet\Links\scrcpy.exe"),
            Path.Combine(userProfile, @"scoop\shims\scrcpy.exe"),
            Path.Combine(userProfile, @"scoop\apps\scrcpy\current\scrcpy.exe"),
            @"C:\ProgramData\chocolatey\bin\scrcpy.exe",
            @"C:\Program Files\scrcpy\scrcpy.exe",
            @"C:\scrcpy\scrcpy.exe",
            @"D:\scrcpy\scrcpy.exe"
        };
        var directHit = directCandidates.FirstOrDefault(File.Exists);
        if (!string.IsNullOrEmpty(directHit)) return directHit;

        // 4. WinGet Packages 目录
        var packagesDir = Path.Combine(localAppData, @"Microsoft\WinGet\Packages");
        var inWingetPkg = FindExeInMatchingSubDirs(packagesDir, "*scrcpy*", "scrcpy.exe", deep: true);
        if (!string.IsNullOrEmpty(inWingetPkg)) return inWingetPkg;

        // 5. 常见手动解压目录（桌面、下载、各盘根目录、Tools 目录）
        var commonRoots = new[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
            Path.Combine(userProfile, "Downloads"),
            @"C:\",
            @"D:\",
            @"E:\",
            @"C:\Tools",
            @"D:\Tools",
            @"E:\Tools",
            @"C:\Program Files"
        };

        foreach (var root in commonRoots)
        {
            var hit = FindExeInMatchingSubDirs(root, "*scrcpy*", "scrcpy.exe", deep: false);
            if (!string.IsNullOrEmpty(hit)) return hit;
        }

        return null;
    }

    public static string? FindObs(string? customPath = null)
    {
        if (!string.IsNullOrWhiteSpace(customPath) && File.Exists(customPath)) return customPath;

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var candidates = new List<string?>
        {
            @"C:\Program Files\obs-studio\bin\64bit\obs64.exe",
            @"C:\Program Files (x86)\obs-studio\bin\64bit\obs64.exe",
            @"D:\Program Files\obs-studio\bin\64bit\obs64.exe",
            @"D:\Tools\obs-studio\bin\64bit\obs64.exe",
            Path.Combine(localAppData, @"obs-studio\bin\64bit\obs64.exe"),
            Path.Combine(AppContext.BaseDirectory, @"obs-studio\bin\64bit\obs64.exe"),
            FindInAllPaths("obs64.exe")
        };

        return candidates.FirstOrDefault(p => !string.IsNullOrWhiteSpace(p) && File.Exists(p));
    }

    public static async Task<List<string>> ListAdbDevicesAsync(string adbPath, CancellationToken ct = default)
    {
        var devices = new List<string>();
        var (exitCode, stdout, _) = await RunProcessCaptureAsync(adbPath, "devices", ct);
        if (exitCode != 0) return devices;

        foreach (var rawLine in stdout.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            var line = rawLine.Trim();
            if (line.StartsWith("List of devices", StringComparison.OrdinalIgnoreCase)) continue;
            if (line.StartsWith("*")) continue;
            var parts = line.Split(['\t', ' '], StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length >= 2)
            {
                devices.Add($"{parts[0]} ({parts[1]})");
            }
        }
        return devices;
    }

    public static string ExtractSerial(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return string.Empty;
        var trimmed = text.Trim();
        var idx = trimmed.IndexOf(' ');
        return idx > 0 ? trimmed[..idx].Trim() : trimmed;
    }

    public static async Task<(int ExitCode, string StdOut, string StdErr)> RunProcessCaptureAsync(
        string fileName,
        string arguments,
        CancellationToken ct = default,
        int timeoutMs = 8000)
    {
        var psi = new ProcessStartInfo
        {
            FileName = fileName,
            Arguments = arguments,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };

        using var proc = new Process { StartInfo = psi };
        proc.Start();

        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        linkedCts.CancelAfter(timeoutMs);

        try
        {
            var stdoutTask = proc.StandardOutput.ReadToEndAsync(linkedCts.Token);
            var stderrTask = proc.StandardError.ReadToEndAsync(linkedCts.Token);
            await proc.WaitForExitAsync(linkedCts.Token);
            return (proc.ExitCode, await stdoutTask, await stderrTask);
        }
        catch (OperationCanceledException)
        {
            try
            {
                if (!proc.HasExited) proc.Kill(entireProcessTree: true);
            }
            catch { }
            return (-1, string.Empty, "timeout or canceled");
        }
    }

    private static string? FindExeInMatchingSubDirs(string rootDir, string dirPattern, string exeName, bool deep = false)
    {
        if (string.IsNullOrWhiteSpace(rootDir) || !Directory.Exists(rootDir)) return null;
        try
        {
            foreach (var dir in Directory.GetDirectories(rootDir, dirPattern))
            {
                var direct = Path.Combine(dir, exeName);
                if (File.Exists(direct)) return direct;

                if (deep)
                {
                    try
                    {
                        var nested = Directory.GetFiles(dir, exeName, SearchOption.AllDirectories).FirstOrDefault();
                        if (!string.IsNullOrEmpty(nested)) return nested;
                    }
                    catch { }
                }
                else
                {
                    // 常见双层解压目录：如 scrcpy-win64-v5.0.1\scrcpy-win64-v5.0.1\scrcpy.exe
                    try
                    {
                        foreach (var sub in Directory.GetDirectories(dir))
                        {
                            var nested = Path.Combine(sub, exeName);
                            if (File.Exists(nested)) return nested;
                        }
                    }
                    catch { }
                }
            }
        }
        catch { }
        return null;
    }

    private static string? FindInAllPaths(string exeName)
    {
        var pathSources = new[]
        {
            Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.Process),
            Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.User),
            Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.Machine)
        };

        foreach (var pathEnv in pathSources)
        {
            if (string.IsNullOrWhiteSpace(pathEnv)) continue;
            foreach (var rawDir in pathEnv.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
            {
                try
                {
                    var dir = Environment.ExpandEnvironmentVariables(rawDir.Trim().Trim('"'));
                    if (string.IsNullOrWhiteSpace(dir)) continue;
                    var candidate = Path.Combine(dir, exeName);
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
        }
        return null;
    }
}
