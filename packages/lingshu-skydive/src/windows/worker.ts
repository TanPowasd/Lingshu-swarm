import { uia } from './uia.js'

// This source is compiled by the inbox 64-bit .NET Framework compiler only on explicit use.
// stdin is a fixed JSON protocol. The helper has no program, file, keystroke or pointer operations.
export const worker = uia + String.raw`
public sealed class Request {
  public string op, token, value, type;
  public string[] apps;
  public int id;
  public long deadline;
}
static class Sky {
  delegate bool EnumCallback(IntPtr window, IntPtr unused);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)]
  struct ThreadState {
    public int size, flags;
    public IntPtr active, focus, capture, menu, move, caret;
    public Rect bounds;
  }
  [DllImport("user32.dll", EntryPoint="GetGUIThreadInfo")]
  static extern bool ReadState(uint thread, ref ThreadState state);
  static IntPtr KeyboardOwner(IntPtr window) {
    int pid;
    var state = new ThreadState { size=Marshal.SizeOf(typeof(ThreadState)) };
    uint tid = GetWindowThreadProcessId(window, out pid);
    Require(tid != 0 && ReadState(tid, ref state) && state.active == window && state.focus != IntPtr.Zero);
    return state.focus;
  }
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
  static readonly Dictionary<string, Target> candidates = new Dictionary<string, Target>();
  static readonly Regex Sensitive = new Regex(@"pass(word|code|wd)|otp\b|secret|token|credit.?card|one.?time|api.?key|密码|口令|密钥|验证码|银行卡|身份证", RegexOptions.IgnoreCase);
  static IAutomation2 api;
  static Target selected;
  static Frame previous;
  static bool submitted;
  static ICache cache;
  sealed class Frame {
    public string key, effect;
    internal int budget = 6500;
    public List<Field> fields = new List<Field>();
    internal List<IElement> elements = new List<IElement>();
    internal List<string> identities = new List<string>();
    internal Rect bounds;
  }
  sealed class Field {
    public int id, limit=2000;
    public string name, type, value;
    public string[] choices;
    public double[] rect;
  }
  sealed class Target {
    public IntPtr window;
    public int pid;
    public long started;
    public string name, caption;
    Process process;
    public bool Valid() {
      int current;
      if (GetWindowThreadProcessId(window, out current) == 0 || current != pid || !IsWindowVisible(window) ||
          !IsWindowEnabled(window) || IsIconic(window)) return false;
      if (process == null) {
        process = Process.GetProcessById(current);
        Require(process.StartTime.ToUniversalTime().Ticks == started && process.ProcessName == name);
      }
      return !process.HasExited && process.StartTime.ToUniversalTime().Ticks == started && Caption(window) == caption;
    }
  }
  static string Caption(IntPtr hwnd) {
    var text = new StringBuilder(256);
    GetWindowText(hwnd, text, text.Capacity);
    return text.ToString();
  }
  static object List(string[] names) {
    if (selected != null || names == null || names.Length == 0) throw new Exception();
    candidates.Clear();
    var result = new List<object>();
    // Resolve the permitted names once. No caption is requested from unrelated applications.
    var permitted = new HashSet<int>();
    foreach (var name in names) foreach (var process in Process.GetProcessesByName(name)) {
      using (process) permitted.Add(process.Id);
    }
    EnumWindows(delegate(IntPtr hwnd, IntPtr ignored) {
      try {
        int pid;
        if (IsWindowVisible(hwnd) && !IsIconic(hwnd) && IsWindowEnabled(hwnd) &&
            GetWindowThreadProcessId(hwnd, out pid) != 0 && permitted.Contains(pid)) {
          using (var process = Process.GetProcessById(pid)) {
            if (!names.Contains(process.ProcessName, StringComparer.OrdinalIgnoreCase)) return true;
            var title = Caption(hwnd);
            if (String.IsNullOrWhiteSpace(title) || Sensitive.IsMatch(title)) return true;
            var target = new Target { window=hwnd, pid=pid, started=process.StartTime.ToUniversalTime().Ticks,
              name=process.ProcessName, caption=title };
            var token = Guid.NewGuid().ToString("N");
            candidates.Add(token, target);
            result.Add(new { token, label=target.name + " · " + title });
          }
        }
      } catch { /* A window can disappear during enumeration. */ }
      return result.Count < 40;
    }, IntPtr.Zero);
    return result;
  }
  static void Require(bool ok) { if (!ok) throw new Exception(); }
  static string Normalize(string value) { return (value ?? "").Replace("\r\n", "\n").Replace("\r", "\n"); }
  static bool Supports(IElement element, int property) {
    return Object.Equals(element.GetCachedPropertyValue(property), true);
  }
  static string Position(IScroll scroll) {
    return String.Join(" ", new [] {
      scroll.Vertical == 0 ? "" : "纵向" + Math.Round(scroll.Y, 2) + "%",
      scroll.Horizontal == 0 ? "" : "横向" + Math.Round(scroll.X, 2) + "%"
    }).Trim();
  }
  static void Add(Frame frame, IElement el, string type, string name, string value, double[] rect, string[] choices) {
    if (frame.fields.Count >= 48 || frame.budget < name.Length + value.Length) return;
    frame.budget -= name.Length + value.Length;
    var identity = Identity(el);
    frame.fields.Add(new Field { id=frame.fields.Count+1, name=name, type=type, value=value, rect=rect, choices=choices });
    frame.elements.Add(el);
    frame.identities.Add(identity);
  }
  static void Describe(Frame frame, IElement el, bool root) {
    if (el.CachedProcessId != selected.pid || el.CachedIsPassword != 0 || el.CachedIsEnabled == 0 ||
        el.CachedIsOffscreen != 0) return;
    int role = el.CachedControlType;
    var r = el.CachedBounds;
    var bounds = frame.bounds;
    if (r.right <= r.left || r.bottom <= r.top || r.left >= bounds.right || r.top >= bounds.bottom ||
        r.right <= bounds.left || r.bottom <= bounds.top) return;
    string name = root ? "主窗口" : (el.CachedName ?? "").Trim();
    string automation = el.CachedAutomationId ?? "";
    if (Sensitive.IsMatch(name) || Sensitive.IsMatch(automation)) return;
    if (name.Length == 0) name = automation.Trim();
    if (name.Length > 100) return;
    double w = bounds.right - bounds.left, h = bounds.bottom - bounds.top;
    var rect = new double[] { (r.left-bounds.left)/w, (r.top-bounds.top)/h, (r.right-r.left)/w, (r.bottom-r.top)/h };
    if (Supports(el, 30034)) {
      var scroll = el.GetCurrentPattern(10004) as IScroll;
      if (scroll != null && (scroll.Vertical != 0 || scroll.Horizontal != 0)) {
        var directions = new List<string>();
        if (scroll.Vertical != 0) directions.AddRange(new [] {"向下","向上","到底部","到顶部"});
        if (scroll.Horizontal != 0) directions.AddRange(new [] {"向右","向左"});
        Add(frame, el, "scroll", name.Length == 0 ? "滚动区域" : name + " · 滚动", Position(scroll), rect, directions.ToArray());
      }
    }
    if (root) return;
    if (role == 50004 || role == 50030) {
      var pattern = el.GetCurrentPattern(10002) as IValue;
      string value = pattern == null ? "" : Normalize(pattern.Value);
      if (value.Length > 2000) return;
      if (name.Length == 0) name = "文本框 " + (frame.fields.Count + 1);
      var type = pattern == null || pattern.ReadOnly != 0 ? "read" :
        (role == 50030 || value.Contains("\n") ? "multiline" : "text");
      Add(frame, el, type, name, value, rect, null);
      return;
    }
    if (name.Length == 0) return;
    // Window chrome, menu activation and file pickers are not safe generic buttons.
    if (role == 50000 && (Regex.IsMatch(automation, @"^(Close|Minimize|Maximize|Restore|SystemMenu|TitleBar)$", RegexOptions.IgnoreCase)
      || Regex.IsMatch(name, @"^(关闭|最大化|最小化|还原|Close|Minimize|Maximize|Restore)$", RegexOptions.IgnoreCase))) return;
    bool described = false;
    if (Supports(el, 30041)) {
      var toggle = el.GetCurrentPattern(10015) as IToggle;
      if (toggle != null && toggle.State < 2) {
        Add(frame, el, "check", name, toggle.State == 1 ? "是" : "否", rect, new [] {"是", "否"});
        described = true;
      }
    }
    if (!described && Supports(el, 30036) && (role == 50007 || role == 50013 || role == 50019 || role == 50024 || role == 50029)) {
      var choice = el.GetCurrentPattern(10010) as ISelectionItem;
      if (choice != null) {
        Add(frame, el, "choice", name, choice.Selected != 0 ? "选中" : "未选中", rect, new [] {"选中"});
        described = true;
      }
    }
    if ((role == 50024 || role == 50026) && Supports(el, 30028)) {
      var exp = el.GetCurrentPattern(10005) as IExpand;
      if (exp != null && (exp.State == 0 || exp.State == 1)) {
        Add(frame, el, "expand", name, exp.State == 0 ? "折叠" : "展开", rect, new [] {"展开","折叠"});
        described = true;
      }
    }
    if (!described && (role == 50000 || role == 50005 || role == 50031 || role == 50034) && Supports(el, 30031)) {
      Add(frame, el, "button", name, "", rect, new [] { "点击" });
      described = true;
    }
    if (!described && (role == 50000 || role == 50002 || role == 50003 || role == 50013 ||
        role == 50019 || role == 50007 || role == 50011 || role == 50005))
      Add(frame, el, "read", name, "", rect, null);
  }
  static Frame Snapshot() {
    Require(selected != null && selected.Valid() && api.AutoSetFocus == 0);
    var root = api.ElementFromHandle(selected.window);
    Require(root.ProcessId == selected.pid);
    var bounds = root.Bounds;
    Require(bounds.right > bounds.left && bounds.bottom > bounds.top);
    var frame = new Frame { bounds=bounds };
    // Retrieve the supported patterns with the structural cache. Only read text from eligible fields.
    cache = api.CreateCacheRequest();
    foreach (int property in new [] {30000,30001,30002,30003,30005,30010,30011,30019,30022,30028,30031,30034,30036,30041})
      cache.AddProperty(property);
    Describe(frame, root.BuildUpdatedCache(cache), true);
    var nodes = root.FindAllBuildCache(4, api.CreateTrueCondition(), cache);
    int count = Math.Min(nodes.Length, 720);
    for (int i = 0; i < count && frame.fields.Count < 48; i++) {
      try { Describe(frame, nodes.GetElement(i), false); }
      catch (COMException) { /* Transient and unsupported provider nodes are never actionable. */ }
    }
    Require(frame.fields.Count != 0 && selected.Valid());
    frame.key = String.Join(".", root.GetRuntimeId()) + "|" + String.Join("|",frame.identities);
    return frame;
  }
  static string Identity(IElement el) {
    return Json.Serialize(new object[] { String.Join(".", el.GetRuntimeId()), el.CachedControlType,
      el.CachedAutomationId, el.CachedName, el.CachedBounds });
  }
  static IElement Verify(Frame frame, int id) {
    Require(selected.Valid() && api.AutoSetFocus == 0 && frame != null);
    var el = frame.elements[id-1].BuildUpdatedCache(cache);
    Require(el.CachedProcessId == selected.pid && el.CachedIsEnabled != 0 && el.CachedIsOffscreen == 0 &&
      el.CachedIsPassword == 0 && Identity(el) == frame.identities[id-1]);
    Require(api.ElementFromHandle(selected.window).Bounds.Equals(frame.bounds));
    return el;
  }
  static void Guard(IntPtr front, IntPtr focus) {
    Require(GetForegroundWindow() == front && KeyboardOwner(front) == focus);
  }
  static void Dispatch(Request req, IElement el, IntPtr front, IntPtr focus, Action send) {
    Require(front != IntPtr.Zero && front != selected.window && el.HasKeyboardFocus == 0 && el.IsPassword == 0 &&
      el.ProcessId == selected.pid && el.IsEnabled != 0 && api.AutoSetFocus == 0);
    Guard(front, focus);
    Require(selected.Valid() && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() < req.deadline && GetForegroundWindow() == front);
    submitted = true;
    send();
    Guard(front, focus);
  }
  static void ReadBack(IntPtr front, IntPtr focus, Func<bool> done) {
    var watch = Stopwatch.StartNew();
    do {
      Guard(front, focus);
      if (done()) return;
      System.Threading.Thread.Sleep(12);
    } while (watch.ElapsedMilliseconds < 480);
    throw new Exception();
  }
  static Frame Perform(Frame frame, Request req) {
    var field = frame.fields[req.id-1];
    Require(field.id == req.id && req.type == field.type && field.type != "read");
    var el = Verify(frame, req.id);
    var front = GetForegroundWindow();
    Require(front != IntPtr.Zero && front != selected.window);
    var focus = KeyboardOwner(front);
    string desired = req.value;
    if (field.type == "text" || field.type == "multiline") {
      var text = el.GetCurrentPattern(10002) as IValue;
      Require(text != null && text.ReadOnly == 0 && Normalize(text.Value) == field.value);
      Dispatch(req, el, front, focus, () => text.SetValue(desired.Replace("\n", "\r\n")));
      ReadBack(front, focus, () => Normalize(text.Value) == desired);
      var after = Verify(frame, req.id);
      var actual = after.GetCurrentPattern(10002) as IValue;
      Require(actual != null && after.HasKeyboardFocus == 0 && Normalize(actual.Value) == desired);
      field.value = desired;
      frame.effect = "verified";
      Guard(front, focus);
      return frame;
    }
    Require(field.choices != null && field.choices.Contains(desired) && desired != field.value);
    if (field.type == "scroll") {
      var scroll = el.GetCurrentPattern(10004) as IScroll;
      Require(scroll != null && Position(scroll) == field.value);
      bool vertical = desired != "向左" && desired != "向右";
      Require(vertical ? scroll.Vertical != 0 : scroll.Horizontal != 0);
      double old = vertical ? scroll.Y : scroll.X;
      double size = vertical ? scroll.Height : scroll.Width;
      double delta = Math.Max(1.0, 85.0 * size / Math.Max(1.0,100-size));
      double next = desired == "到顶部" ? 0 : desired == "到底部" ? 100 :
        Math.Max(0, Math.Min(100, old + (desired == "向下" || desired == "向右" ? delta : -delta)));
      Require(old >= 0 && next != old);
      Dispatch(req, el, front, focus, () => scroll.SetScrollPercent(vertical ? -1 : next, vertical ? next : -1));
      ReadBack(front, focus, () => {
        double position = vertical ? scroll.Y : scroll.X;
        return position >= 0 && (next > old ? position > old : position < old);
      });
    } else if (field.type == "button") {
      var button = el.GetCurrentPattern(10000) as IInvoke;
      Require(button != null && desired == "点击");
      Dispatch(req, el, front, focus, button.Invoke);
      // Invoke can finish before the application handles the event.
      System.Threading.Thread.Sleep(35);
    } else if (field.type == "check") {
      var toggle = el.GetCurrentPattern(10015) as IToggle;
      Require(toggle != null && toggle.State == (field.value == "是" ? 1 : 0));
      Dispatch(req, el, front, focus, toggle.Toggle);
      ReadBack(front, focus, () => toggle.State == (desired == "是" ? 1 : 0));
    } else if (field.type == "choice") {
      var choice = el.GetCurrentPattern(10010) as ISelectionItem;
      Require(choice != null && choice.Selected == 0);
      Dispatch(req, el, front, focus, choice.Select);
      ReadBack(front, focus, () => choice.Selected != 0);
    } else if (field.type == "expand") {
      var exp = el.GetCurrentPattern(10005) as IExpand;
      Require(exp != null && exp.State == (field.value == "展开" ? 1 : 0));
      Dispatch(req, el, front, focus, () => { if (desired == "展开") exp.Expand(); else exp.Collapse(); });
      ReadBack(front, focus, () => exp.State == (desired == "展开" ? 1 : 0));
    } else throw new Exception();
    Guard(front, focus);
    var result = Snapshot();
    Guard(front, focus);
    result.effect = field.type == "button" ? "dispatched" : "verified";
    return result;
  }
  static object Handle(Request req) {
    if (req.op == "list") return List(req.apps);
    if (req.op == "select") {
      Require(selected == null && candidates.ContainsKey(req.token));
      selected = candidates[req.token];
      candidates.Clear();
      Require(selected.Valid());
      api = (IAutomation2)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("e22ad333-b25f-460c-83d0-0581107395c9")));
      api.AutoSetFocus = 0;
      api.ConnectionTimeout = 900;
      api.TransactionTimeout = 1100;
      Require(api.AutoSetFocus == 0);
      return true;
    }
    if (req.op == "read") return previous = Snapshot();
    Require(req.op == "write" && previous != null && req.value != null && req.value.Length <= 2000);
    var frame = previous;
    previous = null;
    return previous = Perform(frame, req);
  }
  [MTAThread]
  public static int Main() {
    if (!Console.IsInputRedirected || !Console.IsOutputRedirected || IntPtr.Size != 8) return 2;
    Console.InputEncoding = new UTF8Encoding(false);
    Console.OutputEncoding = new UTF8Encoding(false);
    string line;
    while ((line = Console.ReadLine()) != null) {
      submitted=false;
      try { Console.WriteLine(Json.Serialize(new { result=Handle(Json.Deserialize<Request>(line)) })); }
      catch { previous=null; Console.WriteLine(Json.Serialize(new { error=true, submitted })); }
    }
    return 0;
  }
}
`
