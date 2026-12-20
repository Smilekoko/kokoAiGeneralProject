using System.Diagnostics;

namespace AdbScreenRecorder;

public enum RecordMode
{
    ObsWindowOnly,
    ObsWindowAndLocalMkv,
    HeadlessLocalMkvOnly
}

public sealed class RecorderConfig
{
    public string Serial { get; set; } = "AAAAAAAA1357925001";
    public int DisplayId { get; set; } = 0;
    public string WindowTitle { get; set; } = "REC_MAIN_AAAAAAAA1357925001";
    public int WindowWidth { get; set; } = 1280;
    public int MaxFps { get; set; } = 60;
    public bool StayAwake { get; set; } = true;
    public bool NoAudio { get; set; } = true;
    public bool AlwaysOnTop { get; set; } = false;
    public RecordMode Mode { get; set; } = RecordMode.ObsWindowOnly;
    public string OutputDir { get; set; } = @"D:\adb_records";
    public string AdbPath { get; set; } = string.Empty;
    public string ScrcpyPath { get; set; } = string.Empty;
}

public enum GuardState
{
    Stopped,
    WaitingDevice,
    WaitingBootCompleted,
    Running
}

public sealed class RecorderService : IDisposable
{
    private CancellationTokenSource? _cts;
    private Task? _loopTask;
    private Process? _currentScrcpy;
    private readonly object _procLock = new();

    public event Action<GuardState, string>? StateChanged;
    public event Action<string>? LogReceived;

    public bool IsRunning => _loopTask != null && !_loopTask.IsCompleted;
    public int SessionCount { get; private set; }
    public DateTime? CurrentSessionStart { get; private set; }

    public void Start(RecorderConfig config)
    {
        if (IsRunning) return;

        SessionCount = 0;
        CurrentSessionStart = null;
        _cts = new CancellationTokenSource();
        var ct = _cts.Token;

        _loopTask = Task.Run(() => RunGuardLoopAsync(config, ct), ct);
    }

    public async Task StopAsync()
    {
        if (_cts == null) return;
        Log("正在停止守护任务...");
        try { _cts.Cancel(); } catch { }

        StopCurrentScrcpyProcess();

        if (_loopTask != null)
        {
            try
            {
                await _loopTask.WaitAsync(TimeSpan.FromSeconds(5));
            }
            catch { }
        }

        CurrentSessionStart = null;
        SetState(GuardState.Stopped, "已停止");
        Log("守护任务已停止。");
    }

    private async Task RunGuardLoopAsync(RecorderConfig cfg, CancellationToken ct)
    {
        try
        {
            if (cfg.Mode != RecordMode.ObsWindowOnly)
            {
                Directory.CreateDirectory(cfg.OutputDir);
            }

            Log($"守护已启动 | 设备 SN: {cfg.Serial} | 显示屏 ID: {cfg.DisplayId} | 模式: {cfg.Mode}");
            Log($"ADB: {cfg.AdbPath}");
            Log($"scrcpy: {cfg.ScrcpyPath}");

            while (!ct.IsCancellationRequested)
            {
                // 1. 等待 ADB 设备在线
                SetState(GuardState.WaitingDevice, $"等待设备 {cfg.Serial} 上线（重启/断连重连中）...");
                var offlineLogged = false;
                while (!ct.IsCancellationRequested)
                {
                    var (code, stdout, _) = await ToolLocator.RunProcessCaptureAsync(
                        cfg.AdbPath, $"-s \"{cfg.Serial}\" get-state", ct, 4000);
                    if (code == 0 && stdout.Trim().Equals("device", StringComparison.OrdinalIgnoreCase))
                    {
                        break;
                    }

                    if (!offlineLogged)
                    {
                        Log($"设备 {cfg.Serial} 暂未在线，持续轮询等待 ADB 重连...");
                        offlineLogged = true;
                    }

                    await Task.Delay(1000, ct);
                }

                if (ct.IsCancellationRequested) break;

                // 2. 等待 Android 系统完全启动（sys.boot_completed=1）
                SetState(GuardState.WaitingBootCompleted, $"设备 {cfg.Serial} 已连接，等待系统启动就绪...");
                var bootLogged = false;
                while (!ct.IsCancellationRequested)
                {
                    var (code, stdout, _) = await ToolLocator.RunProcessCaptureAsync(
                        cfg.AdbPath, $"-s \"{cfg.Serial}\" shell getprop sys.boot_completed", ct, 4000);
                    if (code == 0 && stdout.Trim() == "1")
                    {
                        break;
                    }

                    if (code != 0)
                    {
                        // 设备可能又掉线了，回到外层重新等在线
                        break;
                    }

                    if (!bootLogged)
                    {
                        Log("ADB 已连上，正在等待系统 boot_completed=1 ...");
                        bootLogged = true;
                    }

                    await Task.Delay(1500, ct);
                }

                if (ct.IsCancellationRequested) break;

                // 再次确认状态仍为在线且已开机
                var (verifyCode, verifyBoot, _) = await ToolLocator.RunProcessCaptureAsync(
                    cfg.AdbPath, $"-s \"{cfg.Serial}\" shell getprop sys.boot_completed", ct, 4000);
                if (verifyCode != 0 || verifyBoot.Trim() != "1")
                {
                    await Task.Delay(1000, ct);
                    continue;
                }

                // 开机刚完成时稍等 1.5 秒，避免 SurfaceFlinger / MediaCodec 尚未稳定
                if (bootLogged || SessionCount > 0)
                {
                    Log("系统已就绪，等待 1.5 秒让图形编码服务稳定...");
                    await Task.Delay(1500, ct);
                }

                // 3. 启动 scrcpy
                SessionCount++;
                CurrentSessionStart = DateTime.Now;
                string? recordFile = null;
                if (cfg.Mode != RecordMode.ObsWindowOnly)
                {
                    var ts = DateTime.Now.ToString("yyyyMMdd_HHmmss");
                    recordFile = Path.Combine(cfg.OutputDir, $"{cfg.Serial}_disp{cfg.DisplayId}_{ts}.mkv");
                }

                var args = BuildScrcpyArguments(cfg, recordFile);
                Log($"[第 {SessionCount} 次连接] 启动 scrcpy: {args}");
                if (!string.IsNullOrEmpty(recordFile))
                {
                    Log($"本地 MKV 录制文件: {recordFile}");
                }

                var modeDesc = cfg.Mode switch
                {
                    RecordMode.ObsWindowOnly => $"投屏中（窗口: {cfg.WindowTitle}）",
                    RecordMode.ObsWindowAndLocalMkv => $"投屏 + 本地 MKV 备份中",
                    RecordMode.HeadlessLocalMkvOnly => "后台静默录制 MKV 中",
                    _ => "运行中"
                };
                SetState(GuardState.Running, $"已连接（第 {SessionCount} 次）- {modeDesc}");

                var exitCode = await RunScrcpyOnceAsync(cfg, args, ct);
                var duration = CurrentSessionStart.HasValue
                    ? DateTime.Now - CurrentSessionStart.Value
                    : TimeSpan.Zero;
                CurrentSessionStart = null;

                if (ct.IsCancellationRequested) break;

                Log($"[第 {SessionCount} 次连接] scrcpy 已退出（ExitCode={exitCode}，持续 {duration:hh\\:mm\\:ss}），设备可能正在重启，2 秒后自动重连...");
                await Task.Delay(2000, ct);
            }
        }
        catch (OperationCanceledException)
        {
            // 正常取消
        }
        catch (Exception ex)
        {
            Log($"守护异常: {ex.Message}");
            SetState(GuardState.Stopped, $"异常停止: {ex.Message}");
        }
    }

