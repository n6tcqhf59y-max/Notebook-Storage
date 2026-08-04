---
name: gitee-push-shorthand
description: "用户说"git一下/推送/保存代码"时，含义是把代码推送到 Gitee，不是只提交本地"
metadata:
  type: feedback
---

当用户说「git 一下」「推送一下」「保存一下代码」「同步一下」等类似表达时，**默认动作是 commit + push 到 Gitee**，不是只做本地 git commit。

**Gitee 仓库**：https://gitee.com/Zhao-Yangniude/text-manager.git
**分支**：main
**认证**：Windows 凭据管理器/git credential-manager 已存有 Gitee 账号凭据，`git push` 时无需额外输入用户名密码或 token，直接静默成功（已在 2026-08-05 首次 push 验证）。这个凭据是按 gitee.com 这个 host 存的，不是绑定单个仓库，所以新建的其它 gitee 仓库大概率也能直接免密 push。

**标准流程**：
1. `git add -A`（或 `git add -u` 只提交已跟踪文件的改动）
2. `git commit -m "<简短中文描述>"`
3. `git push origin main`

**Why**：这个用户在多台设备上都装了同类工具，Gitee 是跨机器同步代码的主要渠道。此模式最早记录在同用户的 claudezy 项目记忆里（[[gitee-push-shorthand]] in that project used branch `master`；本项目用的是 `main`，新建仓库时注意分支名不一定一致，push 前用 `git branch` 确认当前分支名）。

**node_modules 处理**：本项目用 `.gitignore` 排除了 `node_modules/`，push 前确认这个目录没被误 add 进去（体积大、且是可重新安装的依赖，不该进仓库）。
