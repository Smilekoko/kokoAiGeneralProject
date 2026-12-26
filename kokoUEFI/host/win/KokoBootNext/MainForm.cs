using System.Diagnostics;
using Microsoft.Win32;

namespace KokoBootNext;

public sealed class MainForm : Form
{
    private readonly ListView _list = new();
    private readonly TextBox _log = new();
    private readonly Label _status = new();
    private readonly Label _hint = new();

    private static readonly Color Accent = Color.FromArgb(37, 99, 235);
    private static readonly Color Ubuntu = Color.FromArgb(0, 122, 66);
    private static readonly Color Muted = Color.FromArgb(100, 100, 100);

    public MainForm()
    {
        Text = "koko 启动切换器";
        ClientSize = new Size(800, 620);
        MinimumSize = new Size(720, 560);
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Microsoft YaHei UI", 9.5f);
        BackColor = Color.FromArgb(248, 249, 251);

        var title = new Label
        {
            Text = "koko 启动切换器",
            Font = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold),
            ForeColor = Color.FromArgb(20, 20, 24),
            AutoSize = true,
            Location = new Point(18, 14),
        };

        var subtitle = new Label
        {
            Text = "在 Windows 里预约「下一次重启」进入 Ubuntu —— 只生效一次，之后自动回到默认。",
            ForeColor = Muted,
            AutoSize = true,
            Location = new Point(20, 50),
        };

        var group = new GroupBox
        {
            Text = "  固件启动项  ",
            Location = new Point(18, 80),
            Size = new Size(764, 260),
            Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right,
            ForeColor = Color.FromArgb(60, 60, 70),
        };

        _list.View = View.Details;
        _list.FullRowSelect = true;
        _list.MultiSelect = false;
        _list.HideSelection = false;
        _list.GridLines = false;
        _list.BorderStyle = BorderStyle.None;
        _list.Dock = DockStyle.Fill;
        _list.Columns.Add("编号", 80);
        _list.Columns.Add("名称", 280);
        _list.Columns.Add("加载路径", 380);
        _list.DoubleClick += (_, _) => SetNextBoot();

        var listHost = new Panel { Dock = DockStyle.Fill, Padding = new Padding(10, 6, 10, 8), BackColor = Color.White };
        listHost.Controls.Add(_list);
        group.Controls.Add(listHost);

        _status.Location = new Point(20, 352);
        _status.AutoSize = true;
        _status.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
        _status.ForeColor = Color.FromArgb(30, 30, 36);

        _hint.Location = new Point(20, 376);
        _hint.AutoSize = true;
        _hint.ForeColor = Muted;

        var btnSet = MakeButton("仅下一次重启进入所选系统", 250, Accent, Color.White);
        btnSet.Location = new Point(18, 402);
        btnSet.Click += (_, _) => SetNextBoot();

        var btnClear = MakeButton("取消预定", 110, Color.FromArgb(232, 234, 238), Color.FromArgb(30, 30, 36));
        btnClear.Location = new Point(276, 402);
        btnClear.Click += (_, _) => ClearBooking();

        var btnRefresh = MakeButton("刷新", 84, Color.FromArgb(232, 234, 238), Color.FromArgb(30, 30, 36));
        btnRefresh.Location = new Point(394, 402);
        btnRefresh.Click += (_, _) => RefreshAll("手动刷新");

        var btnReboot = MakeButton("立即重启", 100, Color.FromArgb(232, 234, 238), Color.FromArgb(30, 30, 36));
        btnReboot.Location = new Point(486, 402);
        btnReboot.Click += (_, _) => RebootNow();

        _log.Multiline = true;
        _log.ReadOnly = true;
        _log.ScrollBars = ScrollBars.Vertical;
        _log.Location = new Point(18, 456);
        _log.Size = new Size(764, 146);
        _log.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
        _log.BackColor = Color.White;
        _log.BorderStyle = BorderStyle.FixedSingle;
        _log.Font = new Font("Consolas", 9f);

