using System;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace LeiGodAutoPause
{
    /// <summary>托盘主程序：定时检查、判断、暂停，处理关机 / 睡眠。</summary>
    public class TrayApp : ApplicationContext
    {
        private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunKeyName = "LeiGodAutoPause";

        public AppConfig Config;
        public bool Paused;
        public bool NeedLogin;
        public bool Monitoring = true;
        public long RemainingSeconds = -1;
        public string LastError = "";
        public string LastReason = "";
        public DateTime LastCheck = DateTime.MinValue;
        public DateTime LastPause = DateTime.MinValue;
        public bool LastLeigodRunning;
        public int LastIdleSeconds = -1;

        public event EventHandler StateChanged;

        private NotifyIcon _tray;
        private readonly System.Windows.Forms.Timer _timer;
        private readonly Form _hidden;
        private SettingsForm _form;
        private ToolStripMenuItem _monitorItem;
        private ToolStripMenuItem _autoStartItem;
        private Icon _iconRunning;
        private Icon _iconPaused;
        private Icon _iconAlert;
        private bool _busy;
        private bool _lastInUse;
        private bool _firstReported;
        private bool _trayHintShown;
        private DateTime _lastHeartbeat = DateTime.MinValue;
        private EventWaitHandle _showEvent;
        private volatile bool _exiting;

        public TrayApp()
        {
            Config = ConfigStore.Load();
            LeigodApi.BaseUrl = Config.ApiBase;

            _hidden = new Form();
            _hidden.ShowInTaskbar = false;
            _hidden.FormBorderStyle = FormBorderStyle.None;
            _hidden.Opacity = 0;
            _hidden.Width = 1;
            _hidden.Height = 1;
            _hidden.StartPosition = FormStartPosition.Manual;
            _hidden.Location = new Point(-2000, -2000);
            IntPtr unused = _hidden.Handle; // 强制创建句柄，后面 BeginInvoke 要用

            _iconRunning = IconFactory.Create(Color.FromArgb(37, 99, 235), "pause");
            _iconPaused = IconFactory.Create(Color.FromArgb(5, 150, 105), "pause");
            _iconAlert = IconFactory.Create(Color.FromArgb(220, 38, 38), "alert");

            BuildTray();
            UpdateTrayVisual();

            _timer = new System.Windows.Forms.Timer();
            _timer.Interval = 10000;
            _timer.Tick += OnTimerTick;
            _timer.Start();

            try
            {
                _showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "LeiGodAutoPause_Show");
                Thread watcher = new Thread(delegate()
                {
                    while (!_exiting)
                    {
                        if (_showEvent.WaitOne(1000))
                        {
                            if (!_exiting)
                            {
                                ShowSettings();
                            }
                        }
                    }
                });
                watcher.IsBackground = true;
                watcher.Start();
            }
            catch
            {
            }

            SystemEvents.SessionEnding += OnSessionEnding;
            SystemEvents.PowerModeChanged += OnPowerModeChanged;

            if (string.IsNullOrEmpty(Config.LoginMethod) && !string.IsNullOrEmpty(Config.Token))
            {
                Config.LoginMethod = string.IsNullOrEmpty(Config.Password) ? "token" : "password";
                ConfigStore.Save(Config);
            }

            Log.Write("程序启动");
            ApplyAutoStart(Config.AutoStart);

            if (string.IsNullOrEmpty(Config.Token))
            {
                NeedLogin = true;
                ShowSettings();
            }
            else
            {
                CheckAsync();
            }
        }

        public string StatusLine
        {
            get
            {
                if (NeedLogin)
                {
                    return "需要登录雷神账号";
                }
                if (!Monitoring)
                {
                    return "监控已暂停";
                }
                if (Paused)
                {
                    return "已暂停，计时已停止";
                }
                if (LastCheck == DateTime.MinValue)
                {
                    return "等待首次检查";
                }
                return "计时中";
            }
        }

        public string RemainingText
        {
            get
            {
                if (RemainingSeconds <= 0)
                {
                    return "—";
                }
                long hours = RemainingSeconds / 3600;
                long minutes = (RemainingSeconds % 3600) / 60;
                if (hours > 0)
                {
                    return hours + " 小时 " + minutes + " 分钟";
                }
                return minutes + " 分钟";
            }
        }

        private void BuildTray()
        {
            ContextMenuStrip menu = new ContextMenuStrip();

            ToolStripMenuItem settings = new ToolStripMenuItem("打开设置");
            settings.Font = new Font(settings.Font, FontStyle.Bold);
            settings.Click += delegate { ShowSettings(); };
            menu.Items.Add(settings);

            menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem check = new ToolStripMenuItem("立即检查");
            check.Click += delegate { CheckAsync(); };
            menu.Items.Add(check);

            ToolStripMenuItem pause = new ToolStripMenuItem("立即暂停");
            pause.Click += delegate { ManualPauseFromTray(); };
            menu.Items.Add(pause);

            _monitorItem = new ToolStripMenuItem("启用自动暂停");
            _monitorItem.Checked = Monitoring;
            _monitorItem.CheckOnClick = true;
            _monitorItem.CheckedChanged += delegate
            {
                Monitoring = _monitorItem.Checked;
                Log.Write(Monitoring ? "已启用自动暂停" : "已暂停自动暂停");
                RaiseState();
            };
            menu.Items.Add(_monitorItem);

            menu.Items.Add(new ToolStripSeparator());

            _autoStartItem = new ToolStripMenuItem("开机自动启动");
            _autoStartItem.Checked = Config.AutoStart;
            _autoStartItem.CheckOnClick = true;
            _autoStartItem.CheckedChanged += delegate
            {
                Config.AutoStart = _autoStartItem.Checked;
                ApplyAutoStart(Config.AutoStart);
                ConfigStore.Save(Config);
            };
            menu.Items.Add(_autoStartItem);

            ToolStripMenuItem openLog = new ToolStripMenuItem("查看日志");
            openLog.Click += delegate
            {
                try
                {
                    System.Diagnostics.Process.Start("notepad.exe", ConfigStore.LogPath);
                }
                catch (Exception ex)
                {
                    ShowBalloon("打不开日志", ex.Message);
                }
            };
            menu.Items.Add(openLog);

            menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem exit = new ToolStripMenuItem("退出");
            exit.Click += delegate { ExitApplication(); };
            menu.Items.Add(exit);

            _tray = new NotifyIcon();
            _tray.Icon = _iconRunning;
            _tray.Text = "雷神自动暂停";
            _tray.Visible = true;
            _tray.ContextMenuStrip = menu;
            _tray.DoubleClick += delegate { ShowSettings(); };
        }

        private void ExitApplication()
        {
            _exiting = true;
            if (_showEvent != null)
            {
                try
                {
                    _showEvent.Set();
                }
                catch
                {
                }
            }
            _tray.Visible = false;
            _timer.Stop();
            ExitThread();
        }

        private void UpdateTrayVisual()
        {
            if (NeedLogin)
            {
                _tray.Icon = _iconAlert;
            }
            else if (Paused)
            {
                _tray.Icon = _iconPaused;
            }
            else
            {
                _tray.Icon = _iconRunning;
            }

            string text;
            if (NeedLogin)
            {
                text = "雷神自动暂停 · 需要登录";
            }
            else if (!Monitoring)
            {
                text = "雷神自动暂停 · 监控已暂停";
            }
            else if (Paused)
            {
                text = "雷神自动暂停 · 已暂停 剩余 " + RemainingText;
            }
            else
            {
                text = "雷神自动暂停 · 计时中 剩余 " + RemainingText;
            }
            if (text.Length > 63)
            {
                text = text.Substring(0, 63);
            }
            try
            {
                _tray.Text = text;
            }
            catch
            {
            }
        }

        private void OnTimerTick(object sender, EventArgs e)
        {
            if (!Monitoring)
            {
                return;
            }
            double elapsed = (DateTime.Now - LastCheck).TotalSeconds;
            if (elapsed >= Config.CheckIntervalSeconds)
            {
                CheckAsync();
            }
        }

        public void CheckAsync()
        {
            if (_busy)
            {
                return;
            }
            _busy = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    DoCheck();
                }
                catch (Exception ex)
                {
                    LastError = ex.Message;
                    Log.Write("检查异常：" + ex.Message);
                }
                finally
                {
                    _busy = false;
                    RaiseState();
                }
            });
        }

        /// <summary>给界面上的“立即检查”用：同步执行并返回结果</summary>
        public void CheckNowSync()
        {
            DoCheck();
            RaiseState();
        }

        private void DoCheck()
        {
            AppConfig cfg = Config;
            if (string.IsNullOrEmpty(cfg.Token))
            {
                NeedLogin = true;
                return;
            }

            ApiResult info = LeigodApi.GetUserInfo(cfg.Token);

            if (info.TokenExpired && TryAutoRelogin())
            {
                info = LeigodApi.GetUserInfo(Config.Token);
            }

            if (info.TokenExpired)
            {
                if (!NeedLogin)
                {
                    Log.Write("登录已失效，需要重新登录");
                }
                NeedLogin = true;
                LastError = "登录已失效，请重新登录";
                return;
            }

            if (!info.Ok)
            {
                LastError = info.Msg;
                Log.Write("查询失败：" + info.Msg);
                return;
            }

            NeedLogin = false;
            LastError = "";
            LastCheck = DateTime.Now;
            ApplyInfo(info.Data);

            if (Paused)
            {
                _lastInUse = false;
                return;
            }
            if (!Monitoring)
            {
                return;
            }

            int idleSeconds = cfg.DebugIdleSeconds > 0 ? cfg.DebugIdleSeconds : Activity.IdleSeconds();
            bool fullscreen = cfg.SkipWhenFullscreen && Activity.IsForegroundFullscreen();
            bool leigodRunning = Activity.IsLeigodRunning();
            bool gameRunning = !string.IsNullOrEmpty(cfg.GameRegex) && Activity.AnyProcessMatching(cfg.GameRegex);
            LastIdleSeconds = idleSeconds;
            LastLeigodRunning = leigodRunning;

            bool inUse;
            string reason;
            if (fullscreen)
            {
                inUse = true;
                reason = "前台是全屏程序";
            }
            else if (!leigodRunning && cfg.RequireLeigodClient)
            {
                inUse = false;
                reason = "雷神客户端没在运行";
            }
            else if (idleSeconds < cfg.IdleMinutes * 60)
            {
                inUse = true;
                reason = "键鼠在使用";
            }
            else if (gameRunning)
            {
                inUse = true;
                reason = "检测到游戏进程";
            }
            else
            {
                inUse = false;
                reason = "键鼠已空闲 " + Math.Max(1, idleSeconds / 60) + " 分钟";
            }

            LastReason = reason;

            if (inUse)
            {
                if (!_lastInUse || !_firstReported)
                {
                    Log.Write("在使用中（" + reason + "），保持加速");
                    _firstReported = true;
                    _lastHeartbeat = DateTime.Now;
                }
                else if ((DateTime.Now - _lastHeartbeat).TotalMinutes >= 10)
                {
                    _lastHeartbeat = DateTime.Now;
                    Log.Write("检查：计时中，剩余 " + RemainingText + "，键鼠空闲 " + (idleSeconds / 60)
                        + " 分钟，雷神客户端" + (leigodRunning ? "在运行" : "未运行"));
                }
                _lastInUse = true;
                return;
            }

            _lastInUse = false;
            _firstReported = true;
            Log.Write("没在使用（" + reason + "），调用暂停接口");
            PauseCore(reason, true);
        }

        /// <summary>登录成功后立刻查一次，避免界面停在“等待首次检查”</summary>
        private void AfterLoginCheck()
        {
            try
            {
                DoCheck();
            }
            catch (Exception ex)
            {
                Log.Write("登录后检查失败：" + ex.Message);
            }
            RaiseState();
        }

        private void ApplyInfo(System.Collections.Generic.Dictionary<string, object> data)
        {
            Paused = LeigodApi.GetInt(data, "pause_status_id") == 1;
            long seconds = LeigodApi.GetLong(data, "expiry_time_samp");
            if (seconds > 0)
            {
                RemainingSeconds = seconds;
            }
        }

        private bool TryAutoRelogin()
        {
            if (!Config.AutoRelogin || string.IsNullOrEmpty(Config.Phone) || string.IsNullOrEmpty(Config.Password))
            {
                return false;
            }
            Log.Write("令牌过期，尝试用保存的手机号密码重新登录");
            ApiResult result = LeigodApi.LoginWithPassword(Config.Phone, Config.Password, Config.Lang);
            if (!result.Ok || result.Data == null)
            {
                Log.Write("自动重新登录失败：" + result.Msg);
                return false;
            }
            string token = LeigodApi.GetString(result.Data, "account_token");
            if (string.IsNullOrEmpty(token))
            {
                return false;
            }
            Config.Token = token;
            Config.LoginMethod = "password";
            ConfigStore.Save(Config);
            Log.Write("自动重新登录成功");
            return true;
        }

        /// <summary>真正的暂停动作，返回是否成功</summary>
        private bool PauseCore(string reason, bool notify)
        {
            try
            {
                ApiResult result = LeigodApi.Pause(Config.Token, Config.Lang);
                if (result.Ok || result.AlreadyPaused)
                {
                    bool already = result.AlreadyPaused;
                    Paused = true;
                    LastPause = DateTime.Now;
                    LastReason = reason;
                    Log.Write(already ? "雷神本来就已暂停（400803）" : "已自动暂停：" + reason);
                    if (notify)
                    {
                        ShowBalloon(already ? "雷神本来就已经暂停" : "已帮你暂停雷神计时", reason);
                    }
                    return true;
                }

                if (result.TokenExpired)
                {
                    NeedLogin = true;
                    LastError = "登录已失效，请重新登录";
                    Log.Write("暂停失败：登录已失效");
                    return false;
                }

                LastError = result.Msg;
                Log.Write("暂停失败：" + result.Msg);
                if (notify)
                {
                    ShowBalloon("暂停失败", result.Msg);
                }
                return false;
            }
            catch (Exception ex)
            {
                LastError = ex.Message;
                Log.Write("暂停异常：" + ex.Message);
                return false;
            }
        }

        public void ManualPauseFromTray()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    if (string.IsNullOrEmpty(Config.Token))
                    {
                        throw new InvalidOperationException("还没有登录雷神账号");
                    }
                    PauseCore("手动暂停", true);
                }
                catch (Exception ex)
                {
                    ShowBalloon("暂停失败", ex.Message);
                }
                RaiseState();
            });
        }

        /// <summary>界面上点“立即暂停”调用（后台线程）</summary>
        public void PauseNowFromSettings()
        {
            if (string.IsNullOrEmpty(Config.Token))
            {
                throw new InvalidOperationException("还没有登录雷神账号，请先在上面登录");
            }
            if (!PauseCore("手动暂停", true))
            {
                throw new InvalidOperationException(string.IsNullOrEmpty(LastError) ? "暂停失败" : LastError);
            }
        }

        public void LoginWithToken(string token)
        {
            ApiResult result = LeigodApi.GetUserInfo(token);
            if (result.TokenExpired)
            {
                Log.Write("令牌登录失败：token 已失效（" + result.Code + " " + result.Msg + "）");
                throw new InvalidOperationException("这个 token 已经失效了，请重新从浏览器里复制");
            }
            if (!result.Ok)
            {
                Log.Write("令牌登录失败：" + result.Code + " " + result.Msg);
                throw new InvalidOperationException(result.Msg);
            }
            Config.Token = token;
            Config.LoginMethod = "token";
            ConfigStore.Save(Config);
            NeedLogin = false;
            LastError = "";
            LastCheck = DateTime.Now;
            ApplyInfo(result.Data);
            Log.Write("使用 account_token 登录成功");
            AfterLoginCheck();
        }

        public void LoginWithPassword(string phone, string password)
        {
            ApiResult result = LeigodApi.LoginWithPassword(phone, password, Config.Lang);
            if (!result.Ok || result.Data == null)
            {
                Log.Write("手机号密码登录失败：" + result.Code + " " + result.Msg);
                throw new InvalidOperationException(DescribeLoginError(result));
            }
            string token = LeigodApi.GetString(result.Data, "account_token");
            if (string.IsNullOrEmpty(token))
            {
                throw new InvalidOperationException("登录成功但没有拿到 token");
            }
            Config.Token = token;
            Config.Phone = phone;
            Config.Password = password;
            Config.AutoRelogin = true;
            Config.LoginMethod = "password";
            ConfigStore.Save(Config);
            NeedLogin = false;
            LastError = "";
            LastCheck = DateTime.MinValue;
            Log.Write("手机号密码登录成功");
            AfterLoginCheck();
        }

        public string SendSmsCode(string phone)
        {
            ApiResult result = LeigodApi.SendSmsCode(phone);
            if (!result.Ok)
            {
                Log.Write("发送验证码失败：" + result.Code + " " + result.Msg);
                throw new InvalidOperationException(result.Msg);
            }
            string key = LeigodApi.GetString(result.Data, "smscode_key");
            if (string.IsNullOrEmpty(key))
            {
                throw new InvalidOperationException("短信接口没有返回 smscode_key");
            }
            Log.Write("已向 " + phone + " 发送验证码");
            return key;
        }

        public void LoginWithSms(string phone, string smsKey, string smsCode)
        {
            ApiResult result = LeigodApi.LoginWithSms(phone, smsKey, smsCode, Config.Lang);
            if (!result.Ok || result.Data == null)
            {
                Log.Write("短信登录失败：" + result.Code + " " + result.Msg);
                throw new InvalidOperationException(DescribeLoginError(result));
            }
            string token = LeigodApi.GetString(result.Data, "account_token");
            if (string.IsNullOrEmpty(token))
            {
                throw new InvalidOperationException("登录成功但没有拿到 token");
            }
            Config.Token = token;
            Config.Phone = phone;
            Config.LoginMethod = "sms";
            ConfigStore.Save(Config);
            NeedLogin = false;
            LastError = "";
            LastCheck = DateTime.MinValue;
            Log.Write("短信验证码登录成功");
            AfterLoginCheck();
        }

        private static string DescribeLoginError(ApiResult result)
        {
            if (result.TokenExpired)
            {
                return "登录态已失效，请重试";
            }
            if (result.Code == 418 || result.Msg.IndexOf("网页", StringComparison.Ordinal) >= 0)
            {
                return "被雷神风控拦了（返回的是网页），请改用令牌或短信登录";
            }
            return string.IsNullOrEmpty(result.Msg) ? "登录失败" : result.Msg;
        }

        public void ApplyRules(
            int idleMinutes,
            int intervalSeconds,
            bool requireLeigod,
            bool skipFullscreen,
            string gameRegex,
            bool autoStart,
            bool pauseOnShutdown,
            bool pauseOnSleep)
        {
            Config.IdleMinutes = Math.Max(1, Math.Min(120, idleMinutes));
            Config.CheckIntervalSeconds = Math.Max(15, Math.Min(3600, intervalSeconds));
            Config.RequireLeigodClient = requireLeigod;
            Config.SkipWhenFullscreen = skipFullscreen;
            Config.GameRegex = (gameRegex ?? "").Trim();
            Config.AutoStart = autoStart;
            Config.PauseOnShutdown = pauseOnShutdown;
            Config.PauseOnSleep = pauseOnSleep;
            ConfigStore.Save(Config);
            ApplyAutoStart(autoStart);
            Log.Write("规则已更新：空闲 " + Config.IdleMinutes + " 分钟，检查间隔 " + Config.CheckIntervalSeconds + " 秒");
            RaiseState();
        }

        public static void ApplyAutoStart(bool enabled)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKeyPath, true))
                {
                    if (key == null)
                    {
                        return;
                    }
                    if (enabled)
                    {
                        key.SetValue(RunKeyName, "\"" + StableExecutablePath() + "\"");
                    }
                    else
                    {
                        key.DeleteValue(RunKeyName, false);
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Write("设置开机自启失败：" + ex.Message);
            }
        }

        /// <summary>第一次把窗口收到托盘时提示一下，免得以为退出了</summary>
        public void ShowTrayHintOnce()
        {
            if (_trayHintShown)
            {
                return;
            }
            _trayHintShown = true;
            ShowBalloon("程序还在托盘里运行", "点关闭不会退出。双击右下角托盘图标可以再打开设置，右键可以退出。");
        }

        /// <summary>把程序复制到固定目录，避免开机自启指向“下载”文件夹后被清理掉</summary>
        private static string StableExecutablePath()
        {
            string current = Application.ExecutablePath;
            string target = Path.Combine(ConfigStore.Dir, "LeiGodAutoPause.exe");
            if (string.Equals(current, target, StringComparison.OrdinalIgnoreCase))
            {
                return current;
            }
            try
            {
                Directory.CreateDirectory(ConfigStore.Dir);
                if (!File.Exists(target) || File.GetLastWriteTimeUtc(current) > File.GetLastWriteTimeUtc(target))
                {
                    File.Copy(current, target, true);
                    Log.Write("已把程序复制到 " + target + "，开机自启使用这一份");
                }
                return target;
            }
            catch (Exception ex)
            {
                Log.Write("复制程序失败：" + ex.Message);
                return current;
            }
        }

        private void ShowBalloon(string title, string text)
        {
            UiPost(delegate
            {
                try
                {
                    _tray.ShowBalloonTip(5000, title, text, ToolTipIcon.Info);
                }
                catch
                {
                }
            });
        }

        private void OnSessionEnding(object sender, SessionEndingEventArgs e)
        {
            if (!Config.PauseOnShutdown || Paused || string.IsNullOrEmpty(Config.Token))
            {
                return;
            }
            Log.Write("系统即将关机 / 注销，尝试暂停");
            try
            {
                ApiResult result = LeigodApi.Pause(Config.Token, Config.Lang, 3000);
                Log.Write("关机前暂停结果：" + result.Code + " " + result.Msg);
            }
            catch (Exception ex)
            {
                Log.Write("关机前暂停失败：" + ex.Message);
            }
        }

        private void OnPowerModeChanged(object sender, PowerModeChangedEventArgs e)
        {
            if (e.Mode != PowerModes.Suspend || !Config.PauseOnSleep || Paused || string.IsNullOrEmpty(Config.Token))
            {
                return;
            }
            Log.Write("系统即将睡眠，尝试暂停");
            try
            {
                ApiResult result = LeigodApi.Pause(Config.Token, Config.Lang, 3000);
                Log.Write("睡眠前暂停结果：" + result.Code + " " + result.Msg);
            }
            catch (Exception ex)
            {
                Log.Write("睡眠前暂停失败：" + ex.Message);
            }
        }

        public void ShowSettings()
        {
            UiPost(delegate
            {
                if (_form == null || _form.IsDisposed)
                {
                    _form = new SettingsForm(this);
                }
                _form.Show();
                if (_form.WindowState == FormWindowState.Minimized)
                {
                    _form.WindowState = FormWindowState.Normal;
                }
                _form.Activate();
                _form.BringToFront();
            });
        }

        private void UiPost(Action action)
        {
            try
            {
                if (_hidden != null && _hidden.IsHandleCreated)
                {
                    _hidden.BeginInvoke(action);
                }
            }
            catch
            {
            }
        }

        private void RaiseState()
        {
            UiPost(delegate
            {
                UpdateTrayVisual();
                if (_monitorItem != null)
                {
                    _monitorItem.Checked = Monitoring;
                }
                if (_autoStartItem != null)
                {
                    _autoStartItem.Checked = Config.AutoStart;
                }
                EventHandler handler = StateChanged;
                if (handler != null)
                {
                    handler(this, EventArgs.Empty);
                }
            });
        }

        protected override void ExitThreadCore()
        {
            SystemEvents.SessionEnding -= OnSessionEnding;
            SystemEvents.PowerModeChanged -= OnPowerModeChanged;
            if (_timer != null)
            {
                _timer.Stop();
                _timer.Dispose();
            }
            if (_form != null)
            {
                _form.Dispose();
            }
            if (_tray != null)
            {
                _tray.Visible = false;
                _tray.Dispose();
            }
            if (_hidden != null)
            {
                _hidden.Dispose();
            }
            base.ExitThreadCore();
        }
    }
}
