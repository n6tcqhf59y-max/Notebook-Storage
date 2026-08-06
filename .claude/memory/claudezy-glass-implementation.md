---
name: claudezy-glass-implementation
description: ClaudeZy 源码在 E:\projects\claudezy，其毛玻璃是截屏桌面再模糊，不是系统材质
metadata:
  type: reference
---

用户常拿 ClaudeZy（就是跑着 Claude Code 的那个桌面外壳）的玻璃效果当参照。它的源码可直接读：`E:\projects\claudezy`（`main.js` / `index.html` / `preload.js`，非 asar 打包）。

窗口配置在 `main.js` 的 `createWindow()`：

```js
frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false
```

**关键**：它的磨砂感**不是** Windows 的 `backgroundMaterial: 'acrylic'`，而是自己截屏桌面、把图片在页面里模糊后当背景——所以 `main.js` 里有一大套 `requestSnapshot` 触发时机、窗口捕获排除（`applyAffinity` / WDA_NONE）、以及手写的 resize 手柄、贴边分屏、最大化逻辑。

**How to apply**：想抄它的"通透"，只需要那 4 个 `BrowserWindow` 选项，几行就够；想抄它的"磨砂"，得连截屏刷新那套一起搬，代价是几百行加持续的重绘开销。而且照搬 `frame: false` 会连带引入它跟不上系统缩放的毛病，见 [[transparent-window-must-keep-dpi-scaling]]。只读参考，绝不修改这个目录，也绝不结束它的进程。
