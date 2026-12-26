using System.Security.Principal;

namespace KokoBootNext;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        if (!Uefi.IsElevated())
        {
            MessageBox.Show(
                "需要管理员权限才能读写 UEFI 启动变量。\r\n请右键 →「以管理员身份运行」。",
                "koko 启动切换器",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning);
            return;
        }

        if (!Uefi.EnableSystemEnvironmentPrivilege(out var message))
        {
            MessageBox.Show(
                $"无法启用固件变量访问权限：\r\n{message}",
                "koko 启动切换器",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return;
        }

        Application.Run(new MainForm());
    }
}
