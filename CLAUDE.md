# 记忆路径覆盖

本项目的记忆不用全局用户目录,而是存在项目本地 `.claude/memory/`,随代码一起 push/pull 到 Gitee,换电脑续做时记忆跟着走(见 commit e1ce42b)。

注:commit e1ce42b 的说明里写着「跟 claudezy、road-lab-reporter 两个项目做法一致」,**这句是错的**(2026-08-12 逐个核实过)。那几个项目实际是反过来的——全局路径才是真源,仓库里的 `.claude/memory` 只是手动复制的快照,而且都已漂移(road-lab-reporter 的快照比真源少 23 个文件,claudezy 少 1 个、2 个内容不一致,Nook 少 1 个多 1 个)。本项目是唯一「仓库为真源」的,不要拿别的项目的做法来推断本项目该怎么走。

**读写记忆时一律使用 `<项目根目录>/.claude/memory/`,忽略系统提示里给出的全局用户目录路径。** 索引文件是 `.claude/memory/MEMORY.md`,格式和用法跟全局记忆系统完全一样,只是换了根目录。

**ClaudeZy 外壳的「🧠 记忆文件」面板不认这个路径**——它硬编码只读 `~/.claude/projects/<cwd转义>/memory/*.md`(即 `C:\Users\zy\.claude\projects\C--projects-text-manager\memory\`),不知道项目本地 `.claude/memory` 这回事(2026-08-11 确认,面板逻辑在 claudezy 源码里,本项目没权限也不该动它)。**每次新增/改动项目本地记忆后,把改动的那几个 .md 文件同步复制一份到上面那个全局路径**,否则面板里看不到,用户会以为记忆丢了。这是镜像,项目本地 `.claude/memory` 才是唯一真源(随 Gitee 走),全局那份只是给面板看的缓存,换电脑后本地是空的、要重新镜像一次。
