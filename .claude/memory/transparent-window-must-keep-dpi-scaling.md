---
name: transparent-window-must-keep-dpi-scaling
description: ★做透明窗口必须保住跟随 Windows 显示缩放，禁止手写像素级窗管；本机是 1x+2x 混合 DPI，照抄 ClaudeZy 的换算必歪
metadata: 
  node_type: memory
  type: project
  originSessionId: 90b6fbd3-315d-4e5b-bfbc-3bbdee5b4baa
  modified: 2026-08-11T04:24:03.327Z
---

text-manager 做玻璃/透明窗口效果时，有一条用户明确提出的硬约束：**不能破坏"自动适应 Windows 显示缩放"的行为**。用户是拿 ClaudeZy 做反面参照提的——ClaudeZy 调整窗口比例时跟不上系统缩放，用户特意指出本项目现在能跟上，不想改坏。

**Why**：`transparent: true` 配 `frame: false` 会让 Windows 收回原生窗口管理（缩放手柄、贴边分屏、最大化），必须自己重写；ClaudeZy 就是这么做的（见 [[claudezy-glass-implementation]]），而这套手写的物理像素逻辑正是它跟不上 DPI 缩放的根源。

**How to apply**：用 `titleBarStyle: 'hidden'`（只摘标题栏，窗口边框和 DPI 仍归系统管）而不是 `frame: false`。拖拽栏用 `-webkit-app-region: drag` 交给系统，绝不用 JS 去算窗口的物理尺寸来定位或缩放。

**2026-08-11 实测补充**（这些是量出来的，不是推断）：

- `titleBarStyle:'hidden'` + `transparent:true` 下，**原生最大化完全正常**：`win.maximize()` 后 `isMaximized()` 为真、bounds 精确等于 workArea、maximize/unmaximize 事件都触发。ClaudeZy 手写 `setMaximized` 的理由（frameless 下最大化会溢出工作区）在这个模式下**不存在**，不要跟着抄。
- **本机是混合 DPI**：内置屏 TL140ADXP26 = 1440×900 DIP / **scale 2** / 物理 2880×1800；外接屏 T24a-20（主屏）= 1920×1080 / scale 1。任何"按主屏算缩放"的代码在这台机器上一定出错。
- ClaudeZy 的 `geometry` handler 有个真 bug：它用 `screen.getPrimaryDisplay()` 算 scaleFactor 和屏幕尺寸，截图却按**窗口所在屏**截。混合 DPI 下两者对不上，这就是它玻璃采歪的直接原因。本项目统一按 `screen.getDisplayNearestPoint(窗口中心)` 算，并且窗口位置取**相对该屏原点**的物理偏移（`(b.x - d.bounds.x) * scaleFactor`），不是全局 DIP 直接乘缩放。
- 窗口跨屏时 Windows 发 WM_DPICHANGED，Electron 会按新屏缩放**自动把窗口物理尺寸翻倍**（1400×900 → 2800×1800），视觉大小不变。这是正确行为，说明缩放自适应活着；**绝不能用物理像素去 setBounds**，那会跟这套机制打架。
