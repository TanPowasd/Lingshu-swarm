// Only the two WinForms fixtures created here are addressed. The disposable
// desktop never becomes the input desktop. No global input or clipboard writes.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using Uia;
using static Uia.UIA_PatternIds;
using System.Windows.Forms;
using Wpf = System.Windows;
using Controls = System.Windows.Controls;

static partial class Probe
{
    [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern nint CreateDesktopW(string name, nint device, nint devMode, uint flags, uint access, nint attrs);
    [DllImport("user32", SetLastError = true)]
    static extern bool SetThreadDesktop(nint desktop);
    [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern nint OpenDesktopW(string name, uint flags, bool inherit, uint access);
    [DllImport("user32")]
    static extern bool CloseDesktop(nint desktop);
    [DllImport("user32")]
    static extern nint GetThreadDesktop(uint thread);
    [DllImport("kernel32")]
    static extern uint GetCurrentThreadId();
    [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetUserObjectInformationW(nint obj, int index, StringBuilder name, int size, out int required);
    [DllImport("user32")]
    static extern uint GetWindowThreadProcessId(nint handle, out uint pid);
    [DllImport("user32")]
    static extern nint GetFocus();
    [DllImport("user32")]
    static extern nint GetActiveWindow();
    [DllImport("user32")]
    static extern nint GetForegroundWindow();
    [DllImport("user32")]
    static extern bool GetCursorPos(out Point point);
    [DllImport("user32")]
    static extern uint GetClipboardSequenceNumber();

    static string Workspace = "LingshuProbe-" + Guid.NewGuid().ToString("N");
    static readonly ManualResetEventSlim Ready = new();
    static nint desktop;
    static Form? editor;
    static TextBox? scratch;
    static nint button, receipt, field, list;
    static int blur, activated;
    static Exception? failure;
    static object? result;
    const int Warmup = 5, Rounds = 100;

    static void RequireWorkspace()
    {
        var name = new StringBuilder(128);
        if (!GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()), 2, name, name.Capacity * 2, out _)
            || name.ToString() != Workspace)
            throw new InvalidOperationException("Test desktop missing. No fallback to the interactive desktop.");
    }

    static bool TestWpf => Environment.GetEnvironmentVariable("SKYDIVE_WPF_FIXTURE") == "1";
    static Wpf.Window MakeWpfWindow()
    {
        RequireWorkspace();
        var content = new Controls.StackPanel { Margin = new Wpf.Thickness(24) };
        var text = new Controls.TextBox { Text = "Draft WPF", Height = 38 };
        Wpf.Automation.AutomationProperties.SetName(text, "WPF draft");
        var button = new Controls.Button { Content = "Update WPF", Height = 40 };
        var check = new Controls.CheckBox { Content = "Enable preview", Height = 32 };
        var items = new Controls.ListBox { Height = 130 };
        Wpf.Automation.AutomationProperties.SetName(items, "Record list");
        for (int i = 0; i < 40; i++) items.Items.Add("Item " + i);
        button.Click += (_, _) => text.Text = "WPF receipt";
        foreach (var child in new Wpf.UIElement[] { text, button, check, items }) content.Children.Add(child);
        return new Wpf.Window { Title = "Synthetic WPF", Content = content, ShowInTaskbar = false,
            Width = 420, Height = 360, Left = 24, Top = 24, WindowStartupLocation = Wpf.WindowStartupLocation.Manual };
    }
    static void Fixture()
    {
        try {
            if (!TestWpf) {
                desktop = CreateDesktopW(Workspace, 0, 0, 0, TestAccess, 0);
                if (desktop == 0 || !SetThreadDesktop(desktop)) throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            RequireWorkspace();
            using var report = new Form { Text = "Synthetic report", ShowInTaskbar = false,
                Size = new Size(400, 330), StartPosition = FormStartPosition.Manual, Location = new Point(20, 20) };
            using var front = new Form { Text = "Synthetic editor", ShowInTaskbar = false,
                Size = new Size(460, 300), StartPosition = FormStartPosition.Manual, Location = new Point(10, 10) };
            var toggle = new Button { Name = "ChangeChart", Text = "Change chart", Bounds = new Rectangle(10, 10, 160, 42) };
            var label = new Label { Name = "Receipt", Text = "0", Bounds = new Rectangle(10, 64, 300, 32) };
            var title = new TextBox { Name = "Title", Text = "Original", Bounds = new Rectangle(10, 110, 300, 32) };
            var rows = new ListBox { Name = "Data", Bounds = new Rectangle(10, 145, 300, 125) };
            rows.Items.AddRange(Enumerable.Range(1, 80).Select(i => "Row " + i).ToArray());
            var count = 0;
            toggle.Click += (_, _) => label.Text = (++count).ToString();
            report.Controls.AddRange(new Control[] { toggle, label, title, rows });
            // Extra controls for the plugin integration suite, still on this synthetic desktop.
            if (Environment.GetEnvironmentVariable("SKYDIVE_EXTRA_CONTROLS") == "1") {
                report.Width = 680;
                var checkbox = new CheckBox { Name = "Flag", Text = "Show labels",
                    Bounds = new Rectangle(350, 10, 220, 46) };
                var tree = new TreeView { Name = "Folders", Bounds = new Rectangle(350, 64, 245, 180) };
                var folder = tree.Nodes.Add("Examples");
                folder.Nodes.Add("Receipt");
                report.Controls.AddRange(new Control[] { checkbox, tree });
            }
            scratch = new TextBox { Name = "Scratch", Text = "notes", Multiline = true, Dock = DockStyle.Fill };
            front.Controls.Add(scratch);
            editor = front;
            report.Show();
            var wpf = TestWpf ? MakeWpfWindow() : null;
            wpf?.Show();
            front.Shown += (_, _) => front.BeginInvoke((Action)(() => {
                RequireWorkspace();
                front.Activate();
                scratch.Focus();
                scratch.SelectionStart = scratch.TextLength;
                button = toggle.Handle;
                receipt = label.Handle;
                field = title.Handle;
                list = rows.Handle;
                scratch.LostFocus += (_, _) => blur++;
                report.Activated += (_, _) => activated++;
                if (wpf != null) wpf.Activated += (_, _) => activated++;
                Ready.Set();
            }));
            Application.Run(front);
            wpf?.Close();
        } catch (Exception ex) {
            failure = ex;
            Ready.Set();
        }
    }

    static IUIAutomation2? uia;
    static bool quiet, reuse;
    // The fixture's four controls live unchanged for the whole trial. Cache only
    // object identities, never values, and still check the owning process per use.
    static readonly Dictionary<nint, IUIAutomationElement> retained = new();
    static IUIAutomationElement ReadControl(nint handle)
    {
        RequireWorkspace();
        if (handle == 0 || (handle != button && handle != field && handle != receipt && handle != list)
            || GetWindowThreadProcessId(handle, out var pid) == 0 || pid != fixture!.Id)
            throw new InvalidOperationException("Fixture identity changed");
        if (reuse && retained.TryGetValue(handle, out var cached)) return cached;
        var current = uia!.ElementFromHandle(handle);
        if (reuse) retained[handle] = current;
        return current;
    }

    static void VerifyLocalEditor(int iteration, bool append)
    {
        editor!.Invoke((Action)(() => {
            RequireWorkspace();
            if (GetActiveWindow() != editor.Handle || GetFocus() != scratch!.Handle || blur != 0 || activated != 0)
                throw new InvalidOperationException($"Editor focus check failed on iteration {iteration}. Window active: {GetActiveWindow() == editor.Handle}, input focused: {GetFocus() == scratch!.Handle}, blur: {blur}, target activated: {activated}");
            if (append) scratch.AppendText("x");
            if (scratch.Text != "notes" + new string('x', iteration) ||
                scratch.SelectionStart != scratch.TextLength || scratch.SelectionLength != 0)
                throw new InvalidOperationException("Synthetic editor value or caret changed");
        }));
    }

    static object Stats(List<double> times)
    {
        times.Sort();
        double P(double q) => Math.Round(times[(int)Math.Ceiling(times.Count * q) - 1], 3);
        return new { n = times.Count, p50_ms = P(.5), p95_ms = P(.95) };
    }

    static void WaitFor(Func<bool> read)
    {
        var limit = Stopwatch.StartNew();
        while (!read()) {
            if (limit.ElapsedMilliseconds >= 1500) throw new TimeoutException("Missing UI Automation readback");
            Thread.Sleep(1);
        }
    }

    // Each run probes a single operation on our fixture. Stop at the first focus change.
    static string scenario = "invoke";
    static string Exercise(int i)
    {
        string next = "Weekly report " + i;
        switch (scenario) {
            case "invoke":
                var action = (IUIAutomationInvokePattern)ReadControl(button).GetCurrentPattern(UIA_InvokePatternId);
                action.Invoke();
                WaitFor(() => ReadControl(receipt).CurrentName == i.ToString());
                break;
            case "value":
                var edit = (IUIAutomationValuePattern)ReadControl(field).GetCurrentPattern(UIA_ValuePatternId);
                edit.SetValue(next);
                WaitFor(() => ((IUIAutomationValuePattern)ReadControl(field).GetCurrentPattern(UIA_ValuePatternId)).CurrentValue == next);
                break;
            case "scroll":
                if (ReadControl(list).GetCurrentPattern(UIA_ScrollPatternId) is not IUIAutomationScrollPattern pattern)
                    return "no_scroll_pattern";
                var target = (i % 2 == 1) ? 80 : 20;
                pattern.SetScrollPercent(-1.0, target); // UIA_ScrollPatternNoScroll on the horizontal axis
                WaitFor(() => Math.Abs(((IUIAutomationScrollPattern)ReadControl(list).GetCurrentPattern(UIA_ScrollPatternId))
                    .CurrentVerticalScrollPercent - target) <= 8);
                break;
        }
        return "verified";
    }

    static void Measure()
    {
        VerifyEditor(0, false);
        var fresh = new List<double>();
        var stable = new List<double>();
        var status = "verified";
        int attempted = 0, effects = 0;
        for (int i = 1; i <= 2 * Rounds + Warmup; i++) {
            VerifyEditor(i, true);
            VerifyEditor(i, false);
            attempted++;
            // Paired AB/BA order balances both ordering and scroll direction.
            reuse = i <= Warmup ? i % 2 == 1 : (i - Warmup - 1) % 4 is 1 or 2;
            var start = Stopwatch.GetTimestamp();
            try { status = Exercise(i); }
            catch (TimeoutException) { status = "unverified_effect"; }
            catch (InvalidOperationException) { status = "unsupported_or_invalid_state"; }
            catch (COMException ex) { status = $"uia_error_{ex.HResult:X8}"; }
            var ms = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
            if (status == "verified") effects++;
            // A completed action can still have disrupted the other window.
            try { VerifyEditor(i, false); }
            catch (InvalidOperationException) { status = "editor_disrupted"; }
            if (status != "verified") break;
            if (i > Warmup) (reuse ? stable : fresh).Add(ms);
        }
        if (status == "verified") {
            Thread.Sleep(120);
            try { VerifyEditor(attempted, false); }
            catch (InvalidOperationException) { status = "delayed_disruption"; }
        }
        result = new { fixture = "Cross-process WinForms on non-input desktop", os_build = Environment.OSVersion.Version.Build,
            scenario, auto_set_focus = uia!.AutoSetFocus != 0, status, attempted, effects, warmup = Warmup,
            fresh = status == "verified" ? Stats(fresh) : null,
            retained = status == "verified" ? Stats(stable) : null,
            editor_blurs = blur, target_activations = activated };
    }

    // Only start a second copy of this probe. It creates a new private desktop
    // and only accepts verification commands through its inherited pipes.
    static Process? fixture;
    const uint TestAccess = 0xc7; // read/write objects, enumerate, create windows and menus, never switch
    record Targets(string Workspace, long Button, long Receipt, long Field, long List);
    record EditorCheck(bool Intact, int LostFocus, int Activated);

    static int FixtureServer()
    {
        if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return 2;
        var ui = new Thread(Fixture) { IsBackground = true };
        // A COM STA can create an implicit window before the private desktop is ready.
        ui.SetApartmentState(TestWpf ? ApartmentState.STA : ApartmentState.MTA);
        ui.Start();
        try {
            if (!Ready.Wait(TimeSpan.FromSeconds(8))) throw new TimeoutException("Fixture startup");
            if (failure != null) throw failure;
            VerifyLocalEditor(0, false);
            Console.WriteLine(JsonSerializer.Serialize(new Targets(Workspace, button, receipt, field, list)));
            int iteration = 0;
            while (Console.ReadLine() is string op && op != "end") {
                if (op != "check" && op != "append") return 2;
                if (op == "append") iteration++;
                bool intact = true;
                try { VerifyLocalEditor(iteration, op == "append"); }
                catch (InvalidOperationException) { intact = false; }
                Console.WriteLine(JsonSerializer.Serialize(new EditorCheck(intact, blur, activated)));
            }
            return 0;
        } finally {
            if (editor is { IsHandleCreated: true, IsDisposed: false }) editor.BeginInvoke((Action)editor.Close);
            ui.Join(3000);
            if (desktop != 0) CloseDesktop(desktop);
        }
    }

    static void VerifyEditor(int iteration, bool append)
    {
        fixture!.StandardInput.WriteLine(append ? "append" : "check");
        var check = JsonSerializer.Deserialize<EditorCheck>(fixture.StandardOutput.ReadLine() ?? "null")
            ?? throw new System.IO.IOException("Missing fixture acknowledgement");
        blur = check.LostFocus;
        activated = check.Activated;
        if (!check.Intact) throw new InvalidOperationException($"Editor changed on iteration {iteration}.");
    }

    static void Run()
    {
        try {
            var executable = Environment.ProcessPath ?? throw new InvalidOperationException("No process path");
            var start = new ProcessStartInfo(executable) {
                UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
                RedirectStandardInput = true, RedirectStandardOutput = true
            };
            if (System.IO.Path.GetFileNameWithoutExtension(executable).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
                start.ArgumentList.Add(typeof(Probe).Assembly.Location);
            start.ArgumentList.Add("--fixture");
            fixture = Process.Start(start) ?? throw new InvalidOperationException("Unable to start the test fixture.");
            var handles = JsonSerializer.Deserialize<Targets>(fixture.StandardOutput.ReadLine() ?? "null")
                ?? throw new InvalidOperationException("Test windows unavailable.");
            if (!handles.Workspace.StartsWith("LingshuProbe-", StringComparison.Ordinal)
                || !Guid.TryParseExact(handles.Workspace.Substring("LingshuProbe-".Length), "N", out _))
                throw new InvalidOperationException("Not a probe desktop.");
            Workspace = handles.Workspace;
            button = (nint)handles.Button;
            receipt = (nint)handles.Receipt;
            field = (nint)handles.Field;
            list = (nint)handles.List;
            desktop = OpenDesktopW(Workspace, 0, false, TestAccess);
            if (desktop == 0 || !SetThreadDesktop(desktop)) throw new Win32Exception(Marshal.GetLastWin32Error());
            RequireWorkspace();
            uia = new CUIAutomation8Class();
            uia.AutoSetFocus = quiet ? 0 : 1;
            if ((uia.AutoSetFocus != 0) == quiet) throw new InvalidOperationException("AutoSetFocus readback mismatch.");
            Measure();
        } catch (Exception ex) { failure = ex; }
        finally {
            if (fixture != null) {
                fixture.StandardInput.Close();
                if (!fixture.WaitForExit(3500) || fixture.ExitCode != 0)
                    failure ??= new InvalidOperationException("Test fixture did not exit cleanly");
                fixture.Dispose();
            }
        }
    }

    [MTAThread]
    static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--fixture") return TestWpf ? StartIsolatedWpf() : FixtureServer();
        if (args.Length == 2 && args[0] == "--wpf-child" && TestWpf && Guid.TryParseExact(args[1], "N", out var id)) {
            Workspace = "LingshuProbe-" + id.ToString("N");
            RequireWorkspace();
            return FixtureServer();
        }
        if (args.Length != 2 || args[1] is not ("quiet" or "auto") || args[0] is not ("invoke" or "value" or "scroll")) {
            Console.Error.WriteLine("Expected (invoke|value|scroll) (quiet|auto).");
            return 2;
        }
        scenario = args[0];
        quiet = args[1] == "quiet";
        var work = new Thread(Run) { IsBackground = true };
        work.SetApartmentState(ApartmentState.MTA);
        int samples = 0, pointerChanges = 0, foregroundChanges = 0, clipboardChanges = 0, incomplete = 0;
        Point priorPoint = default;
        nint priorWindow = 0;
        uint priorClipboard = 0;
        void Sample() {
            bool cursor = GetCursorPos(out var pt);
            nint window = GetForegroundWindow();
            uint clipboard = GetClipboardSequenceNumber();
            if (!cursor || window == 0 || clipboard == 0) { incomplete++; return; }
            if (samples++ > 0) {
                if (pt != priorPoint) pointerChanges++;
                if (window != priorWindow) foregroundChanges++;
                if (clipboard != priorClipboard) clipboardChanges++;
            }
            priorPoint = pt;
            priorWindow = window;
            priorClipboard = clipboard;
        }
        var timeout = Stopwatch.StartNew();
        Sample();
        work.Start();
        while (!work.Join(5)) {
            Sample();
            if (timeout.ElapsedMilliseconds > 30000) {
                Console.Error.WriteLine("Timed out. No retry on the interactive desktop.");
                return 2;
            }
        }
        Sample();
        if (desktop != 0) CloseDesktop(desktop);
        if (failure != null) { Console.Error.WriteLine(failure); return 1; }
        Console.WriteLine(JsonSerializer.Serialize(new { result,
            os_observation = new { samples, pointerChanges, foregroundChanges, clipboardChanges, incomplete } },
            new JsonSerializerOptions { WriteIndented = true }));
        return 0;
    }
}
