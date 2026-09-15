---
name: screenshot-cannot-capture-excluded-window
description: ★text-manager/ClaudeZy 这类窗口自设 WDA_EXCLUDEFROMCAPTURE，GDI 截图（PowerShell CopyFromScreen 等）拍到的永远是窗口后面的桌面，不是空白也不是报错——验证 UI 改动只能靠用户肉眼看
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 2cfed188-1f01-483d-a1a0-f432650f5e60
  modified: 2026-08-17T03:53:51.519Z
---

text-manager（以及同款玻璃实现的 ClaudeZy）主窗口调用了 `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`（text-manager: main.js:251，原因见 [[backdrop-filter-noop-on-transparent-window]]——自身截屏做磨砂时得先把自己从截图里摘掉，否则递归）。

**后果**：任何基于屏幕位图拷贝的截图手段——PowerShell `Graphics.CopyFromScreen`、大多数系统级截图工具——对着这个窗口的区域拍出来的，是**窗口后面的桌面**，不是黑屏、不是报错，看起来完全正常但内容是假的。曾经真实踩过：`SetForegroundWindow` 成功、`GetWindowRect` 拿到正确坐标、截图流程全程无异常，结果图里只有桌面小组件，窗口本体完全没出现。

**Why**：这是功能本身的设计（防止自身截屏递归），不是这次改动引入的 bug，排查前先确认是不是又在踩这同一个坑，别怀疑成窗口没渲染出来。

**How to apply**：以后要验证 text-manager 或 ClaudeZy 的 UI/动画改动，不要浪费时间走"启动 app → PowerShell 截图 → Read 图片"这条路，截图工具从物理上看不到这个窗口。改用：①读代码确认逻辑自洽（CSS 过渡时长、JS 状态机对应关系）+ 语法检查；②明确告诉用户改了什么、该怎么点着看，让用户肉眼验证。真要程序化验证，得走 DevTools Protocol 附加到该窗口的渲染进程读 DOM/执行 JS，而不是拍屏幕。
