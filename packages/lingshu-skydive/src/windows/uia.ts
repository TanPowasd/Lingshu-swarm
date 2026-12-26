// Stable IUnknown vtable order from the Windows SDK UIAutomationClient.h, x64.
// Unused entries are deliberately left without callable signatures. No input injection API is imported.
export const uia = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

[ComImport, Guid("34723aff-0c9d-49d0-9896-7ab52df8cd8a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAutomation2 {
  void S0(); void S1(); void S2();
  IElement ElementFromHandle(IntPtr window);
  void S4(); void S5(); void S6(); void S7(); void S8(); void S9(); void S10(); void S11();
  void S12(); void S13(); void S14(); void S15(); void S16(); ICache CreateCacheRequest();
  ICondition CreateTrueCondition();
  void S19(); void S20(); void S21(); void S22(); void S23(); void S24(); void S25(); void S26();
  void S27(); void S28(); void S29(); void S30(); void S31(); void S32(); void S33(); void S34();
  void S35(); void S36(); void S37(); void S38(); void S39(); void S40(); void S41(); void S42();
  void S43(); void S44(); void S45(); void S46(); void S47(); void S48(); void S49(); void S50();
  void S51(); void S52(); void S53(); void S54();
  int AutoSetFocus { get; set; }
  uint ConnectionTimeout { get; set; }
  uint TransactionTimeout { get; set; }
}
[StructLayout(LayoutKind.Sequential)]
struct Rect { public int left, top, right, bottom; }
[ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICondition {}
[ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICache { void AddProperty(int property); }
[ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IElement {
  void S0();
  [return: MarshalAs(UnmanagedType.SafeArray, SafeArraySubType=VarEnum.VT_I4)] int[] GetRuntimeId();
  void S2();
  void S3(); void S4();
  IElements FindAllBuildCache(int scope, ICondition condition, ICache cache);
  IElement BuildUpdatedCache(ICache cache);
  void S7(); void S8();
  [return:MarshalAs(UnmanagedType.Struct)] object GetCachedPropertyValue(int property);
  void S10(); void S11(); void S12();
  [return:MarshalAs(UnmanagedType.IUnknown)] object GetCurrentPattern(int patternId);
  void S14(); void S15(); void S16();
  int ProcessId { get; }
  int ControlType { get; }
  void S19();
  string Name { [return:MarshalAs(UnmanagedType.BStr)] get; }
  void S21(); void S22();
  int HasKeyboardFocus { get; }
  void S24();
  int IsEnabled { get; }
  string AutomationId { [return:MarshalAs(UnmanagedType.BStr)] get; }
  void S27(); void S28(); void S29(); void S30(); void S31();
  int IsPassword { get; }
  void S33(); void S34();
  int IsOffscreen { get; }
  void S36(); void S37(); void S38(); void S39();
  Rect Bounds { get; }
  void S41(); void S42(); void S43(); void S44(); void S45(); void S46(); void S47(); void S48();
  int CachedProcessId { get; }
  int CachedControlType { get; }
  void S51();
  string CachedName { [return:MarshalAs(UnmanagedType.BStr)] get; }
  void S53(); void S54(); void S55(); void S56();
  int CachedIsEnabled { get; }
  string CachedAutomationId { [return:MarshalAs(UnmanagedType.BStr)] get; }
  void S59(); void S60(); void S61(); void S62(); void S63();
  int CachedIsPassword { get; }
  void S65(); void S66();
  int CachedIsOffscreen { get; }
  void S68(); void S69(); void S70(); void S71();
  Rect CachedBounds { get; }
}
[ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IElements {
  int Length { get; }
  IElement GetElement(int index);
}
[ComImport, Guid("a94cd8b1-0844-4cd6-9d2d-640537ab39e9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IValue {
  void SetValue([MarshalAs(UnmanagedType.BStr)] string text);
  string Value { [return:MarshalAs(UnmanagedType.BStr)] get; }
  int ReadOnly { get; }
}
[ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IInvoke { void Invoke(); }
[ComImport, Guid("94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IToggle { void Toggle(); int State { get; } }
[ComImport, Guid("a8efa66a-0fda-421a-9194-38021f3578ea"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISelectionItem {
  void Select();
  void S1(); void S2();
  int Selected { get; }
}
[ComImport, Guid("619be086-1f4e-4ee4-bafa-210128738730"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IExpand { void Expand(); void Collapse(); int State { get; } }
[ComImport, Guid("88f4d42a-e881-459d-a77c-73bbbb7e02dc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IScroll {
  void Scroll(int horizontal, int vertical);
  void SetScrollPercent(double horizontal, double vertical);
  double X { get; }
  double Y { get; }
  double Width { get; }
  double Height { get; }
  int Horizontal { get; }
  int Vertical { get; }
}
`
