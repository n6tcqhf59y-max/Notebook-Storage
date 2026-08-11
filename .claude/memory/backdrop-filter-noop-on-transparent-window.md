---
name: backdrop-filter-noop-on-transparent-window
description: ★Electron transparent:true 窗口里 backdrop-filter 完全空转，磨砂必须先自己截屏把桌面画进页面
metadata: 
  node_type: memory
  type: reference
  originSessionId: 90b6fbd3-315d-4e5b-bfbc-3bbdee5b4baa
  modified: 2026-08-11T04:22:50.223Z
---

`transparent: true` 的 Electron 窗口，其**背后的桌面根本不在 Chromium 的合成树里**，所以 CSS 的 `backdrop-filter: blur(...)` 没有任何东西可以模糊——它不是"效果弱"，是完全不生效，最终只剩下 `background` 那层半透明色，看起来像一块脏玻璃。

**Why**：backdrop-filter 的 backdrop 只包含同一个合成上下文里已经绘制的内容。窗口之外的像素归 DWM 管，Chromium 拿不到。text-manager 最初写了 `backdrop-filter: blur(24px)`，用户反馈"效果差一些"，根因就是这条——那 24px 一直是摆设。

**How to apply**：想要真磨砂，只有一条路——主进程 `desktopCapturer` 把桌面截下来，通过 IPC 送进渲染层画成一层背景（canvas 或 img），**之后** DOM 上的 `backdrop-filter` 才有东西可糊。这也正是 ClaudeZy 花几百行做截屏的唯一理由，见 [[claudezy-glass-implementation]]。截屏时必须用 `WDA_EXCLUDEFROMCAPTURE`（0x11）把自己排除，否则玻璃会折射自己的上一帧，每刷新一次套一层；Electron 自带的 `setContentProtection()` 用的是 `WDA_MONITOR`，那个会把窗口在截图里画成**纯黑**，等于给玻璃开个黑洞，所以只能用 koffi 直接调 user32 的 `SetWindowDisplayAffinity`。

另有一条容易踩的：`desktopCapturer` 的 `thumbnailSize` 是**上限而非精确值**（请求 4096×4096，1920×1080 的屏返回 4096×2304）。shader 采样用的纹理尺寸必须取 `thumbnail.getSize()` 的实际返回值，用 `display.size × scaleFactor` 算出来的那个数会对不上，整幅背景会歪。
