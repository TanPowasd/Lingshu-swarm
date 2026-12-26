# 后台操作与焦点实验

[打开离线演练](index.html) · [Windows 样本数据](sample.json) · [上层交互原型](../index.html)

实验回答两个可分开测的问题。更新另一个窗口会不会破坏编辑器的输入状态？从发出已确定的操作到回读效果需要多久？所有测试都使用合成数据，不访问个人浏览器配置、工作文档或真实 DSH 会话。这里没有安装包，也不提供操控任意程序的入口。

## 先自己试

在离线演练的便笺里输入内容。右侧示例会填标题、改图表、滚动列表并核对草稿。试试选中一段文字、使用输入法或中途按 Esc。离开编辑区会暂停。演练使用网页内预设步骤，特意留出观察时间。页面不会读取便笺的值，也不会访问麦克风、剪贴板或桌面。下方数据来自独立测试程序。

## Windows 原生对照

需要 Windows x64、.NET 10 桌面 SDK、Windows .NET Framework SDK 中的 x64 TlbImp.exe。运行目录为本文件所在目录。

```powershell
.\windows\run.ps1 -Repeat 3 -IncludeFocusControl
```

[构建脚本](windows/run.ps1) 从本机系统类型库生成互操作引用，放入忽略提交的 `obj/`。运行 [测试程序](windows/Program.cs) 时，一个进程创建私有、非输入的 Windows 桌面，并在上面显示两扇 WinForms 测试窗口。另一个进程通过专用管道获得这几个测试控件的句柄，逐次校验测试桌面和窗口所属进程。测试未请求切换可见桌面的权限。不能建立测试桌面时立即停止。

- 默认仅执行关闭自动聚焦的测试。`-IncludeFocusControl` 在同一类隔离环境中再测打开自动聚焦的对照。每个场景使用独立的测试进程和新窗口。测试客户端的 `AutoSetFocus` 不会改写系统设置。
- 控件操作分别使用 `InvokePattern.Invoke`、`ValuePattern.SetValue` 和 `ScrollPattern.SetScrollPercent`。滚动只改变被测列表的纵向滚动百分比。执行后核对计数、字段新值或滚动位置。滚动允许 8 个百分点误差，以容纳离散行高。
- 编辑器和被测窗口处于相同的应用线程，编辑器遮挡被测窗口。每步向模拟便笺追加测试字符并核对焦点、文本和插入位置。控件触发失焦或后台窗口激活时中止该组，不把失败操作计入速度样本。
- 分析表采用 3 轮各自 p50 或 p95 的中位数。每轮每类预热 5 次，之后按 ABBA 交错各计时 100 次。A 每次重新从固定句柄解析控件。B 复用对象。两者都校验目标并重新读取结果。定位时间不包括全树搜索、模型理解或用户确认。

## 独立浏览器

需要 Python 和 Playwright。Windows 自动寻找已安装的 Edge。其他系统或传入 `--browser chromium` 时使用 Playwright 配套 Chromium。两端对比请固定浏览器及 Playwright 版本。

```sh
python verify_demo.py
python browser_probe.py --rounds 50 --control
python browser_probe.py --rounds 50 --control --browser chromium
```

[页面检查](verify_demo.py) 使用离线无头浏览器、虚拟时钟与合成输入，核验六种宽度、选区、暂停、恢复、停止、中文组合输入和样本表格。[浏览器测速](browser_probe.py) 使用真实单调时钟，创建两个隔离的浏览器上下文。一个编辑合成文本，另一个点击上层模拟周报的四个步骤。每次回读图表、阶段和草稿状态，再检查编辑器内容、焦点和光标。`--control` 在每个动作后增加相近长度的空闲对照。页面状态回读不包含屏幕实际显示该帧的时间。

系统观察只统计鼠标位置、前台窗口、剪贴板序号的变化次数，无法识别变化的来源。不同于测试编辑器的事件检查，采样无法排除瞬时变化。原生和浏览器两套测法的工作量不同，不宜用两组毫秒数直接比较平台速度。

## 结论边界

在固定控件的实验中，关闭自动聚焦后，三类操作合计 1,800 次计时回读正确且编辑器失焦 0 次。开启自动聚焦的 9 组对照均在第一次动作后失焦。目标程序仍可能自行抢焦点，所以真实应用必须逐项验证。没有实际 Mac 或真实模型的端到端对照结果。

[Microsoft 关于 UIA 自动聚焦的说明](https://learn.microsoft.com/en-us/windows/win32/api/uiautomationclient/nf-uiautomationclient-iuiautomation2-put_autosetfocus) · [DSH Windows CUA 交互与限制](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/computer-use/cua-windows/README.zh.md) · [Playwright 浏览器环境隔离](https://playwright.dev/docs/browser-contexts)
