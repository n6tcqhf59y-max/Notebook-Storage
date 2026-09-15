---
name: ui-features-need-motion
description: "★做新界面功能/交互时默认带动效，别只实现瞬间跳变的静态版本——参照 [[claudezy-glass-implementation]] 里的过渡手法"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 2cfed188-1f01-483d-a1a0-f432650f5e60
  modified: 2026-08-17T03:54:12.404Z
---

用户明确要求：以后在 text-manager（或同类项目）里做新功能、新交互，默认就要考虑动态效果，不是等用户抱怨"没有动画"才补。2026-08-17 的例子：拽动条单击折叠/展开侧栏一开始做成了 `display:none` 硬切，用户直接对照 ClaudeZy 的 Dock 提出要有展开收纳的过渡动画。

**Why**：用户拿 ClaudeZy（同一个人的另一个项目，见 [[claudezy-glass-implementation]]）当界面动效的参照系，那边的折叠/拖动/淡入淡出已经是验证过的体验基准，新项目复现同类交互时应该主动对齐这个水准，而不是先做能用的再等反馈。

**How to apply**：
- 涉及尺寸变化的折叠/展开（侧栏宽度、面板收纳）：给会变化的 CSS 属性（`width`/`height`/`left`/`right`）加 `transition`，别用 `display:none` 硬切——那样过渡没有起止值可插值。
- 真拖动（鼠标跟手）要去掉过渡（否则跟手会慢半拍），只有"单击触发的状态切换"才走缓动；两者用不同的 body class 区分（ClaudeZy 用 `dragging` vs `splitting`，text-manager 现在也照抄了这套）。
- 尺寸变化过程中如果两侧内容会跟着重排（文字换行、被压缩），要在动效开始的瞬间把内容 `opacity` 直接切到 0（用一个很短的过渡如 .08s，不是真的"跳变但没过渡"），等动效跑完再让它慢慢淡回来（.4~.6s）——不这样做，重排中的文字会"抖"，比完全没动画还难看。
