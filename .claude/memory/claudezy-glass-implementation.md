---
name: claudezy-glass-implementation
description: ★ClaudeZy(现名 Claude Code，曾名 Dock) 源码在 C:\projects-claude\claude code；玻璃=截屏+WebGL折射，模块=CSS磨砂+autoDarken，两者不是一回事
metadata: 
  node_type: memory
  type: reference
  originSessionId: 90b6fbd3-315d-4e5b-bfbc-3bbdee5b4baa
  modified: 2026-08-11T04:24:43.462Z
---

用户常拿 ClaudeZy（跑着 Claude Code 的那个桌面外壳）的玻璃效果当参照。源码可直接读：`C:\projects-claude\claude code`（`main.js` / `index.html` / `preload.js`，非 asar 打包；2026-09-15 核对：外壳已改名 Dock；2026-09-27 又改名 Claude Code，文件夹从 `C:\projects-claude\dock` 挪到现路径，`C:\projects\claudezy` 和 `E:\projects\claudezy` 都已不存在；侧栏具体行号见 [[dock-sidebar-reference]]；下文引用的 index.html 行号是旧版的，已漂移）。**跨项目改动前跟用户确认，别在本项目会话里顺手改到别的仓库；绝不结束它的进程（那是用户正在用的窗口）。**

它的磨砂**不是** Windows 的 `backdrop-filter`/`acrylic`，而是自己截屏桌面再画进页面——原因见 [[backdrop-filter-noop-on-transparent-window]]。

**分成两层，抄的时候别混为一谈**（2026-08-11 用户当面纠正过一次）：

| 层 | 做法 | 参数 |
|---|---|---|
| 整窗玻璃 | WebGL fragment shader 采样截图纹理，SDF 圆角 + 边缘折射 + 色散 + 镜面高光 | `S = { refract:85, ca:0.35, blur:0, thick:40, radius:14, tint:0 }`（index.html:3317）|
| 模块面板 | **普通 CSS 磨砂**，糊的是 canvas 上已画好的背景 | `backdrop-filter: blur(26px) saturate(1.3)` + `inset 0 1px 0 rgba(255,255,255,.14)` + `inset 0 0 0 1px rgba(255,255,255,.05)`（`.pane`，index.html:55）|

**整窗那层 `blur: 0`** —— 背景保持像素级清晰，只做折射。用户明确要求过"背景不要模糊，模糊只在模块里做"。

shader 里还有一套 `uCards` 折射卡片（`CARD_GLASS = { radius:16, thick:16, refract:26, blur:7, tint:0.10 }`），那是给 lab 里的小卡片用的。**模块不要走它**——大面积用会在四周形成一圈鼓起来的"气泡边"，用户看一眼就否了。

**autoDarken**（index.html:3648）：背景越亮，把模块的 `background-color` alpha 调得越高，否则窗口挪到白色网页上浅色正文直接消失。核心是 `a = base_a + t * boost`，`t = clamp((L - 0.35) / 0.65)`，L 是该模块矩形底下那块的 Rec.709 平均亮度（在 160×90 的小采样画布上量）。EMA 系数 0.15 + 死区 0.012，用来滤掉输入法候选框这类一闪而过的东西。各模块参数：侧栏 `rgba(12,14,20,.30) boost .42`，主面板 `rgba(10,12,18,.22) boost .44`，气泡 `.55/.30`，右键菜单 `.72/.20`。窗口按钮不调底色而是**硬翻转描边墨色**（阈值 0.62 变深 / 0.50 变回，带迟滞防抖动）。

**How to apply**：想抄"通透"，`transparent:true` + `backgroundColor:'#00000000'` 几行就够。想抄"磨砂"，得连截屏调度一起搬（触发时机、节流、`WDA_EXCLUDEFROMCAPTURE` 排除自身、多屏按 display_id 匹配）。但**不要照抄它的 frame:false 和手写窗管**，那会引入跟不上系统缩放的毛病，见 [[transparent-window-must-keep-dpi-scaling]]——那条里还记了它 geometry handler 的一个真 bug。