    private static string BuildScrcpyArguments(RecorderConfig cfg, string? recordFile)
    {
        var args = new List<string>
        {
            $"-s \"{cfg.Serial}\"",
            $"--display-id={cfg.DisplayId}",
            $"--max-fps={cfg.MaxFps}"
        };

        if (cfg.NoAudio) args.Add("--no-audio");
        if (cfg.StayAwake) args.Add("--stay-awake");

        if (cfg.Mode == RecordMode.HeadlessLocalMkvOnly)
        {
            args.Add("--no-playback");
        }
        else
        {
            args.Add($"--window-title=\"{cfg.WindowTitle}\"");
            if (cfg.WindowWidth > 0) args.Add($"--window-width={cfg.WindowWidth}");
            if (cfg.AlwaysOnTop) args.Add("--always-on-top");
        }

        if (!string.IsNullOrEmpty(recordFile))
        {
            args.Add($"--record=\"{recordFile}\"");
            args.Add("--record-format=mkv");
        }

        return string.Join(" ", args);
    }

    private async Task<int> RunScrcpyOnceAsync(RecorderConfig cfg, string arguments, CancellationToken ct)
    {
        var psi = new ProcessStartInfo
        {
            FileName = cfg.ScrcpyPath,
            Arguments = arguments,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            WorkingDirectory = Path.GetDirectoryName(cfg.ScrcpyPath) ?? Environment.CurrentDirectory
        };

        // 强制 scrcpy 复用同一个 adb.exe，防止多版本 adb server 冲突导致断连
        if (!string.IsNullOrWhiteSpace(cfg.AdbPath) && File.Exists(cfg.AdbPath))
        {
            psi.Environment["ADB"] = cfg.AdbPath;
        }

        var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
        proc.OutputDataReceived += (_, e) =>
        {
            if (!string.IsNullOrWhiteSpace(e.Data)) Log($"[scrcpy] {e.Data}");
        };
        proc.ErrorDataReceived += (_, e) =>
        {
            if (!string.IsNullOrWhiteSpace(e.Data)) Log($"[scrcpy] {e.Data}");
        };

        lock (_procLock)
        {
            _currentScrcpy = proc;
        }

        try
        {
            proc.Start();
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();

            await proc.WaitForExitAsync(ct);
            return proc.ExitCode;
        }
        catch (OperationCanceledException)
        {
            StopCurrentScrcpyProcess();
            return 0;
        }
        finally
        {
            lock (_procLock)
            {
                if (ReferenceEquals(_currentScrcpy, proc))
                {
                    _currentScrcpy = null;
                }
            }
            try { proc.Dispose(); } catch { }
        }
    }

    private void StopCurrentScrcpyProcess()
    {
        Process? proc;
        lock (_procLock)
        {
            proc = _currentScrcpy;
        }

        if (proc == null) return;

        try
        {
            if (!proc.HasExited)
            {
                // 先尝试正常关闭窗口以便 MKV 完整收尾
                if (proc.CloseMainWindow())
                {
                    proc.WaitForExit(2000);
                }
                if (!proc.HasExited)
                {
                    proc.Kill(entireProcessTree: true);
                }
            }
        }
        catch { }
    }

    private void SetState(GuardState state, string message) => StateChanged?.Invoke(state, message);
    private void Log(string message) => LogReceived?.Invoke($"[{DateTime.Now:HH:mm:ss}] {message}");

    public void Dispose()
    {
        try { _cts?.Cancel(); } catch { }
        StopCurrentScrcpyProcess();
        _cts?.Dispose();
    }
}
