using System.Diagnostics;

namespace AdbScreenRecorder;

public sealed class MainForm : Form
{
    private readonly RecorderService _service = new();
    private readonly System.Windows.Forms.Timer _uiTimer = new() { Interval = 1000 };
    private readonly AppSettings _settings = AppSettings.Load();

    // 控件
    private readonly ComboBox _cboSerial = new();
    private readonly Button _btnRefreshDevices = new();
    private readonly NumericUpDown _numDisplayId = new();
    private readonly TextBox _txtWindowTitle = new();
    private readonly NumericUpDown _numWindowWidth = new();
    private readonly ComboBox _cboFps = new();

    private readonly RadioButton _rbObsOnly = new();
    private readonly RadioButton _rbObsAndMkv = new();
    private readonly RadioButton _rbHeadlessMkv = new();

    private readonly CheckBox _chkStayAwake = new();
    private readonly CheckBox _chkNoAudio = new();
    private readonly CheckBox _chkAlwaysOnTop = new();
    private readonly CheckBox _chkObsAutoRecord = new();

    private readonly TextBox _txtOutputDir = new();
    private readonly Button _btnBrowseDir = new();
    private readonly Button _btnOpenDir = new();

    private readonly Label _lblToolsStatus = new();
    private readonly Button _btnToolPaths = new();
    private readonly Panel _pnlStatusBar = new();
    private readonly Label _lblStatusText = new();

    private readonly Button _btnStart = new();
    private readonly Button _btnStop = new();
    private readonly Button _btnConfigObs = new();
    private readonly Button _btnLaunchObs = new();
    private readonly Button _btnRebootDevice = new();
    private readonly Button _btnClearLog = new();

    private readonly TextBox _txtLog = new();

    private string? _adbPath;
    private string? _scrcpyPath;
    private string? _obsPath;

    public MainForm()
    {
        Text = "ADB 自动重连录屏守护工具 (scrcpy + OBS)";
        Width = 940;
        Height = 760;
        MinimumSize = new Size(840, 680);
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Microsoft YaHei UI", 9.5f);

        InitializeLayout();
        BindEvents();
        DetectTools();
    }

