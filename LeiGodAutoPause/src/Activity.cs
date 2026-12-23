using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace LeiGodAutoPause
{
    /// <summary>本机活动状态：键鼠空闲、前台程序、全屏判断、进程检测。</summary>
    public static class Activity
    {
        private const string LeigodProcessPattern = "leigod|leishen";

        [StructLayout(LayoutKind.Sequential)]
        private struct LASTINPUTINFO
        {
            public uint cbSize;
            public uint dwTime;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MONITORINFO
        {
            public uint cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [DllImport("user32.dll")]
        private static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll")]
        private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        private const uint MONITOR_DEFAULTTONEAREST = 2;

        /// <summary>键鼠空闲了多少秒</summary>
        public static int IdleSeconds()
        {
            LASTINPUTINFO info = new LASTINPUTINFO();
            info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
            if (!GetLastInputInfo(ref info))
            {
                return 0;
            }
            uint idleMs = (uint)Environment.TickCount - info.dwTime;
            return (int)(idleMs / 1000u);
        }

        /// <summary>前台窗口属于哪个进程（取不到返回空串）</summary>
        public static string ForegroundProcessName()
        {
            try
            {
                IntPtr hwnd = GetForegroundWindow();
                if (hwnd == IntPtr.Zero)
                {
                    return "";
                }
                uint pid;
                GetWindowThreadProcessId(hwnd, out pid);
                if (pid == 0)
                {
                    return "";
                }
                using (Process p = Process.GetProcessById((int)pid))
                {
                    return p.ProcessName;
                }
            }
            catch
            {
                return "";
            }
        }

        /// <summary>前台窗口是否铺满整个显示器（游戏、全屏视频的典型特征）</summary>
        public static bool IsForegroundFullscreen()
        {
            try
            {
                IntPtr hwnd = GetForegroundWindow();
                if (hwnd == IntPtr.Zero)
                {
                    return false;
                }

                string name = ForegroundProcessName();
                if (string.IsNullOrEmpty(name) || string.Equals(name, "explorer", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }

                RECT rect;
                if (!GetWindowRect(hwnd, out rect))
                {
                    return false;
                }

                IntPtr monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                if (monitor == IntPtr.Zero)
                {
                    return false;
                }

                MONITORINFO mi = new MONITORINFO();
                mi.cbSize = (uint)Marshal.SizeOf(typeof(MONITORINFO));
                if (!GetMonitorInfo(monitor, ref mi))
                {
                    return false;
                }

                return rect.Left <= mi.rcMonitor.Left
                    && rect.Top <= mi.rcMonitor.Top
                    && rect.Right >= mi.rcMonitor.Right
                    && rect.Bottom >= mi.rcMonitor.Bottom;
            }
            catch
            {
                return false;
            }
        }

        /// <summary>雷神（或 NN）客户端是否在运行。
        /// 注意：本程序自己叫 LeiGodAutoPause，也匹配 leigod，必须排除掉。</summary>
        public static bool IsLeigodRunning()
        {
            string ownName = "";
            try
            {
                ownName = Process.GetCurrentProcess().ProcessName;
            }
            catch
            {
            }

            Regex regex;
            try
            {
                regex = new Regex(LeigodProcessPattern, RegexOptions.IgnoreCase);
            }
            catch
            {
                return false;
            }

            Process[] processes = null;
            try
            {
                processes = Process.GetProcesses();
                foreach (Process p in processes)
                {
                    try
                    {
                        string name = p.ProcessName;
                        if (!string.IsNullOrEmpty(ownName) && string.Equals(name, ownName, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                        if (name.IndexOf("AutoPause", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            continue;
                        }
                        if (regex.IsMatch(name))
                        {
                            return true;
                        }
                    }
                    catch
                    {
                    }
                }
            }
            catch
            {
                return false;
            }
            finally
            {
                if (processes != null)
                {
                    foreach (Process p in processes)
                    {
                        try
                        {
                            p.Dispose();
                        }
                        catch
                        {
                        }
                    }
                }
            }
            return false;
        }

        /// <summary>是否有进程名匹配指定正则</summary>
        public static bool AnyProcessMatching(string pattern)
        {
            if (string.IsNullOrEmpty(pattern))
            {
                return false;
            }

            Regex regex;
            try
            {
                regex = new Regex(pattern, RegexOptions.IgnoreCase);
            }
            catch
            {
                return false;
            }

            Process[] processes = null;
            try
            {
                processes = Process.GetProcesses();
                foreach (Process p in processes)
                {
                    try
                    {
                        if (regex.IsMatch(p.ProcessName))
                        {
                            return true;
                        }
                    }
                    catch
                    {
                        // 个别受保护进程读不到名字，跳过
                    }
                }
            }
            catch
            {
                return false;
            }
            finally
            {
                if (processes != null)
                {
                    foreach (Process p in processes)
                    {
                        try
                        {
                            p.Dispose();
                        }
                        catch
                        {
                        }
                    }
                }
            }
            return false;
        }
    }
}
