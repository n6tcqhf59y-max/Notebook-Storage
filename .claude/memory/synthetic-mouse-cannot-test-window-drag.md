---
name: synthetic-mouse-cannot-test-window-drag
description: ★合成鼠标事件驱动不了 Chromium 的窗口拖动，用它测「拖标题栏」只会得到假失败——别据此改代码
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 90b6fbd3-315d-4e5b-bfbc-3bbdee5b4baa
  modified: 2026-08-11T04:23:25.744Z
---

用 `mouse_event` / `SetCursorPos` 合成的鼠标序列**无法驱动 Chromium 的窗口拖动**（`-webkit-app-region: drag`）。测出来窗口纹丝不动，但那是测法无效，不是功能坏了。CDP 的 `Input.dispatchMouseEvent` 同样不行——它只进 DOM，到不了窗口管理那一层。

**Why**：这条是被一次真实的返工换来的。当时想验证「最大化状态下拖标题栏能否还原窗口」，合成拖拽显示"不还原"，于是判定 Electron 不支持，动手写了一套 `ReleaseCapture` + `WM_NCLBUTTONDOWN` 的接管方案（还踩了 PostMessage 不生效、改 SendMessage 也不生效两轮）。最后加了一组**对照实验**——把 `app-region: drag` 恢复回去测普通拖动——才发现连那个确定可用的功能也测不出位移，说明整套测法从头就没有效力。前面所有结论和基于它的改动全部作废。

顺带记一条同类的坑：`contextBridge.exposeInMainWorld` 暴露的对象是**只读**的。想给 `window.someAPI.method` 打猴子补丁当探针，赋值会静默失败，计数器永远是 0，于是又得到一个假失败。

**How to apply**：凡是涉及**原生窗口管理**的行为（拖动、贴边吸附、双击最大化、系统菜单），都归到"只能人工验"那一类，收尾时明确写出让用户怎么点、看什么现象，不要试图自动化。真要写自动化，**先跑对照组**：拿一个已知可用的同类操作跑一遍，跑不通就说明测法无效，此时的任何 FAIL 都不构成改代码的理由。判据很简单——一个测法如果连确定正常的东西都判成失败，它给出的失败就没有信息量。