    private void InitializeLayout()
    {
        var root = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(12),
            ColumnCount = 1,
            RowCount = 5
        };
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize)); // 状态栏
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize)); // 设备与窗口配置
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize)); // 录制模式与路径
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize)); // 操作按钮行
        root.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); // 日志

        // 1. 顶部状态栏
        _pnlStatusBar.Dock = DockStyle.Fill;
        _pnlStatusBar.Height = 44;
        _pnlStatusBar.BackColor = Color.FromArgb(235, 238, 242);
        _pnlStatusBar.Padding = new Padding(12, 8, 12, 8);
        _pnlStatusBar.Margin = new Padding(0, 0, 0, 8);

        _lblStatusText.Dock = DockStyle.Fill;
        _lblStatusText.Text = "● 状态：未启动";
        _lblStatusText.Font = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold);
        _lblStatusText.ForeColor = Color.FromArgb(70, 75, 85);
        _lblStatusText.TextAlign = ContentAlignment.MiddleLeft;
        _pnlStatusBar.Controls.Add(_lblStatusText);

        // 2. 设备与窗口配置组
        var grpDevice = new GroupBox
        {
            Text = "设备与投屏窗口配置",
            Dock = DockStyle.Fill,
            AutoSize = true,
            Padding = new Padding(10, 8, 10, 8),
            Margin = new Padding(0, 0, 0, 8)
        };
        var tblDevice = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            ColumnCount = 6,
            RowCount = 3
        };
        tblDevice.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tblDevice.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 55));
        tblDevice.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tblDevice.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tblDevice.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 45));
        tblDevice.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));

        // Row 0: 设备 SN + 刷新 + 显示屏 ID
        tblDevice.Controls.Add(MakeLabel("设备 SN："), 0, 0);
        _cboSerial.Dock = DockStyle.Fill;
        _cboSerial.Text = "AAAAAAAA1357925001";
        tblDevice.Controls.Add(_cboSerial, 1, 0);

        _btnRefreshDevices.Text = "刷新设备";
        _btnRefreshDevices.AutoSize = true;
        _btnRefreshDevices.Padding = new Padding(6, 2, 6, 2);
        tblDevice.Controls.Add(_btnRefreshDevices, 2, 0);

        tblDevice.Controls.Add(MakeLabel("显示屏 ID："), 3, 0);
        _numDisplayId.Minimum = 0;
        _numDisplayId.Maximum = 10;
        _numDisplayId.Value = 0;
        _numDisplayId.Width = 70;
        tblDevice.Controls.Add(_numDisplayId, 4, 0);
        tblDevice.Controls.Add(MakeHintLabel("(0=主屏 1920x1080)"), 5, 0);

        // Row 1: 窗口标题 + 窗口宽度 + 帧率
        tblDevice.Controls.Add(MakeLabel("OBS 捕获窗口标题："), 0, 1);
        _txtWindowTitle.Dock = DockStyle.Fill;
        _txtWindowTitle.Text = "REC_MAIN_AAAAAAAA1357925001";
        tblDevice.Controls.Add(_txtWindowTitle, 1, 1);
        tblDevice.SetColumnSpan(_txtWindowTitle, 2);

        tblDevice.Controls.Add(MakeLabel("预览宽度 / FPS："), 3, 1);
        var pnlSizeFps = new FlowLayoutPanel
        {
            AutoSize = true,
            FlowDirection = FlowDirection.LeftToRight,
            WrapContents = false,
            Margin = new Padding(0)
        };
        _numWindowWidth.Minimum = 320;
        _numWindowWidth.Maximum = 1920;
        _numWindowWidth.Increment = 80;
        _numWindowWidth.Value = 1280;
        _numWindowWidth.Width = 75;
        _cboFps.DropDownStyle = ComboBoxStyle.DropDownList;
        _cboFps.Items.AddRange(["60", "30"]);
        _cboFps.SelectedIndex = 0;
        _cboFps.Width = 65;
        pnlSizeFps.Controls.Add(_numWindowWidth);
        pnlSizeFps.Controls.Add(new Label { Text = "px   ", AutoSize = true, Padding = new Padding(2, 6, 0, 0) });
        pnlSizeFps.Controls.Add(_cboFps);
        pnlSizeFps.Controls.Add(new Label { Text = "fps", AutoSize = true, Padding = new Padding(2, 6, 0, 0) });
        tblDevice.Controls.Add(pnlSizeFps, 4, 1);
        tblDevice.SetColumnSpan(pnlSizeFps, 2);

        // Row 2: 开关选项
        var pnlFlags = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            FlowDirection = FlowDirection.LeftToRight,
            Margin = new Padding(0, 6, 0, 0)
        };
        _chkStayAwake.Text = "保持设备亮屏 (--stay-awake)";
        _chkStayAwake.AutoSize = true;
        _chkStayAwake.Checked = true;

        _chkNoAudio.Text = "关闭音频采集 (--no-audio，防断流)";
        _chkNoAudio.AutoSize = true;
        _chkNoAudio.Checked = true;
        _chkNoAudio.Margin = new Padding(14, 3, 3, 3);

        _chkAlwaysOnTop.Text = "投屏窗口置顶";
        _chkAlwaysOnTop.AutoSize = true;
        _chkAlwaysOnTop.Margin = new Padding(14, 3, 3, 3);

        pnlFlags.Controls.AddRange([_chkStayAwake, _chkNoAudio, _chkAlwaysOnTop]);
        tblDevice.Controls.Add(pnlFlags, 0, 2);
        tblDevice.SetColumnSpan(pnlFlags, 6);

        grpDevice.Controls.Add(tblDevice);

        // 3. 录制模式与输出目录组
        var grpMode = new GroupBox
        {
            Text = "录制模式与输出目录",
            Dock = DockStyle.Fill,
            AutoSize = true,
            Padding = new Padding(10, 8, 10, 8),
            Margin = new Padding(0, 0, 0, 8)
        };
        var tblMode = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            ColumnCount = 4,
            RowCount = 3
        };
        tblMode.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tblMode.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        tblMode.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tblMode.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));

        var pnlModes = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            FlowDirection = FlowDirection.LeftToRight,
            WrapContents = true
        };
        _rbObsOnly.Text = "OBS 窗口模式（推荐，配合 OBS 录成单条连续视频）";
        _rbObsOnly.AutoSize = true;
        _rbObsOnly.Checked = true;

        _rbObsAndMkv.Text = "OBS 窗口 + 本地分段 MKV 双保险";
        _rbObsAndMkv.AutoSize = true;
        _rbObsAndMkv.Margin = new Padding(14, 3, 3, 3);

        _rbHeadlessMkv.Text = "纯后台无窗口录 MKV（不依赖 OBS）";
        _rbHeadlessMkv.AutoSize = true;
        _rbHeadlessMkv.Margin = new Padding(14, 3, 3, 3);

        pnlModes.Controls.AddRange([_rbObsOnly, _rbObsAndMkv, _rbHeadlessMkv]);
        tblMode.Controls.Add(pnlModes, 0, 0);
        tblMode.SetColumnSpan(pnlModes, 4);

        tblMode.Controls.Add(MakeLabel("录像保存目录："), 0, 1);
        _txtOutputDir.Dock = DockStyle.Fill;
        _txtOutputDir.Text = @"D:\adb_records";
        tblMode.Controls.Add(_txtOutputDir, 1, 1);

        _btnBrowseDir.Text = "浏览...";
        _btnBrowseDir.AutoSize = true;
        tblMode.Controls.Add(_btnBrowseDir, 2, 1);

        _btnOpenDir.Text = "打开目录";
        _btnOpenDir.AutoSize = true;
        tblMode.Controls.Add(_btnOpenDir, 3, 1);

        _lblToolsStatus.AutoSize = true;
        _lblToolsStatus.ForeColor = Color.DimGray;
        _lblToolsStatus.Margin = new Padding(3, 8, 3, 0);
        tblMode.Controls.Add(_lblToolsStatus, 0, 2);
        tblMode.SetColumnSpan(_lblToolsStatus, 3);

        _btnToolPaths.Text = "指定工具路径...";
        _btnToolPaths.AutoSize = true;
        _btnToolPaths.Margin = new Padding(3, 4, 3, 0);
        tblMode.Controls.Add(_btnToolPaths, 3, 2);

        grpMode.Controls.Add(tblMode);

        // 4. 核心控制按钮区
        var pnlActions = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            FlowDirection = FlowDirection.LeftToRight,
            WrapContents = true,
            Margin = new Padding(0, 0, 0, 8)
        };

        _btnStart.Text = "▶ 启动自动重连守护";
        _btnStart.AutoSize = true;
        _btnStart.Padding = new Padding(10, 6, 10, 6);
        _btnStart.BackColor = Color.FromArgb(22, 130, 72);
        _btnStart.ForeColor = Color.White;
        _btnStart.FlatStyle = FlatStyle.Flat;
        _btnStart.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold);

        _btnStop.Text = "■ 停止守护";
        _btnStop.AutoSize = true;
        _btnStop.Padding = new Padding(10, 6, 10, 6);
        _btnStop.Enabled = false;

        _btnConfigObs.Text = "⚙ 一键配置 OBS 场景";
        _btnConfigObs.AutoSize = true;
        _btnConfigObs.Padding = new Padding(8, 6, 8, 6);

        _btnLaunchObs.Text = "🎬 启动 OBS Studio";
        _btnLaunchObs.AutoSize = true;
        _btnLaunchObs.Padding = new Padding(8, 6, 8, 6);

        _chkObsAutoRecord.Text = "启动 OBS 自动开录";
        _chkObsAutoRecord.AutoSize = true;
        _chkObsAutoRecord.Checked = false;
        _chkObsAutoRecord.Margin = new Padding(6, 10, 10, 3);

        _btnRebootDevice.Text = "↻ 重启设备测试";
        _btnRebootDevice.AutoSize = true;
        _btnRebootDevice.Padding = new Padding(8, 6, 8, 6);

        _btnClearLog.Text = "清空日志";
        _btnClearLog.AutoSize = true;
        _btnClearLog.Padding = new Padding(8, 6, 8, 6);

        pnlActions.Controls.AddRange([
            _btnStart, _btnStop, _btnConfigObs, _btnLaunchObs, _chkObsAutoRecord, _btnRebootDevice, _btnClearLog
        ]);

        // 5. 运行日志区
        var grpLog = new GroupBox
        {
            Text = "运行日志（设备上线 / 重启断连 / 自动重连记录）",
            Dock = DockStyle.Fill,
            Padding = new Padding(8)
        };
        _txtLog.Dock = DockStyle.Fill;
        _txtLog.Multiline = true;
        _txtLog.ReadOnly = true;
        _txtLog.ScrollBars = ScrollBars.Both;
        _txtLog.WordWrap = false;
        _txtLog.Font = new Font("Consolas", 9.5f);
        _txtLog.BackColor = Color.FromArgb(24, 26, 30);
        _txtLog.ForeColor = Color.FromArgb(220, 226, 232);
        grpLog.Controls.Add(_txtLog);

        root.Controls.Add(_pnlStatusBar, 0, 0);
        root.Controls.Add(grpDevice, 0, 1);
        root.Controls.Add(grpMode, 0, 2);
        root.Controls.Add(pnlActions, 0, 3);
        root.Controls.Add(grpLog, 0, 4);

        Controls.Add(root);
    }

    private void BindEvents()
    {
        _btnRefreshDevices.Click += async (_, _) => await RefreshDevicesAsync();
        _cboSerial.TextChanged += (_, _) =>
        {
            var sn = ToolLocator.ExtractSerial(_cboSerial.Text);
            if (!string.IsNullOrWhiteSpace(sn) && _txtWindowTitle.Text.StartsWith("REC_MAIN_", StringComparison.Ordinal))
            {
                _txtWindowTitle.Text = $"REC_MAIN_{sn}";
            }
        };

        _btnBrowseDir.Click += (_, _) =>
        {
            using var dlg = new FolderBrowserDialog
            {
                Description = "选择录像文件保存目录",
                SelectedPath = Directory.Exists(_txtOutputDir.Text) ? _txtOutputDir.Text : @"D:\"
            };
            if (dlg.ShowDialog(this) == DialogResult.OK)
            {
                _txtOutputDir.Text = dlg.SelectedPath;
            }
        };

        _btnOpenDir.Click += (_, _) =>
        {
            var dir = _txtOutputDir.Text.Trim();
            if (string.IsNullOrEmpty(dir)) return;
            Directory.CreateDirectory(dir);
            Process.Start(new ProcessStartInfo { FileName = dir, UseShellExecute = true });
        };

        _btnStart.Click += (_, _) => StartGuard();
        _btnStop.Click += async (_, _) => await StopGuardAsync();
        _btnToolPaths.Click += (_, _) => ShowToolPathsDialog();
        _btnConfigObs.Click += (_, _) => ConfigureObs();
        _btnLaunchObs.Click += (_, _) => LaunchObs();
        _btnRebootDevice.Click += async (_, _) => await RebootDeviceAsync();
        _btnClearLog.Click += (_, _) => _txtLog.Clear();

        _service.StateChanged += (state, msg) => BeginInvoke(() => UpdateStatusBar(state, msg));
        _service.LogReceived += line => BeginInvoke(() => AppendLog(line));

        _uiTimer.Tick += (_, _) =>
        {
            if (_service.IsRunning && _service.CurrentSessionStart.HasValue)
            {
                var elapsed = DateTime.Now - _service.CurrentSessionStart.Value;
                _lblStatusText.Text = $"● 运行中（第 {_service.SessionCount} 次连接 | 本次持续 {elapsed:hh\\:mm\\:ss} | 窗口: {_txtWindowTitle.Text.Trim()}）";
            }
        };

        Load += async (_, _) =>
        {
            if (!string.IsNullOrWhiteSpace(_settings.LastSerial)) _cboSerial.Text = _settings.LastSerial;
            if (!string.IsNullOrWhiteSpace(_settings.LastOutputDir)) _txtOutputDir.Text = _settings.LastOutputDir;
            await RefreshDevicesAsync();
        };
        FormClosing += async (_, e) =>
        {
            if (_service.IsRunning)
            {
                e.Cancel = true;
                await StopGuardAsync();
                Close();
            }
        };
    }

    private void DetectTools()
    {
        _scrcpyPath = ToolLocator.FindScrcpy(_settings.CustomScrcpyPath);
        _adbPath = ToolLocator.FindAdb(_settings.CustomAdbPath, _scrcpyPath);
        _obsPath = ToolLocator.FindObs(_settings.CustomObsPath);

        var adbText = _adbPath != null ? "✔ ADB" : "✘ 未找到 ADB";
        var scrcpyText = _scrcpyPath != null ? "✔ scrcpy" : "✘ 未找到 scrcpy（请点右侧指定路径）";
        var obsText = _obsPath != null ? "✔ OBS Studio" : "⚠ 未检测到 OBS Studio";
        _lblToolsStatus.Text = $"环境检测：  {adbText}    |    {scrcpyText}    |    {obsText}";
    }

    private void ShowToolPathsDialog()
    {
        DetectTools();
        using var dlg = new Form
        {
            Text = "指定工具路径（留空则自动查找）",
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false,
            StartPosition = FormStartPosition.CenterParent,
            AutoScaleMode = AutoScaleMode.Dpi,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            MinimumSize = new Size(740, 0),
            Padding = new Padding(14),
            Font = Font
        };

        var rootPanel = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            ColumnCount = 1,
            RowCount = 2
        };
        rootPanel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        rootPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        rootPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));

        var tbl = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            ColumnCount = 3,
            RowCount = 3,
            MinimumSize = new Size(680, 0)
        };
        tbl.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tbl.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        tbl.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tbl.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        tbl.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        tbl.RowStyles.Add(new RowStyle(SizeType.AutoSize));

        var txtScrcpy = new TextBox { Dock = DockStyle.Fill, Margin = new Padding(4, 6, 8, 6), Text = _settings.CustomScrcpyPath ?? _scrcpyPath ?? string.Empty };
        var txtAdb = new TextBox { Dock = DockStyle.Fill, Margin = new Padding(4, 6, 8, 6), Text = _settings.CustomAdbPath ?? _adbPath ?? string.Empty };
        var txtObs = new TextBox { Dock = DockStyle.Fill, Margin = new Padding(4, 6, 8, 6), Text = _settings.CustomObsPath ?? _obsPath ?? string.Empty };

        Button MakeBrowse(TextBox target, string exeName)
        {
            var btn = new Button
            {
                Text = "浏览...",
                AutoSize = true,
                Anchor = AnchorStyles.Left,
                Margin = new Padding(0, 4, 0, 4),
                Padding = new Padding(8, 2, 8, 2)
            };
            btn.Click += (_, _) =>
            {
                using var ofd = new OpenFileDialog
                {
                    Title = $"选择 {exeName}",
                    Filter = $"{exeName}|{exeName}|可执行文件 (*.exe)|*.exe"
                };
                if (File.Exists(target.Text)) ofd.InitialDirectory = Path.GetDirectoryName(target.Text);
                if (ofd.ShowDialog(dlg) == DialogResult.OK) target.Text = ofd.FileName;
            };
            return btn;
        }

        tbl.Controls.Add(MakeLabel("scrcpy.exe："), 0, 0);
        tbl.Controls.Add(txtScrcpy, 1, 0);
        tbl.Controls.Add(MakeBrowse(txtScrcpy, "scrcpy.exe"), 2, 0);

        tbl.Controls.Add(MakeLabel("adb.exe："), 0, 1);
        tbl.Controls.Add(txtAdb, 1, 1);
        tbl.Controls.Add(MakeBrowse(txtAdb, "adb.exe"), 2, 1);

        tbl.Controls.Add(MakeLabel("obs64.exe："), 0, 2);
        tbl.Controls.Add(txtObs, 1, 2);
        tbl.Controls.Add(MakeBrowse(txtObs, "obs64.exe"), 2, 2);

        var pnlBtns = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            FlowDirection = FlowDirection.RightToLeft,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            WrapContents = false,
            Margin = new Padding(0, 14, 0, 2)
        };
        var btnOk = new Button { Text = "保存并检测", AutoSize = true, DialogResult = DialogResult.OK, Padding = new Padding(12, 5, 12, 5), Margin = new Padding(8, 0, 0, 0) };
        var btnCancel = new Button { Text = "取消", AutoSize = true, DialogResult = DialogResult.Cancel, Padding = new Padding(12, 5, 12, 5), Margin = new Padding(8, 0, 0, 0) };
        var btnReset = new Button { Text = "清空并自动查找", AutoSize = true, Padding = new Padding(10, 5, 10, 5), Margin = new Padding(0, 0, 0, 0) };
        btnReset.Click += (_, _) =>
        {
            txtScrcpy.Text = string.Empty;
            txtAdb.Text = string.Empty;
            txtObs.Text = string.Empty;
        };

        pnlBtns.Controls.AddRange([btnOk, btnCancel, btnReset]);

        rootPanel.Controls.Add(tbl, 0, 0);
        rootPanel.Controls.Add(pnlBtns, 0, 1);

        dlg.Controls.Add(rootPanel);
        dlg.AcceptButton = btnOk;
        dlg.CancelButton = btnCancel;

        if (dlg.ShowDialog(this) == DialogResult.OK)
        {
            _settings.CustomScrcpyPath = string.IsNullOrWhiteSpace(txtScrcpy.Text) ? null : txtScrcpy.Text.Trim();
            _settings.CustomAdbPath = string.IsNullOrWhiteSpace(txtAdb.Text) ? null : txtAdb.Text.Trim();
            _settings.CustomObsPath = string.IsNullOrWhiteSpace(txtObs.Text) ? null : txtObs.Text.Trim();
            _settings.Save();
            DetectTools();
            AppendLog($"[{DateTime.Now:HH:mm:ss}] 工具路径已更新 | scrcpy={_scrcpyPath ?? "未找到"} | adb={_adbPath ?? "未找到"} | obs={_obsPath ?? "未找到"}");
        }
    }

    private async Task RefreshDevicesAsync()
    {
        DetectTools();
        if (string.IsNullOrEmpty(_adbPath))
        {
            AppendLog($"[{DateTime.Now:HH:mm:ss}] 未找到 adb.exe，请检查 Android SDK 或 PATH。");
            return;
        }

        _btnRefreshDevices.Enabled = false;
        try
        {
            var currentSn = ToolLocator.ExtractSerial(_cboSerial.Text);
            var list = await ToolLocator.ListAdbDevicesAsync(_adbPath);
            _cboSerial.Items.Clear();
            foreach (var item in list)
            {
                _cboSerial.Items.Add(item);
            }

            if (list.Count > 0)
            {
                var match = list.FirstOrDefault(x => x.StartsWith(currentSn, StringComparison.OrdinalIgnoreCase));
                _cboSerial.Text = match ?? list[0];
                AppendLog($"[{DateTime.Now:HH:mm:ss}] 检测到 {list.Count} 台 ADB 设备: {string.Join(", ", list)}");
            }
            else
            {
                AppendLog($"[{DateTime.Now:HH:mm:ss}] 当前未检测到在线 ADB 设备（启动守护后将持续等待设备上线）。");
            }
        }
        finally
        {
            _btnRefreshDevices.Enabled = true;
        }
    }

    private void StartGuard()
    {
        DetectTools();
        if (string.IsNullOrEmpty(_adbPath))
        {
            MessageBox.Show(this, "未找到 adb.exe，无法启动守护。", "缺少依赖", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        if (string.IsNullOrEmpty(_scrcpyPath))
        {
            MessageBox.Show(this, "未找到 scrcpy.exe。\n\n解决方法（任选其一）：\n1. 点击界面中的“指定工具路径...”手动选择 scrcpy.exe；\n2. 将整个 scrcpy 文件夹放在本程序同目录下；\n3. 将 scrcpy 所在目录加入系统 PATH。", "缺少依赖", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        _settings.LastSerial = ToolLocator.ExtractSerial(_cboSerial.Text);
        _settings.LastOutputDir = _txtOutputDir.Text.Trim();
        _settings.Save();

        var serial = ToolLocator.ExtractSerial(_cboSerial.Text);
        if (string.IsNullOrWhiteSpace(serial))
        {
            MessageBox.Show(this, "请输入或选择设备 SN。", "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        var cfg = new RecorderConfig
        {
            Serial = serial,
            DisplayId = (int)_numDisplayId.Value,
            WindowTitle = string.IsNullOrWhiteSpace(_txtWindowTitle.Text) ? $"REC_MAIN_{serial}" : _txtWindowTitle.Text.Trim(),
            WindowWidth = (int)_numWindowWidth.Value,
            MaxFps = int.TryParse(_cboFps.Text, out var fps) ? fps : 60,
            StayAwake = _chkStayAwake.Checked,
            NoAudio = _chkNoAudio.Checked,
            AlwaysOnTop = _chkAlwaysOnTop.Checked,
            OutputDir = string.IsNullOrWhiteSpace(_txtOutputDir.Text) ? @"D:\adb_records" : _txtOutputDir.Text.Trim(),
            AdbPath = _adbPath,
            ScrcpyPath = _scrcpyPath,
            Mode = _rbHeadlessMkv.Checked
                ? RecordMode.HeadlessLocalMkvOnly
                : _rbObsAndMkv.Checked
                    ? RecordMode.ObsWindowAndLocalMkv
                    : RecordMode.ObsWindowOnly
        };

        SetInputsEnabled(false);
        _btnStart.Enabled = false;
        _btnStop.Enabled = true;
        _uiTimer.Start();

        _service.Start(cfg);
    }

    private async Task StopGuardAsync()
    {
        _btnStop.Enabled = false;
        _uiTimer.Stop();
        await _service.StopAsync();
        SetInputsEnabled(true);
        _btnStart.Enabled = true;
    }

    private void ConfigureObs()
    {
        DetectTools();
        var title = _txtWindowTitle.Text.Trim();
        var outDir = string.IsNullOrWhiteSpace(_txtOutputDir.Text) ? @"D:\adb_records" : _txtOutputDir.Text.Trim();
        var fps = int.TryParse(_cboFps.Text, out var f) ? f : 60;

        var (ok, msg) = ObsHelper.WriteObsConfig(title, outDir, fps);
        AppendLog($"[{DateTime.Now:HH:mm:ss}] {msg.Replace('\n', ' ')}");
        MessageBox.Show(this, msg, ok ? "OBS 配置完成" : "OBS 配置提示",
            MessageBoxButtons.OK, ok ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
    }

    private void LaunchObs()
    {
        DetectTools();
        if (string.IsNullOrEmpty(_obsPath))
        {
            MessageBox.Show(this, "未检测到 OBS Studio (obs64.exe)，请先确认安装完成。", "未找到 OBS", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        // 如果还没生成过场景且 OBS 未在运行，自动先写入一次
        var scenePath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "obs-studio", "basic", "scenes", $"{ObsHelper.CollectionName}.json");
        if (!File.Exists(scenePath) && !ObsHelper.IsObsRunning())
        {
            var fps = int.TryParse(_cboFps.Text, out var f) ? f : 60;
            var (cfgOk, cfgMsg) = ObsHelper.WriteObsConfig(_txtWindowTitle.Text.Trim(), _txtOutputDir.Text.Trim(), fps);
            AppendLog($"[{DateTime.Now:HH:mm:ss}] 自动初始化 OBS 场景: {(cfgOk ? "成功" : cfgMsg)}");
        }

        var (ok, msg) = ObsHelper.LaunchObs(_obsPath, _chkObsAutoRecord.Checked);
        AppendLog($"[{DateTime.Now:HH:mm:ss}] {msg}");
        if (!ok)
        {
            MessageBox.Show(this, msg, "启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private async Task RebootDeviceAsync()
    {
        DetectTools();
        var serial = ToolLocator.ExtractSerial(_cboSerial.Text);
        if (string.IsNullOrEmpty(_adbPath) || string.IsNullOrWhiteSpace(serial))
        {
            MessageBox.Show(this, "请确认 ADB 可用且已填入设备 SN。", "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        var confirm = MessageBox.Show(
            this,
            $"确认重启设备 {serial} 吗？\n重启后本工具会自动等待设备开机并重新拉起投屏窗口。",
            "确认重启设备",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Question);

        if (confirm != DialogResult.Yes) return;

        AppendLog($"[{DateTime.Now:HH:mm:ss}] 正在发送重启指令: adb -s {serial} reboot");
        var (code, _, err) = await ToolLocator.RunProcessCaptureAsync(_adbPath, $"-s \"{serial}\" reboot");
        if (code == 0)
        {
            AppendLog($"[{DateTime.Now:HH:mm:ss}] 已触发设备 {serial} 重启，等待自动断连与重连...");
        }
        else
        {
            AppendLog($"[{DateTime.Now:HH:mm:ss}] 重启命令失败 (ExitCode={code}): {err}");
        }
    }

    private void SetInputsEnabled(bool enabled)
    {
        _cboSerial.Enabled = enabled;
        _btnRefreshDevices.Enabled = enabled;
        _numDisplayId.Enabled = enabled;
        _txtWindowTitle.Enabled = enabled;
        _numWindowWidth.Enabled = enabled;
        _cboFps.Enabled = enabled;
        _rbObsOnly.Enabled = enabled;
        _rbObsAndMkv.Enabled = enabled;
        _rbHeadlessMkv.Enabled = enabled;
        _chkStayAwake.Enabled = enabled;
        _chkNoAudio.Enabled = enabled;
        _chkAlwaysOnTop.Enabled = enabled;
        _txtOutputDir.Enabled = enabled;
        _btnBrowseDir.Enabled = enabled;
    }

    private void UpdateStatusBar(GuardState state, string text)
    {
        _lblStatusText.Text = $"● {text}";
        switch (state)
        {
            case GuardState.Stopped:
                _pnlStatusBar.BackColor = Color.FromArgb(235, 238, 242);
                _lblStatusText.ForeColor = Color.FromArgb(70, 75, 85);
                break;
            case GuardState.WaitingDevice:
                _pnlStatusBar.BackColor = Color.FromArgb(255, 243, 224);
                _lblStatusText.ForeColor = Color.FromArgb(180, 95, 6);
                break;
            case GuardState.WaitingBootCompleted:
                _pnlStatusBar.BackColor = Color.FromArgb(227, 242, 253);
                _lblStatusText.ForeColor = Color.FromArgb(21, 101, 192);
                break;
            case GuardState.Running:
                _pnlStatusBar.BackColor = Color.FromArgb(232, 245, 233);
                _lblStatusText.ForeColor = Color.FromArgb(27, 94, 32);
                break;
        }
    }

    private void AppendLog(string line)
    {
        if (_txtLog.TextLength > 100_000)
        {
            _txtLog.Text = _txtLog.Text[^40_000..];
        }
        _txtLog.AppendText(line + Environment.NewLine);
    }

    private static Label MakeLabel(string text) => new()
    {
        Text = text,
        AutoSize = true,
        Anchor = AnchorStyles.Left,
        Padding = new Padding(0, 4, 4, 0)
    };

    private static Label MakeHintLabel(string text) => new()
    {
        Text = text,
        AutoSize = true,
        Anchor = AnchorStyles.Left,
        ForeColor = Color.Gray,
        Padding = new Padding(4, 4, 0, 0)
    };

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _uiTimer.Dispose();
            _service.Dispose();
        }
        base.Dispose(disposing);
    }
}
