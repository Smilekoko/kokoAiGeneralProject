using System;
using System.Threading;
using System.Windows.Forms;

namespace LeiGodAutoPause
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            if (args.Length > 0 && (args[0] == "--check" || args[0] == "--pause" || args[0] == "--diag"))
            {
                Environment.ExitCode = Cli.Run(args[0]);
                return;
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, "LeiGodAutoPause_SingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    // 已经在运行：让已有实例把设置窗口叫出来
                    try
                    {
                        EventWaitHandle showEvent = EventWaitHandle.OpenExisting("LeiGodAutoPause_Show");
                        showEvent.Set();
                    }
                    catch
                    {
                        MessageBox.Show(
                            "雷神自动暂停已经在运行了，请到系统托盘（右下角）里打开设置。",
                            "雷神自动暂停",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Information);
                    }
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs e)
                {
                    Log.Write("界面异常：" + e.Exception);
                };
                AppDomain.CurrentDomain.UnhandledException += delegate(object sender, UnhandledExceptionEventArgs e)
                {
                    Log.Write("未处理异常：" + e.ExceptionObject);
                };

                TrayApp app = new TrayApp();
                Application.Run(app);
            }
        }
    }

    /// <summary>给脚本 / 排查用的命令行模式：--check 查一次，--pause 暂停一次。</summary>
    internal static class Cli
    {
        public static int Run(string mode)
        {
            AppConfig cfg = ConfigStore.Load();
            LeigodApi.BaseUrl = cfg.ApiBase;
            Log.Write("命令行模式：" + mode);

            if (string.IsNullOrEmpty(cfg.Token))
            {
                Log.Write("命令行：还没有登录");
                return 2;
            }

            if (mode == "--diag")
            {
                Log.Write(
                    "诊断：键鼠空闲 " + Activity.IdleSeconds() + " 秒，雷神客户端"
                    + (Activity.IsLeigodRunning() ? "运行中" : "未运行")
                    + "，前台程序 " + Activity.ForegroundProcessName()
                    + "，前台全屏 " + Activity.IsForegroundFullscreen());
                return 0;
            }

            if (mode == "--pause")
            {
                ApiResult result = LeigodApi.Pause(cfg.Token, cfg.Lang);
                Log.Write("命令行暂停：" + result.Code + " " + result.Msg);
                return result.Ok || result.AlreadyPaused ? 0 : 1;
            }

            ApiResult info = LeigodApi.GetUserInfo(cfg.Token);
            Log.Write(
                "命令行查询：" + info.Code + " " + info.Msg
                + " pause_status=" + LeigodApi.GetInt(info.Data, "pause_status_id")
                + " remaining=" + LeigodApi.GetLong(info.Data, "expiry_time_samp"));
            return info.Ok ? 0 : 1;
        }
    }
}
