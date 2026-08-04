---
name: vbs-launcher-hidden-window-bug
description: VBS 无控制台启动脚本用 windowStyle=0 会导致 Electron 主窗口永远不显示
metadata:
  type: project
---

`启动文本管理器.vbs` 用 `WshShell.Run(cmd, windowStyle, False)` 免控制台启动 electron.exe，`windowStyle` 必须传 `1`（SW_SHOWNORMAL），不能传 `0`（SW_HIDE）。

**现象**：传 0 时，双击脚本进程能正常起来（主进程 + gpu/utility/renderer 子进程都在），但 `BrowserWindow` 的原生窗口句柄一直是 0，用户看起来像是"点了没反应"。反复点击会不断堆积这种看不见的僵尸 electron.exe 进程。

**Why**：`0` 是给控制台程序隐藏黑框用的参数；electron.exe 本身没有控制台，`0` 会被系统继承为该进程主窗口的初始显示状态（Win32 `STARTUPINFO.wShowWindow`），导致 `BrowserWindow` 首次 show 被吞掉，窗口永不出现。实测把参数改成 `1` 后立刻能正常弹窗（[[gitee-push-shorthand]] 之前的提交 55d9c2f 已修复）。

**How to apply**：以后任何项目要写"双击无控制台启动 exe/electron"的 vbs/wsh 脚本，`Run` 的窗口样式参数一律用 `1`，不要照抄网上常见的 `0`（那是给 cmd/bat 用的套路，用在无控制台 GUI 程序上会埋这个坑）。
