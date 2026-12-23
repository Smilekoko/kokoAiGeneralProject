using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace LeiGodAutoPause
{
    /// <summary>托盘图标：蓝=监控中，绿=已暂停，红=需要登录。</summary>
    public static class IconFactory
    {
        [DllImport("user32.dll")]
        private static extern bool DestroyIcon(IntPtr handle);

        public static Icon Create(Color color, string glyph)
        {
            Bitmap bitmap = new Bitmap(32, 32);
            try
            {
                using (Graphics g = Graphics.FromImage(bitmap))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.Clear(Color.Transparent);
                    using (SolidBrush brush = new SolidBrush(color))
                    {
                        g.FillEllipse(brush, 1, 1, 30, 30);
                    }

                    using (SolidBrush white = new SolidBrush(Color.White))
                    {
                        if (glyph == "play")
                        {
                            g.FillPolygon(white, new Point[] { new Point(12, 9), new Point(24, 16), new Point(12, 23) });
                        }
                        else if (glyph == "alert")
                        {
                            g.FillRectangle(white, 14, 8, 4, 12);
                            g.FillRectangle(white, 14, 23, 4, 4);
                        }
                        else
                        {
                            g.FillRectangle(white, 10, 9, 4, 14);
                            g.FillRectangle(white, 18, 9, 4, 14);
                        }
                    }
                }

                IntPtr handle = bitmap.GetHicon();
                try
                {
                    using (Icon temporary = Icon.FromHandle(handle))
                    {
                        return (Icon)temporary.Clone();
                    }
                }
                finally
                {
                    DestroyIcon(handle);
                }
            }
            finally
            {
                bitmap.Dispose();
            }
        }
    }
}
