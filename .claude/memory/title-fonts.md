---
name: title-fonts
description: jot / Nook / Claude Code(原Dock) 三个软件顶部标题文字用的字体（用户 2026-09-27 亲自挑定）、字体来源、裁剪方式、缺字问题
metadata:
  type: project
---

三个软件顶部居中都有一行白色标题字，字体是用户从桌面样稿里逐个挑的，别擅自换回"端正"的字体。

| 软件 | 文字 | 字体 | 位置 |
|---|---|---|---|
| jot | **筆記收納**（繁体，见下） | **辰宇落雁体 Thin**（ChenYuluoyan 2.0 Thin，SIL OFL，github.com/Chenyu-otf/chenyuluoyan_thin） | index.html `.titlebar-text` + `@font-face "ChenYuluoyan Title"`，28px |
| Nook | 文件管理器 | 辰宇落雁体 Thin，样式与 jot 完全一致 | `C:\projects-claude\Nook\index.html` `.titlebar-text`，同上 |
| Claude Code（原 Dock） | Claude Code | **Pristina**（Windows 自带） | `C:\projects-claude\claude code\index.html` `.drag-text`，34px，字重 400 |

jot 标题原本是"文本管理器"，2026-09-27 用户要求改成"笔记收纳"。

**Why:** 用户要"细长、稍微潦草"的手写感。本机装的中文字体（楷体、华文行楷、方正舒体、仿宋等）全被否决，才去下载开源手写字体；Pristina 没有汉字，不能给 jot/Nook 用。

**How to apply:**
- ★**辰宇落雁体是偏繁体字库**：没有简体的 笔/记/纳，连 讠、纟 偏旁都没有（拼不出来）。用户选了保持字体、改写繁体「筆記收納」，而不是简体混排别的字体。以后改标题文字，先用 fontTools 查 cmap 看每个字在不在，缺字就先跟用户说，别悄悄让它退回楷体。
- 字体文件 `fonts/ChenYuluoyan-Thin-title.woff2`（jot 和 Nook 各一份）是用 `uv run --with fonttools --with brotli pyftsubset <原ttf> --text="<标题>" --flavor=woff2` 裁过的，只含标题那几个字（约 5KB）。**改标题文字必须拿原 ttf 重新裁**（原 ttf 在 GitHub releases v2.0 的 ChenYuluoyan-2.0-Thin.ttf）。两个项目的 package.json build.files 都已加 `fonts/**`。
- jot/Nook 的标题栏 38px、面板紧贴下沿，所以 top:50% 就是上下居中。Claude Code 那行字垂直位置是 `top: calc(var(--paneTop) / 2)`——用户说的"居中"指**上下**居中在窗口顶到面板顶那条留白里。
- Pristina 只有常规字重，写 700 会被合成加粗糊掉。
- 选字体时用户喜欢先在桌面看 7~8 张渲染样稿再定，别直接改代码试。
