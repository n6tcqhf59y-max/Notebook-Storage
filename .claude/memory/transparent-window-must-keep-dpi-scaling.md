---
name: transparent-window-must-keep-dpi-scaling
description: 做透明窗口时必须保住跟随 Windows 显示缩放的能力，禁止手写像素级窗口管理
metadata:
  type: project
---

text-manager 做玻璃/透明窗口效果时，有一条用户明确提出的硬约束：**不能破坏"自动适应 Windows 系统显示缩放"的行为**。用户是拿 ClaudeZy 做反面参照提的——ClaudeZy 调整窗口比例时跟不上系统缩放，用户特意指出本项目现在能跟上，不想改坏。

**Why**：`transparent: true` 配 `frame: false` 会让 Windows 收回原生窗口管理（缩放手柄、贴边分屏、最大化），必须自己重写；ClaudeZy 就是这么做的（见 [[claudezy-glass-implementation]]），而这套手写的物理像素逻辑正是它跟不上 DPI 缩放的根源。Electron 默认走 Per-Monitor V2 DPI 感知，只要不绕开 Chromium 自己算像素，缩放自适应是白送的。

**How to apply**：用 `titleBarStyle: 'hidden'`（只摘标题栏，窗口边框和 DPI 仍归系统管）而不是 `frame: false`。自定义拖拽栏/按钮一律用 CSS 相对单位加 `-webkit-app-region: drag`，绝不用 JS 去读或算窗口的物理尺寸来定位、缩放。任何要引入手写 resize/snap 的方案，先跟用户确认这条约束还成不成立。
