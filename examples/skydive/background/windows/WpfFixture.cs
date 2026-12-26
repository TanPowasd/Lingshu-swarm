// WPF initializes an STA's COM window before it can call SetThreadDesktop.
// Start only this test executable on its own newly created, non-input desktop.
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static partial class Probe
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Startup {
        public int size;
        public string? reserved, desktop, title;
        public int x, y, w, h, cols, rows, fill, flags;
        public short show, reservedSize;
        public nint reservedPtr, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Child { public nint process, thread; public uint pid, tid; }
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessW(string app, StringBuilder cmd, nint p, nint t, bool inherit, uint flags,
        nint environment, string? cwd, ref Startup info, out Child child);
    [DllImport("kernel32")] static extern bool CloseHandle(nint handle);
    [DllImport("kernel32")] static extern uint WaitForSingleObject(nint handle, uint millis);
    [DllImport("kernel32")] static extern bool GetExitCodeProcess(nint process, out int code);
    [DllImport("kernel32")] static extern nint GetStdHandle(int id);
    [DllImport("kernel32")] static extern bool SetHandleInformation(nint h, int mask, int flags);

    static int StartIsolatedWpf()
    {
        if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return 2;
        var id = Guid.NewGuid().ToString("N");
        var name = "LingshuProbe-" + id;
        var desk = CreateDesktopW(name, 0, 0, 0, TestAccess, 0);
        if (desk == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            var info = new Startup { size = Marshal.SizeOf<Startup>(), desktop = name, flags = 0x100,
                input = GetStdHandle(-10), output = GetStdHandle(-11), error = GetStdHandle(-12) };
            foreach (var h in new[] { info.input, info.output, info.error }) {
                if (!SetHandleInformation(h, 1, 1)) return 3;
            }
            var exe = Environment.ProcessPath ?? throw new InvalidOperationException();
            var host = Path.GetFileNameWithoutExtension(exe).Equals("dotnet", StringComparison.OrdinalIgnoreCase);
            var line = new StringBuilder("\"" + exe + "\" " +
                (host ? "\"" + typeof(Probe).Assembly.Location + "\" " : "") + "--wpf-child " + id);
            if (!CreateProcessW(exe, line, 0, 0, true, 0x08000000, 0, null, ref info, out var child))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            try {
                if (WaitForSingleObject(child.process, 65000) != 0 || !GetExitCodeProcess(child.process, out int code)) return 4;
                return code;
            } finally { CloseHandle(child.thread); CloseHandle(child.process); }
        } finally { CloseDesktop(desk); }
    }
}