        Controls.AddRange(new Control[] { title, subtitle, group, _status, _hint, btnSet, btnClear, btnRefresh, btnReboot, _log });

        Load += (_, _) => RefreshAll("程序启动");
    }

    private static Button MakeButton(string text, int width, Color back, Color fore) => new()
    {
        Text = text,
        Size = new Size(width, 38),
        BackColor = back,
        ForeColor = fore,
        FlatStyle = FlatStyle.Flat,
        FlatAppearance = { BorderSize = 0 },
        Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold),
        Cursor = Cursors.Hand,
    };

    private void Log(string message)
    {
        _log.AppendText($"[{DateTime.Now:HH:mm:ss}] {message}{Environment.NewLine}");
    }

    private Uefi.BootEntry? Selected =>
        _list.SelectedItems.Count > 0 ? _list.SelectedItems[0].Tag as Uefi.BootEntry : null;

    private void RefreshAll(string reason)
    {
        _list.Items.Clear();

        List<Uefi.BootEntry> entries;
        string diag;
        try
        {
            entries = Uefi.ReadBootEntries(out diag);
        }
        catch (Exception ex)
        {
            Log($"枚举启动项失败：{ex.Message}");
            return;
        }

        foreach (var entry in entries)
        {
            var item = new ListViewItem($"Boot{entry.Index:X4}");
            item.SubItems.Add(string.IsNullOrWhiteSpace(entry.Description) ? "（无描述）" : entry.Description);
            item.SubItems.Add(string.IsNullOrWhiteSpace(entry.FilePath) ? "（无法解析）" : entry.FilePath);
            item.Tag = entry;
            if (entry.LooksLikeUbuntu) item.ForeColor = Ubuntu;
            else if (entry.LooksLikeWindows) item.ForeColor = Color.FromArgb(0, 90, 180);
            _list.Items.Add(item);
        }

        // 默认选中 Ubuntu
        var ubuntu = _list.Items.Cast<ListViewItem>().FirstOrDefault(i => ((Uefi.BootEntry)i.Tag!).LooksLikeUbuntu);
        if (ubuntu is not null)
        {
            ubuntu.Selected = true;
            ubuntu.Focused = true;
            _list.EnsureVisible(ubuntu.Index);
        }
        else if (_list.Items.Count > 0)
        {
            _list.Items[0].Selected = true;
        }

        UpdateStatus();

        Log($"—— {reason} ——");
        Log($"发现 {entries.Count} 个可启动项。");
        foreach (var line in diag.Split('\n', StringSplitOptions.RemoveEmptyEntries)) Log(line.TrimEnd());

        if (ubuntu is null)
            Log("警告：没有识别出 Ubuntu 启动项（描述里没有 ubuntu，路径里也没有 \\EFI\\ubuntu\\）。请手动选择。");

        var secureBoot = Uefi.SecureBootEnabled();
        Log($"Secure Boot：{(secureBoot is null ? "未知（读不到变量）" : secureBoot.Value ? "开启" : "关闭")}");

        bool fastStartup = IsFastStartupEnabled();
        Log($"快速启动：{(fastStartup ? "开启（重启才走固件，关机会跳过）" : "关闭")}");
        _hint.Text = fastStartup
            ? "提示：系统开启了「快速启动」。请用【重启】验证；「关机再开机」会跳过固件启动流程。"
            : "提示：选择后点击【立即重启】，或手动重启即可。";
    }

    private void UpdateStatus()
    {
        var next = Uefi.ReadBootNextIndex();
        if (next is null)
        {
            _status.Text = "当前没有预定：下次启动按固件 BootOrder 走（默认 Windows）。";
            _status.ForeColor = Color.FromArgb(30, 30, 36);
            return;
        }

        var target = _list.Items.Cast<ListViewItem>()
            .Select(i => (Uefi.BootEntry)i.Tag!)
            .FirstOrDefault(e => e.Index == next.Value);

        _status.Text = target is null
            ? $"当前已预定：下一次启动 → Boot{next.Value:X4}（已不在启动列表里）"
            : $"当前已预定：下一次启动 → Boot{next.Value:X4} {target.Description}";
        _status.ForeColor = Accent;
    }

    private void SetNextBoot()
    {
        var entry = Selected;
        if (entry is null)
        {
            MessageBox.Show(this, "请先在列表里选择一个启动项。", "koko", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        var confirm = MessageBox.Show(
            this,
            $"将把「下一次重启」的目标设为：\r\n\r\n    Boot{entry.Index:X4}  {entry.Description}\r\n    {entry.FilePath}\r\n\r\n" +
            "该设置只生效一次，启动后固件会自动清除，之后回到默认顺序。\r\n\r\n继续吗？",
            "确认预约",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Question,
            MessageBoxDefaultButton.Button2);

        if (confirm != DialogResult.Yes) return;

        if (!Uefi.SetBootNext(entry.Index, out var error))
        {
            Log($"写入 BootNext 失败：{Uefi.DescribeError(error)}");
            MessageBox.Show(
                this,
                $"写入失败。\r\n\r\n{Uefi.DescribeError(error)}\r\n\r\n" +
                "如果错误是「访问被拒绝」，说明这块主板的固件不接受在 Secure Boot 开启时修改启动变量。\r\n" +
                "可以尝试：进 BIOS 关闭 Secure Boot 后再试；或改用「启动管理器」方案。",
                "写入失败",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return;
        }

        // 回读校验
        var readBack = Uefi.ReadBootNextIndex();
        if (readBack != entry.Index)
        {
            Log($"回读不一致：期望 Boot{entry.Index:X4}，实际 {(readBack is null ? "空" : $"Boot{readBack:X4}")}");
            MessageBox.Show(this, "固件接受了写入，但回读结果不一致。可能被固件策略忽略。", "校验失败",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        Log($"已设定 BootNext = Boot{entry.Index:X4}（{entry.Description}）");
        UpdateStatus();

        var reboot = MessageBox.Show(
            this,
            $"已设定：下一次重启进入 {entry.Description}。\r\n\r\n现在立即重启吗？（5 秒后自动重启，可取消）",
            "设置成功",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Information,
            MessageBoxDefaultButton.Button2);

        if (reboot == DialogResult.Yes) RebootNow();
    }

    private void ClearBooking()
    {
        if (Uefi.ReadBootNextIndex() is null)
        {
            Log("当前没有预定，无需取消。");
            UpdateStatus();
            return;
        }

        if (!Uefi.ClearBootNext(out var error))
        {
            Log($"清除 BootNext 失败：{Uefi.DescribeError(error)}");
            MessageBox.Show(this, $"清除失败。\r\n\r\n{Uefi.DescribeError(error)}", "清除失败",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        Log("已清除 BootNext，下次启动回到固件默认顺序。");
        UpdateStatus();
    }

    private void RebootNow()
    {
        if (Uefi.ReadBootNextIndex() is null)
        {
            var go = MessageBox.Show(
                this,
                "当前没有预定任何系统，重启后会照常进入 Windows。\r\n\r\n仍要重启吗？",
                "确认重启",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning,
                MessageBoxDefaultButton.Button2);
            if (go != DialogResult.Yes) return;
        }

        Log("正在重启……");
        Process.Start(new ProcessStartInfo("shutdown", "/r /t 5 /c \"koko: 重启以应用下一次启动设置\"")
        {
            CreateNoWindow = true,
            UseShellExecute = false,
        });
    }

    private static bool IsFastStartupEnabled()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(
                @"SYSTEM\CurrentControlSet\Control\Session Manager\Power");
            return key?.GetValue("HiberbootEnabled") is int v && v != 0;
        }
        catch
        {
            return false;
        }
    }
}
