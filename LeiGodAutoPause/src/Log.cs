using System;
using System.Collections.Generic;
using System.IO;

namespace LeiGodAutoPause
{
    /// <summary>同时写内存（界面用）和文件（排查用）的极简日志。</summary>
    public static class Log
    {
        private static readonly object Sync = new object();
        private static readonly List<string> Lines = new List<string>();

        public static event Action<string> Appended;

        public static void Write(string message)
        {
            string line = DateTime.Now.ToString("MM-dd HH:mm:ss") + "  " + message;
            lock (Sync)
            {
                Lines.Add(line);
                if (Lines.Count > 500)
                {
                    Lines.RemoveAt(0);
                }
                try
                {
                    Directory.CreateDirectory(ConfigStore.Dir);
                    File.AppendAllText(ConfigStore.LogPath, line + "\r\n", System.Text.Encoding.UTF8);
                }
                catch
                {
                    // 写日志失败就算了
                }
            }

            Action<string> handler = Appended;
            if (handler != null)
            {
                try
                {
                    handler(line);
                }
                catch
                {
                }
            }
        }

        public static string[] Snapshot()
        {
            lock (Sync)
            {
                return Lines.ToArray();
            }
        }
    }
}
