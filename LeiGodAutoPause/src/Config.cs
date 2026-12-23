using System;
using System.IO;
using System.Web.Script.Serialization;

namespace LeiGodAutoPause
{
    /// <summary>本地配置，存在 %APPDATA%\LeiGodAutoPause\config.json。</summary>
    public class AppConfig
    {
        public string Token = "";
        public string Phone = "";
        public string Password = "";
        public string Lang = "zh_CN";

        /// <summary>最近一次登录方式：token / password / sms</summary>
        public string LoginMethod = "";
        public bool AutoRelogin = false;

        /// <summary>键鼠空闲多少分钟后暂停</summary>
        public int IdleMinutes = 5;

        /// <summary>多久检查一次（秒）</summary>
        public int CheckIntervalSeconds = 60;

        /// <summary>雷神客户端必须处于运行状态才算“在用”</summary>
        public bool RequireLeigodClient = true;

        /// <summary>前台是全屏程序时（多半在玩游戏）不暂停</summary>
        public bool SkipWhenFullscreen = true;

        /// <summary>可选：只有匹配这些进程名的才算在玩游戏</summary>
        public string GameRegex = "";

        public bool AutoStart = false;
        public bool PauseOnShutdown = true;
        public bool PauseOnSleep = true;

        /// <summary>调试用：大于 0 时用它代替真实键鼠空闲秒数</summary>
        public int DebugIdleSeconds = 0;

        /// <summary>接口地址，正常不用改</summary>
        public string ApiBase = "https://webapi.leigod.com";
    }

    public static class ConfigStore
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

        public static string Dir
        {
            get
            {
                string dir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "LeiGodAutoPause");
                return dir;
            }
        }

        public static string ConfigPath
        {
            get { return Path.Combine(Dir, "config.json"); }
        }

        public static string LogPath
        {
            get { return Path.Combine(Dir, "app.log"); }
        }

        public static AppConfig Load()
        {
            try
            {
                Directory.CreateDirectory(Dir);
                if (File.Exists(ConfigPath))
                {
                    string text = File.ReadAllText(ConfigPath);
                    if (!string.IsNullOrEmpty(text))
                    {
                        AppConfig cfg = Serializer.Deserialize<AppConfig>(text);
                        if (cfg != null)
                        {
                            return cfg;
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Write("读取配置失败：" + ex.Message);
            }
            return new AppConfig();
        }

        public static void Save(AppConfig cfg)
        {
            try
            {
                Directory.CreateDirectory(Dir);
                File.WriteAllText(ConfigPath, Serializer.Serialize(cfg), System.Text.Encoding.UTF8);
            }
            catch (Exception ex)
            {
                Log.Write("保存配置失败：" + ex.Message);
            }
        }
    }
}
