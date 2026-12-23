using System;
using System.Diagnostics;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

namespace LeiGodAutoPause
{
    public class SettingsForm : Form
    {
        private readonly TrayApp _app;

        private Label _statusLabel;
        private Label _remainingLabel;
        private Label _accountLabel;
        private TextBox _tokenBox;
        private TextBox _phoneBox;
        private TextBox _passwordBox;
        private TextBox _gameRegexBox;
        private NumericUpDown _idleInput;
        private NumericUpDown _intervalInput;
        private CheckBox _requireLeigod;
        private CheckBox _skipFullscreen;
        private CheckBox _autoStart;
        private CheckBox _shutdownPause;
        private CheckBox _sleepPause;
        private CheckBox _monitoring;
        private CheckBox _showPassword;
        private Button _btnToken;
        private Button _btnPassword;
        private Button _btnSave;
        private Button _btnPause;
        private Button _btnCheck;
        private bool _forceClose;

        public SettingsForm(TrayApp app)
        {
            _app = app;
            BuildUi();
            FillFromConfig();
            RefreshStatus();
            _app.StateChanged += OnAppStateChanged;
        }

        private void BuildUi()
        {
            Text = "雷神自动暂停";
            ClientSize = new Size(584, 672);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            Icon = IconFactory.Create(Color.FromArgb(37, 99, 235), "pause");
            Font = new Font("Microsoft YaHei UI", 9F);
            BackColor = Color.FromArgb(246, 248, 252);

            Label title = new Label();
            title.Text = "雷神自动暂停";
            title.Font = new Font(Font.FontFamily, 16F, FontStyle.Bold);
            title.AutoSize = true;
            title.Location = new Point(16, 12);
            Controls.Add(title);

            Label subtitle = new Label();
            subtitle.Text = "5 分钟没碰键鼠就帮你停计时，关机 / 睡眠前也会暂停";
            subtitle.ForeColor = Color.FromArgb(107, 114, 128);
            subtitle.AutoSize = true;
            subtitle.Location = new Point(18, 46);
            Controls.Add(subtitle);

            _statusLabel = new Label();
            _statusLabel.Text = "加载中…";
            _statusLabel.Font = new Font(Font.FontFamily, 11F, FontStyle.Bold);
            _statusLabel.AutoSize = true;
            _statusLabel.Location = new Point(18, 72);
            Controls.Add(_statusLabel);

            _remainingLabel = new Label();
            _remainingLabel.Text = "剩余时长：—";
            _remainingLabel.AutoSize = true;
            _remainingLabel.Location = new Point(18, 100);
            _remainingLabel.ForeColor = Color.FromArgb(75, 85, 99);
            Controls.Add(_remainingLabel);

            _accountLabel = new Label();
            _accountLabel.Text = "未登录";
            _accountLabel.AutoSize = true;
            _accountLabel.Location = new Point(18, 122);
            _accountLabel.ForeColor = Color.FromArgb(75, 85, 99);
            Controls.Add(_accountLabel);

            // ---------------- 账号 ----------------
            GroupBox accountGroup = new GroupBox();
            accountGroup.Text = " 雷神账号 ";
            accountGroup.Location = new Point(14, 146);
            accountGroup.Size = new Size(556, 190);
            accountGroup.BackColor = Color.White;
            Controls.Add(accountGroup);

            accountGroup.Controls.Add(MakeLabel("① 令牌登录（推荐，最稳）", 14, 24, 220, 20, true));

            LinkLabel tokenHelp = new LinkLabel();
            tokenHelp.Text = "怎么获取令牌？";
            tokenHelp.Location = new Point(236, 24);
            tokenHelp.AutoSize = true;
            tokenHelp.LinkClicked += delegate { ShowTokenHelp(); };
            accountGroup.Controls.Add(tokenHelp);
            _tokenBox = new TextBox();
            _tokenBox.Location = new Point(14, 46);
            _tokenBox.Size = new Size(400, 25);
            _tokenBox.PlaceholderTextFallback("F12 → Network 里的 account_token");
            accountGroup.Controls.Add(_tokenBox);

            _btnToken = new Button();
            _btnToken.Text = "登录";
            _btnToken.Location = new Point(424, 44);
            _btnToken.Size = new Size(116, 28);
            _btnToken.Click += delegate { LoginToken(); };
            accountGroup.Controls.Add(_btnToken);

            accountGroup.Controls.Add(MakeLabel("② 手机号 + 密码（勾选后会自动重新登录）", 14, 86, 400, 20, true));
            _phoneBox = new TextBox();
            _phoneBox.Location = new Point(14, 108);
            _phoneBox.Size = new Size(170, 25);
            _phoneBox.PlaceholderTextFallback("手机号");
            accountGroup.Controls.Add(_phoneBox);

            _passwordBox = new TextBox();
            _passwordBox.Location = new Point(192, 108);
            _passwordBox.Size = new Size(150, 25);
            _passwordBox.UseSystemPasswordChar = true;
            _passwordBox.PlaceholderTextFallback("密码");
            accountGroup.Controls.Add(_passwordBox);

            _showPassword = new CheckBox();
            _showPassword.Text = "显示";
            _showPassword.Location = new Point(348, 112);
            _showPassword.AutoSize = true;
            _showPassword.CheckedChanged += delegate
            {
                _passwordBox.UseSystemPasswordChar = !_showPassword.Checked;
            };
            accountGroup.Controls.Add(_showPassword);

            _btnPassword = new Button();
            _btnPassword.Text = "登录";
            _btnPassword.Location = new Point(402, 106);
            _btnPassword.Size = new Size(80, 28);
            _btnPassword.Click += delegate { LoginPassword(); };
            accountGroup.Controls.Add(_btnPassword);

            Label accountHint = MakeLabel(
                "令牌失效时程序会提示；用手机号密码登录可以把密码存在本机，自动续期。",
                14,
                150,
                520,
                34,
                false);
            accountHint.ForeColor = Color.FromArgb(107, 114, 128);
            accountGroup.Controls.Add(accountHint);

            // ---------------- 规则 ----------------
            GroupBox ruleGroup = new GroupBox();
            ruleGroup.Text = " 判断规则 ";
            ruleGroup.Location = new Point(14, 346);
            ruleGroup.Size = new Size(556, 200);
            ruleGroup.BackColor = Color.White;
            Controls.Add(ruleGroup);

            _idleInput = new NumericUpDown();
            _idleInput.Minimum = 1;
            _idleInput.Maximum = 120;
            _idleInput.Location = new Point(14, 28);
            _idleInput.Size = new Size(64, 25);
            ruleGroup.Controls.Add(_idleInput);
            ruleGroup.Controls.Add(MakeLabel("分钟没碰键鼠就暂停", 84, 32, 190, 20, false));

            _intervalInput = new NumericUpDown();
            _intervalInput.Minimum = 15;
            _intervalInput.Maximum = 3600;
            _intervalInput.Location = new Point(286, 28);
            _intervalInput.Size = new Size(72, 25);
            ruleGroup.Controls.Add(_intervalInput);
            ruleGroup.Controls.Add(MakeLabel("秒检查一次", 364, 32, 120, 20, false));

            _requireLeigod = new CheckBox();
            _requireLeigod.Text = "雷神客户端没在运行也算没在用";
            _requireLeigod.Location = new Point(14, 62);
            _requireLeigod.AutoSize = true;
            ruleGroup.Controls.Add(_requireLeigod);

            _skipFullscreen = new CheckBox();
            _skipFullscreen.Text = "前台是全屏程序时不暂停（防手柄玩游戏被误判）";
            _skipFullscreen.Location = new Point(14, 88);
            _skipFullscreen.AutoSize = true;
            ruleGroup.Controls.Add(_skipFullscreen);

            _autoStart = new CheckBox();
            _autoStart.Text = "开机自动启动";
            _autoStart.Location = new Point(14, 114);
            _autoStart.AutoSize = true;
            ruleGroup.Controls.Add(_autoStart);

            _shutdownPause = new CheckBox();
            _shutdownPause.Text = "关机前暂停";
            _shutdownPause.Location = new Point(14, 140);
            _shutdownPause.AutoSize = true;
            ruleGroup.Controls.Add(_shutdownPause);

            _sleepPause = new CheckBox();
            _sleepPause.Text = "睡眠前暂停";
            _sleepPause.Location = new Point(250, 140);
            _sleepPause.AutoSize = true;
            ruleGroup.Controls.Add(_sleepPause);

            ruleGroup.Controls.Add(MakeLabel("游戏进程正则（可留空）", 14, 168, 170, 20, false));
            _gameRegexBox = new TextBox();
            _gameRegexBox.Location = new Point(180, 164);
            _gameRegexBox.Size = new Size(244, 25);
            _gameRegexBox.PlaceholderTextFallback("例如 dota2|cs2|eldenring");
            ruleGroup.Controls.Add(_gameRegexBox);

            _btnSave = new Button();
            _btnSave.Text = "保存规则";
            _btnSave.Location = new Point(436, 162);
            _btnSave.Size = new Size(104, 28);
            _btnSave.Click += delegate { SaveRules(); };
            ruleGroup.Controls.Add(_btnSave);

            // ---------------- 操作 ----------------
            GroupBox actionGroup = new GroupBox();
            actionGroup.Text = " 手动操作 ";
            actionGroup.Location = new Point(14, 556);
            actionGroup.Size = new Size(556, 58);
            actionGroup.BackColor = Color.White;
            Controls.Add(actionGroup);

            _btnCheck = new Button();
            _btnCheck.Text = "立即检查";
            _btnCheck.Location = new Point(14, 20);
            _btnCheck.Size = new Size(100, 28);
            _btnCheck.Click += delegate { CheckNow(); };
            actionGroup.Controls.Add(_btnCheck);

            _btnPause = new Button();
            _btnPause.Text = "立即暂停";
            _btnPause.Location = new Point(124, 20);
            _btnPause.Size = new Size(100, 28);
            _btnPause.Click += delegate { PauseNow(); };
            actionGroup.Controls.Add(_btnPause);

            Button openFolder = new Button();
            openFolder.Text = "打开数据目录";
            openFolder.Location = new Point(234, 20);
            openFolder.Size = new Size(112, 28);
            openFolder.Click += delegate
            {
                try
                {
                    Process.Start("explorer.exe", ConfigStore.Dir);
                }
                catch (Exception ex)
                {
                    MessageBox.Show(this, ex.Message, "打不开", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            };
            actionGroup.Controls.Add(openFolder);

            _monitoring = new CheckBox();
            _monitoring.Text = "启用自动暂停";
            _monitoring.Location = new Point(380, 24);
            _monitoring.AutoSize = true;
            _monitoring.CheckedChanged += delegate { _app.Monitoring = _monitoring.Checked; };
            actionGroup.Controls.Add(_monitoring);

            // ---------------- 日志 ----------------
            Label logLabel = MakeLabel("日志保存在数据目录，出问题可以点右边查看。", 14, 624, 440, 20, false);
            logLabel.ForeColor = Color.FromArgb(107, 114, 128);
            Controls.Add(logLabel);
            Button viewLog = new Button();
            viewLog.Text = "查看日志";
            viewLog.Location = new Point(470, 620);
            viewLog.Size = new Size(100, 26);
            viewLog.Click += delegate
            {
                try
                {
                    Process.Start("notepad.exe", ConfigStore.LogPath);
                }
                catch (Exception ex)
                {
                    MessageBox.Show(this, ex.Message, "打不开", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            };
            Controls.Add(viewLog);
        }

        private void ShowTokenHelp()
        {
            string text =
                "1. 用浏览器打开 https://www.leigod.com 并登录（QQ / 微信 / 手机号都行）" + "\r\n" +
                "2. 按 F12 打开开发者工具，切到 Network（网络）" + "\r\n" +
                "3. 在页面上点一下「暂停」或「开始加速」，让页面发请求" + "\r\n" +
                "4. 在请求列表里点任意一个 webapi.leigod.com 的请求" + "\r\n" +
                "5. 在 Payload / 请求负载 里找到 account_token，复制整段" + "\r\n" +
                "6. 粘到程序第一个输入框，点「登录」" + "\r\n\r\n" +
                "如果账号是用 QQ / 微信登录的，本身没有密码，只能用令牌。点“确定”后用浏览器打开官网。";
            MessageBox.Show(this, text, "怎么获取 account_token", MessageBoxButtons.OK, MessageBoxIcon.Information);
            try
            {
                Process.Start("https://www.leigod.com");
            }
            catch
            {
            }
        }

        private void FillFromConfig()
        {
            AppConfig cfg = _app.Config;
            _phoneBox.Text = cfg.Phone;
            _passwordBox.Text = cfg.Password;
            _idleInput.Value = Math.Max(_idleInput.Minimum, Math.Min(_idleInput.Maximum, cfg.IdleMinutes));
            _intervalInput.Value = Math.Max(_intervalInput.Minimum, Math.Min(_intervalInput.Maximum, cfg.CheckIntervalSeconds));
            _requireLeigod.Checked = cfg.RequireLeigodClient;
            _skipFullscreen.Checked = cfg.SkipWhenFullscreen;
            _autoStart.Checked = cfg.AutoStart;
            _shutdownPause.Checked = cfg.PauseOnShutdown;
            _sleepPause.Checked = cfg.PauseOnSleep;
            _gameRegexBox.Text = cfg.GameRegex;
            _monitoring.Checked = _app.Monitoring;

        }

        private void OnAppStateChanged(object sender, EventArgs e)
        {
            if (IsDisposed)
            {
                return;
            }
            RefreshStatus();
        }

        private void RefreshStatus()
        {
            string status = _app.StatusLine;
            if (!string.IsNullOrEmpty(_app.LastError))
            {
                status += "（" + _app.LastError + "）";
            }
            if (!_app.NeedLogin && _app.LastIdleSeconds >= 0)
            {
                status += " · 键鼠空闲 " + (_app.LastIdleSeconds / 60) + " 分钟 · 客户端"
                    + (_app.LastLeigodRunning ? "运行中" : "未运行");
            }
            _statusLabel.Text = status;
            _statusLabel.ForeColor = _app.NeedLogin
                ? Color.FromArgb(220, 38, 38)
                : _app.Paused
                    ? Color.FromArgb(5, 150, 105)
                    : Color.FromArgb(37, 99, 235);

            string lastText = _app.LastCheck == DateTime.MinValue ? "—" : _app.LastCheck.ToString("HH:mm:ss");
            string nextText = _app.LastCheck == DateTime.MinValue
                ? "—"
                : _app.LastCheck.AddSeconds(_app.Config.CheckIntervalSeconds).ToString("HH:mm:ss");
            _remainingLabel.Text = "剩余时长：" + _app.RemainingText
                + "　上次：" + lastText + "　下次：" + nextText;

            if (string.IsNullOrEmpty(_app.Config.Token))
            {
                _accountLabel.Text = "未登录";
            }
            else
            {
                string method;
                switch (_app.Config.LoginMethod)
                {
                    case "token":
                        method = "令牌登录";
                        break;
                    case "password":
                        method = "手机号密码";
                        break;
                    case "sms":
                        method = "短信验证码";
                        break;
                    default:
                        method = "登录方式未知";
                        break;
                }
                string identity;
                if (!string.IsNullOrEmpty(_app.Config.Phone))
                {
                    identity = "（" + _app.Config.Phone + "）";
                }
                else if (_app.Config.Token.Length > 6)
                {
                    identity = "（…" + _app.Config.Token.Substring(_app.Config.Token.Length - 6) + "）";
                }
                else
                {
                    identity = "";
                }
                _accountLabel.Text = "已登录 · " + method + identity;
            }


            if (_monitoring.Checked != _app.Monitoring)
            {
                _monitoring.Checked = _app.Monitoring;
            }
            if (_autoStart.Checked != _app.Config.AutoStart)
            {
                _autoStart.Checked = _app.Config.AutoStart;
            }
        }

        private void LoginToken()
        {
            string token = _tokenBox.Text.Trim();
            if (token.Length == 0)
            {
                MessageBox.Show(this, "请先粘贴 account_token", "提示", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            RunAsync(_btnToken, delegate { _app.LoginWithToken(token); }, "登录成功");
        }

        private void LoginPassword()
        {
            string phone = _phoneBox.Text.Trim();
            string password = _passwordBox.Text;
            if (phone.Length == 0 || password.Length == 0)
            {
                MessageBox.Show(this, "请填写手机号和密码", "提示", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            RunAsync(_btnPassword, delegate { _app.LoginWithPassword(phone, password); }, "登录成功，已保存密码用于自动续期");
        }


        private void SaveRules()
        {
            _app.ApplyRules(
                (int)_idleInput.Value,
                (int)_intervalInput.Value,
                _requireLeigod.Checked,
                _skipFullscreen.Checked,
                _gameRegexBox.Text,
                _autoStart.Checked,
                _shutdownPause.Checked,
                _sleepPause.Checked);
            RefreshStatus();
            MessageBox.Show(this, "规则已保存", "提示", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        private void CheckNow()
        {
            RunAsync(_btnCheck, delegate { _app.CheckNowSync(); }, null);
        }

        private void PauseNow()
        {
            RunAsync(_btnPause, delegate { _app.PauseNowFromSettings(); }, "已暂停");
        }

        private void RunAsync(Button button, Action work, string successMessage)
        {
            if (button.Tag != null)
            {
                return;
            }
            button.Tag = "busy";
            string original = button.Text;
            button.Enabled = false;
            button.Text = "处理中…";

            ThreadPool.QueueUserWorkItem(delegate
            {
                string error = null;
                try
                {
                    work();
                }
                catch (Exception ex)
                {
                    error = ex.Message;
                }

                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        button.Tag = null;
                        button.Enabled = true;
                        button.Text = original;
                        RefreshStatus();
                        if (error != null)
                        {
                            MessageBox.Show(this, error, "操作失败", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        }
                        else if (!string.IsNullOrEmpty(successMessage))
                        {
                            MessageBox.Show(this, successMessage, "成功", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        }
                    }));
                }
                catch
                {
                }
            });
        }

        private Label MakeLabel(string text, int x, int y, int width, int height, bool bold)
        {
            Label label = new Label();
            label.Text = text;
            label.Location = new Point(x, y);
            label.Size = new Size(width, height);
            if (bold)
            {
                label.Font = new Font(Font, FontStyle.Bold);
            }
            return label;
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!_forceClose && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                _app.ShowTrayHintOnce();
                return;
            }
            base.OnFormClosing(e);
        }

        public void ForceClose()
        {
            _forceClose = true;
            Close();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _app.StateChanged -= OnAppStateChanged;
            }
            base.Dispose(disposing);
        }
    }

    internal static class TextBoxExtensions
    {
        /// <summary>.NET Framework 的 TextBox 没有 PlaceholderText，用系统提示条代替。</summary>
        public static void PlaceholderTextFallback(this TextBox box, string text)
        {
            try
            {
                SendMessage(box.Handle, 0x1501, (IntPtr)1, text);
            }
            catch
            {
            }
        }

        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, string lParam);
    }
}
