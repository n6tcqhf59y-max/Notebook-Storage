---
name: title-fonts
description: ★2026-09-28 起三个软件（Claude Code / 笔记收纳 / 文件管理器）顶部都不放标题字、整窗全透明 tint 0；之前的手写标题字体方案留档备查
metadata:
  type: project
---

**现状（2026-09-28 用户要求）：** Claude Code、笔记收纳（jot）、文件管理器（Nook）三个软件顶部**都不显示标题文字**，而且笔记收纳/文件管理器的整窗玻璃**恢复全透明**（glass.js `WIN.tint: 0`，跟 Claude Code 一样）。
之前为了区分三个窗口，jot 混深灰、Nook 混白（tint 0.62），用户明确不要了。

**Why:** 用户要三个软件观感统一成 Claude Code 那种干净的全透明玻璃。

**How to apply:**
- 别再为了"区分窗口"加底色或标题字，除非用户重新提。
- 软件名现在靠任务栏/exe 版本信息区分：笔记收纳、文件管理器、Claude Code。

**留档（用户若要把标题加回来）：** 当时挑定的字体是 jot/Nook 用辰宇落雁体 Thin（SIL OFL，github.com/Chenyu-otf/chenyuluoyan_thin，偏繁体字库，没有简体 笔/记/纳，所以写成「筆記收納」），Claude Code 用 Pristina 34px 字重 400。woff2 是 `pyftsubset --text=<标题> --flavor=woff2` 裁的子集，已随去标题一起删除，完整实现见 jot commit 0dc5bdc、Nook commit cbdbe8f。用户选字体习惯先在桌面看 7~8 张渲染样稿再定。
