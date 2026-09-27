---
name: dock-sidebar-reference
description: 用户说「学 Dock 那样」时的参照源——Dock（2026-09-27 改名 Claude Code）源码在 C:\projects-claude\claude code（只读），侧栏项目/对话行、新建弹窗的样式和动画位置
metadata:
  type: reference
---

用户说「学 dock 那个软件」= 跑着 Claude Code 的那个桌面外壳（前身 ClaudeZy，见 [[claudezy-glass-implementation]]）。源码：`C:\projects-claude\claude code\index.html`（2026-09-27 起，原 `C:\projects-claude\dock`）（单文件，1.4 万行）。**只读参考，不改它，也绝不结束它的进程**——当前对话就跑在它里面。

侧栏参照位置（2026-09-15 核对）：

| 要抄的东西 | Dock 里的位置 |
|---|---|
| 项目玻璃块 `.proj-row` + 鼠标光斑 `::before`/`tileDrift` | index.html 约 296–420 行 CSS |
| 对话细线列表 `.conv` + deal/undeal 关键帧 + `.conv-divide` 粗分隔线 | 约 420–740 行 CSS |
| 新建项目玻璃弹窗 `.pdlg` / `.pdlg-card` | 约 2926–2975 行 CSS，3377 行 HTML，6378 行 JS |
| `renderList` / `foldProject`（收起时最后一行先走）/ `dealProj` | 约 7030–7390 行 JS |

**How to apply**：jot 的文件夹 = Dock 的项目，jot 的文本行 = Dock 的对话行，2026-09-15 已按这套抄过一遍（renderer.js `buildFolderGroup`/`toggleFolder`/`openFolderDlg`）。用户再提「跟 Dock 一样」时先打开上面这几段对照，别凭印象做。
