using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class AstrixWindowContext
{
    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    private static string JsonEscape(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new StringBuilder(s.Length + 8);
        foreach (char c in s)
        {
            if (c == '\\') sb.Append("\\\\");
            else if (c == '"') sb.Append("\\\"");
            else if (c == '\r') sb.Append("\\r");
            else if (c == '\n') sb.Append("\\n");
            else if (c == '\t') sb.Append("\\t");
            else if (c >= 32) sb.Append(c);
        }
        return sb.ToString();
    }

    private static string ReadForegroundJson(out string sig)
    {
        IntPtr hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero)
        {
            sig = "0|";
            return "{\"ok\":false,\"reason\":\"no_foreground_window\"}";
        }
        var titleSb = new StringBuilder(512);
        GetWindowText(hwnd, titleSb, titleSb.Capacity);
        string title = titleSb.ToString().Trim();
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        string procName = "";
        try
        {
            if (pid > 0)
            {
                using (var p = Process.GetProcessById((int)pid))
                {
                    procName = p.ProcessName ?? "";
                }
            }
        }
        catch { }
        RECT r;
        GetWindowRect(hwnd, out r);
        bool minimized = IsIconic(hwnd);
        int w = Math.Max(0, r.Right - r.Left);
        int h = Math.Max(0, r.Bottom - r.Top);
        sig = hwnd.ToInt64() + "|" + procName + "|" + title + "|" + (minimized ? "1" : "0");
        return "{\"ok\":true,\"handle\":" + hwnd.ToInt64() +
            ",\"pid\":" + pid +
            ",\"processName\":\"" + JsonEscape(procName) + "\"" +
            ",\"windowTitle\":\"" + JsonEscape(title) + "\"" +
            ",\"isMinimized\":" + (minimized ? "true" : "false") +
            ",\"bounds\":{\"left\":" + r.Left + ",\"top\":" + r.Top + ",\"width\":" + w + ",\"height\":" + h + "}}";
    }

    public static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        string mode = args.Length > 0 ? (args[0] ?? "").Trim().ToLowerInvariant() : "--once";
        string sig;
        if (mode == "--once")
        {
            Console.WriteLine(ReadForegroundJson(out sig));
            return 0;
        }

        string lastSig = "";
        while (true)
        {
            string json = ReadForegroundJson(out sig);
            if (sig != lastSig)
            {
                lastSig = sig;
                Console.WriteLine(json);
                Console.Out.Flush();
            }
            Thread.Sleep(1200);
        }
    }
}
