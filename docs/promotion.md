# skillhub 试用与推广素材

本文供维护者准备发布和收集反馈，不代表项目已经公开发布。发布前先确认仓库可访问、许可证状态、Release 安装包、系统要求和签名状态；文案中的事实应与发布版本一致。

## 简介

skillhub 是本地优先的 AI Agent Skills 图形化管理工具：从 skills.sh、GitHub 或本地收录技能，比较版本，并在工作区中管理和复用。

English: skillhub is a local-first GUI for collecting AI agent skills, comparing versions and managing them across workspaces.

建议 GitHub Topics：`agent-skills`、`ai-agents`、`skills-manager`、`developer-tools`、`macos`、`golang`。

## 演示素材

[演示 GIF](images/skillhub-overview.gif) 使用独立演示环境和示例数据，展示导入、技能库、文件和版本列表，可用于项目首页和社区分享。

## 试用任务

邀请 3–5 位使用 AI 编程工具的开发者，提供安装入口和测试用技能，观察是否能独立完成：安装并启动、导入技能、查看版本差异、应用到工作区。先征得同意再记录操作；不要收集他们的私有技能内容。

仓库内的 [v1 示例](demo/v1/meeting-notes/SKILL.md)和 [v2 示例](demo/v2/meeting-notes/SKILL.md)仅用于试用：先通过「导入文件」选择 `docs/demo/v1/meeting-notes` 并完成收录；打开该技能的「版本」页，选择「导入版本」→「目录路径」，选择或输入 v2 的完整目录路径，再选择「预览差异」和「保存新版本」。比较时应能看到 v2 增加了有关负责人和截止日期的一行。应用工作区时请使用新建的空测试目录，避免影响真实技能。试用完成后可在应用内清理示例及测试工作区。

已在使用桌面风格布局的隔离 Web 环境中验证示例导入、版本差异和工作区应用，也验证了从 skills.sh 榜单收录一个 GitHub 技能。macOS 安装包的首次启动、原生目录选择器和目标机器上的完整流程仍需实际验证；这不能替代真实用户试用。

记录每一步是否完成、遇到的问题、解决方式和耗时，并询问：你原来如何管理 Skills？哪个步骤最有价值？最希望改进什么？将反馈整理成问题清单，优先修复阻碍安装或使用的事项。

## 中文社区草稿

最近使用 AI 编程工具时，Skills 散落在本地、项目和 GitHub 上，查找和维护起来不太方便。

我做了 skillhub，把发现、导入、版本比较和工作区管理放在一个界面里。可以从 skills.sh、GitHub 或本地收录技能，也可以保存版本并备份技能库。

演示：参见项目首页的动图。

项目地址：https://github.com/fino-apps/skillhub

如果你也在管理多个 Agent 的 Skills，欢迎试用并分享遇到的问题。安装要求和当前限制见项目 README。

## 发布和反馈检查

- 先在真实环境验证下载、首次启动、导入、版本比较和工作区应用；分别记录 Intel 和 Apple Silicon 的验证情况。
- 公开推广前确认 README 与实际 Release 一致，并明确 macOS 签名和公证状态。
- 先选择 1–2 个适合的中文社区，遵守各自的发布规则并回复反馈；英文社区在英文说明和安装体验准备好后再考虑。
- 每个渠道记录发布时间、访问量、Release 下载量和有效反馈；下载不等于成功安装，Star 也不等于活跃用户。
