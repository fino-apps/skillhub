# 更新日志

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

> 说明：仅记录对用户和协作者可见的功能新增、变更、优化与修复；完整的提交记录见 [GitHub Releases](https://github.com/fino-apps/skillhub/releases)。

## [Unreleased]

## [0.5.1] - 2027-01-02

### Changed
- Switched the default language to English across the desktop app, backend, and frontend while keeping Chinese fully selectable in settings.
- Converted the live browser demo data and API messages to English.

### Fixed
- Displayed original skill names consistently in English mode and refined onboarding title matching.

### Documentation
- Switched the default `README.md` to English (with Chinese in `README.zh-CN.md`), updated docs, issue templates, and release notes templates to English-first bilingual format.
- Simplified `README.md` and `README.zh-CN.md` into concise GitHub/npm-style landing pages, moved detailed reference content to `docs/guide.md` and `docs/guide.zh-CN.md`, and aligned supported assistant lists with the codebase.

---

### 变更
- 将桌面端、后端与前端的默认语言切换为英文，仍可在设置中切换回中文。
- 将在线演示数据与接口提示转换为英文。

### 修复
- 英文模式下统一展示技能原始名称，并收口引导标题判断逻辑。

### 文档
- 默认使用英文 `README.md`（中文迁移至 `README.zh-CN.md`），并统一文档、Issue 模板与发布指引为先英后中格式。
- 简化收敛 `README.md` 与 `README.zh-CN.md` 为精简的项目门面文档，将详细说明拆分至 `docs/guide.md` 与 `docs/guide.zh-CN.md`，并对齐支持助手列表与代码现状。

## [0.5.0] - 2026-12-31

### 新增
- 支持中英文界面与服务端多语言错误提示：接入 `finokit/i18n` 实现前后端多语言透传，前端支持在设置中切换中英文，覆盖技能库、发现、工作区、使用情况、MCP 连接、更新记录、设置与在线演示等页面文案。
- 工作区配置改为持久化到 SQLite 数据库，不再依赖浏览器本地存储，并为桌面端固定本地服务端口。
- 新增本地推送前验证脚本（`.githooks/verify.sh` / `.githooks/pre-push`），覆盖 `frontend/`、`backend/` 与 `go/` 模块验证。

### 优化
- 简化添加项目与项目技能目录管理：添加项目时由后端自动检测技能目录，优化项目目录表单交互，并加快目录选择器打开速度与按钮加载反馈。
- 优化设置弹窗体验：拆分设置子视图并统一宽度，改用同步渲染消除切换闪烁（仅懒加载更新日志 Markdown），并优化外观设置弹窗布局、配色列表与更新表单样式。
- 新增项目后自动展开侧边栏项目分组。
- 优化使用情况与已安装列表的英文格式、预设标签映射及弹窗文案。

### 修复
- 修复目录选择器取消时返回错误（bad request）的问题，改为返回空路径。
- 修复使用统计查询时的技能关联解析：按目录精确解析已关联 Skill，并收敛导入选项。
- 解耦前端对后端中文错误与提示文本的依赖，将核心动态错误收敛为独立错误码。

## [0.4.1] - 2026-12-30

### 优化
- 技能使用排行和已安装技能列表展示描述与正文的预估 token 总量，支持在列表中按总量排序并查看分项。
- 改善窄窗口下技能使用排行和已安装技能列表的 token 展示。
- 桌面端每 8 小时检查应用更新，并在唤醒后补查；更新安装期间保持当前安装状态。
- 优化首次打开设置的加载体验。

## [0.4.0] - 2026-12-30

### 新增
- 提供基于示例数据的在线演示，支持在浏览器中体验 skillhub。
- 工作区展示技能使用的项目分布，支持按描述 Token 数排序，并查看技能正文的 Token 估算。

### 优化
- 优化 macOS DMG 安装背景底部文字布局。
- 更新桌面端开发快速入门与前端开发技能文档。

## [0.3.0] - 2026-12-27

### 新增
- 支持只读发现 Antigravity 插件目录（`~/.gemini/config/plugins/*/skills/`）中的技能，并标记来源插件名。
- 支持在 Codex 工作区只读解析 `config.toml` 中的 `[[skills.config]]`，可视化展示已禁用技能状态。
- 支持在技能详情中「查看同仓库其他技能」并增量导入新增技能。
- 支持通过 HTTPS 直链压缩包（ZIP URL）预览导入技能，并基于 `ETag` / `Last-Modified` 与内容摘要检查更新（内置内网/回环地址拦截与体积保护）。
- 支持在「设置 → 网络连接」中配置可选的 GitHub 镜像加速地址（仅作用于下载与检查请求，不修改技能库保存的原始仓库地址）。
- 支持 `SKILL.md` 改名后通过「同步名称」保留原技能 ID、历史版本、整理信息与工作区关联，并可选同步重命名已安装目录。
- 技能库「更多筛选」支持按具体 Git 仓库来源（`owner/repo`）筛选并结合批量操作。
- 技能预览导入新增轻量、非阻断的静态安全风险提示。

### 优化
- 兼容 WorkBuddy 新版用户技能目录，双轨探测新旧路径。
- 解析用户级助手路径（工作区、全局指令、MCP 配置、调用统计）时遵循 `CLAUDE_CONFIG_DIR`、`CODEX_HOME` 等环境变量。
- 技能库与工作区搜索等价匹配连字符（`-`）、下划线（`_`）与空格。
- 为上游已删除的 GitHub 技能提供 `upstream_removed` 终止状态与处理提示，不再反复全量自动重试。
- 优化批量更新结果展示，提供可停留查看的汇总与跳过/失败项定位入口。
- 内容摘要与变更检测统一忽略 `node_modules`、`.venv` 等常见依赖与缓存目录；差异预览支持 CRLF/LF 行尾容忍及大文件/多文件体积保护。
- 进入「使用情况」页面时先显示缓存数据，若距上次扫描已超过 5 分钟则在后台自动执行增量扫描。

### 修复
- 修复尚未首次检查成功的 GitHub 技能在检查超时或临时失败时，错误状态被 `UpdateStatus` 清空的问题。

## [0.2.8] - 2026-12-27

### 新增
- 添加到 AI 助手弹窗支持多选目标位置。

### 优化
- 将复制示例移至已安装技能详情并优化默认提示词。

### 修复
- 支持从工作区移出符号链接技能目录并完善回收站支持。
- macOS 默认钥匙串不可用时避免写入 MCP 主密钥并静默回退到文件密钥。
- 统计设置读取时过滤历史遗留的未知助手 ID。

## [0.2.7] - 2026-12-24

### 新增
- 工作台任务快捷入口支持隐藏和恢复。

### 优化
- 统一发现页目录布局，改善安装次数和来源链接展示。
- 优化工作区最近使用、安装位置和列表操作间距。
- macOS DMG 改用拖入「应用程序」的安装布局，并更新安装说明。
- 预发布版本支持自动更新至后续预发布版和正式版。

### 修复
- 修正 Antigravity 全局和项目技能目录，用于工作区识别和调用统计。
- 修复预发布版本更新检查的回退处理。
- 避免 macOS 桌面版从隔离路径启动时触发循环重启。
- 修复预发布标签未按完整版本号匹配更新日志的问题。

## [0.2.7-alpha.3] - 2026-12-24

### 变更
- macOS DMG 安装包改为标准的拖入「应用程序」布局，开启 `Applications` 快捷方式并重绘引导背景图。
- 同步更新应用内「关于与更新」提示文案与桌面版安装文档。

## [0.2.7-alpha.2] - 2026-12-24

### 修复
- 回退从 Gatekeeper App Translocation 路径自动安装到「应用程序」的逻辑，避免触发循环启动。
- 修复预发布标签（`alpha` / `beta` / `rc`）发布时未按完整版本号匹配 `CHANGELOG.md` 的问题。

### 测试
- 用于验证 `v0.2.7-alpha.1` → `v0.2.7-alpha.2` 的应用内自动升级流程。

## [0.2.7-alpha.1] - 2026-12-24

### 修复
- 修复 macOS 桌面端从 Gatekeeper App Translocation 只读路径启动时未自动安装到「应用程序」、导致无法使用应用内更新的问题。

### 变更
- 预发布标签（`alpha` / `beta` / `rc`，如 `v0.2.7-alpha.1`）仅构建 macOS Intel（`darwin/amd64`）包并标记为 Pre-release；预发布版桌面端自动开启预发布更新通道，可继续自动升级至后续预发布版和正式版。

## [0.2.6] - 2026-12-24

### 新增
- 发现页支持浏览 `skills.sh` 主题分类和官方发布者，查看相关技能或仓库并预览导入。

### 优化
- 发现页增加缓存、手动刷新和离线兜底，网络不可用时可查看已访问过的详情。
- 调整桌面页面顶部间距。

### 变更
- 发现页以总榜、主题分类和官方发布者替代原有的总榜、趋势榜和热门榜。
- 将 CodeBuddy 助手接入调整为 WorkBuddy，更新技能目录、全局指令、MCP 配置和调用统计路径。

### 修复
- 移除发现页中的内置数据日期提示。

## [0.2.5]

### 新增
- 调用统计支持扫描 `.jsonl.zst` 压缩日志。

### 优化
- 桌面版使用一体化隐藏标题栏，并同步原生浅色和深色外观。
- 统一技能库与已安装版本页的表格样式，优化统计设置中的日期排版。
- 统一操作提示为底部浮层，并优化统计扫描文案。

## [0.2.4] - 2026-12-23

### 新增
- 调用统计的模型统计标签支持拼接推理等级。
- MCP 工具新增 `list_skill_facets`，并补充未分类/无标签筛选说明。
- 技能库工具栏新增即时刷新按钮。

### 优化
- 懒加载设置弹窗以缩小首屏主包体积。
- 按领域拆分 MCP 工具实现，并优化版本解析、参数校验与整理回执。

### 修复
- 按 `directory` 处理 `workspace_link` 写入冲突。
- 统一实体主键为 UUIDv7 并拆包内置技能库。

## [0.2.3] - 2026-12-22

### 新增
- 调用统计支持单日 24 小时调用分布视图。
- 调用统计支持采集调用模型、强度与来源，并按模型维度统计展示。
- 固定日期时联动更新技能排行与平台/工作区分布。
- 未入库技能支持本地导入、路径校验过滤与详情页来源返回。

### 优化
- 展开平台与工作区分布，对齐连接助手页卡片样式。
- 优化统计图表交互稳态、Y 轴刻度与 24 小时横轴刻度，以及模型分布展示。
- 统一选择 AI 助手平台网格布局与卡片宽度。

### 修复
- 修复技能使用统计采集与去重问题。
- 补齐 Antigravity / Codex 模型回退提取。
- 未入库技能优先选用磁盘上真实存在的最新绝对路径。

## [0.2.2] - 2026-12-22

### 新增
- 支持 Windows amd64 桌面端构建与底层平台适配，并补充 Windows 首次打开指引。
- 补齐国内外主流 AI 助手的技能目录、全局指令与 MCP 接入。

### 修复
- 修复开发代理拦截静态图标的问题，并优化 MCP 接入界面与文档。

## [0.2.1] - 2026-12-21

### 新增
- 支持应用版本号展示与桌面端自更新。
- 支持 DMG 双击确认替换升级已有桌面应用。
- 调用分布新增横向堆叠占比条并支持悬停联动。

### 优化
- 更新应用 logo。
- 清理内置技能包重复项，并补充 Google Gemini 官方技能。
- 移除技能库重复的已选筛选条，统一技能库与技能详情页的回到顶部按钮。
- 发布工作流自动生成变更日志与对比链接。

### 修复
- 修复悬停柱状图时明细行挤压图表下移的问题，改为展示区间占比。
- 兼容更新清单 404 回退及更新请求超时控制，展示读取设置失败原因。
- 修复 DMG 背景图 144 DPI 元数据。
- 避免失效的工作区关联跳转到不存在的技能详情页。

## [0.2.0] - 2026-12-20

### 新增
- 支持按办公任务发现技能与查找已安装技能，完善助手调用示例与重复安装保护。
- 支持平台级全局指令单源同步、预览与一键导入。
- 增加技能安装检查与助手验证指令，完善异常排查与恢复入口。
- 支持工作区更新回退。
- 新增团队 Git 订阅源管理。
- 实现外部 MCP 凭据加密、一键写入客户端配置（默认启用外部同步）及 Skill 创作向导。
- 支持为已收录技能关联或更换 GitHub 来源（含发现搜索辅助填入）。
- 增加 LICENSE、Bug/Feature 模板与 macOS 放行指引。

### 优化
- 重构工作区技能状态批量聚合与直达关联展示，统一导入/编辑/保存到技能库弹窗及空状态反馈。
- 简化技能详情、版本管理、文件差异汇总与导入/备份恢复流程。
- 优化窄窗口菜单、弹窗与错误恢复体验，统一远程更新相关界面文案。
- 减少技能库页面重复计算，优化大批量技能导入的状态计算。

### 修复
- 统一技能库缓存刷新，修复项目安装状态与全局指令反馈。
- 加强技能库分页与后台任务运行稳定性。
- 允许扫描 `.curated`、`.experimental` 和 `.system` 技能目录。
- 修正统计页跳转工作区路由；单文件时在详情页保留文件列表展示。

## [0.1.6] - 2026-12-16

### 新增
- 新增技能调用统计分析能力，支持接入 Antigravity、Gemini CLI、OpenCode 2.x、GitHub Copilot CLI、CodeBuddy CLI、Cursor 和 Junie 的本地调用统计。
- 支持调用统计的排除规则、项目路径关联以及删除工作区调用统计。
- 支持拖动左侧栏右边缘调整宽度。

## [0.1.5] - 2026-12-13

### 新增
- 内置 490 个默认技能。
- 支持「导入内置默认技能库」：空库空状态页提供一键恢复入口，「备份与恢复」菜单提供常驻入口，复用现有备份预览与冲突合并流程。

## [0.1.4] - 2026-12-12

### 新增
- 内置本地 HTTP MCP 服务，支持 Web 端与桌面端管理及多客户端连接向导（Codex / Claude Code / Gemini CLI / Antigravity），提供只读配置状态检查。
- 改造项目推荐：支持多项目选择，运行时自动注入本机 skillhub MCP，并在无 CLI 时自动降级。
- 支持技能库有更新的技能批量更新。
- 设置中新增代理配置。

### 优化
- 完成前端样式架构、视觉基线与共享交互原语重构，统一业务页面表现。

### 修复
- 修复桌面端（WebKit / WKWebView）下「导入备份」弹窗排版与横向滚动条问题。
- 修复移除本地已安装技能时报错的问题。

## [0.1.3] - 2026-12-05

### 新增
- 支持 GitHub 技能更新检查，固定首次收录的跟踪来源。
- 工作区支持从技能库批量添加默认版本、新建技能、比对并直接应用历史版本；保存新版本或复用已有版本时自动记录项目名称和路径。
- 工作区支持项目删除与撤销（通过隐藏的 `.skillhub-recovery-*` 回收目录保护恢复）。

### 修复
- 修正 Desktop 与 Web 双端在目录选择、大文件预览和工作区导入预览上的路径提示与行为差异。
- 修正窄窗口和小窗口下的布局问题。
- 避免自动保存阻塞其他更新操作，修复多项并发与恢复边界问题。

## [0.1.2] - 2026-12-02

### 新增
- 支持 Git 部分克隆 + 稀疏检出及短期仓库缓存，加快 GitHub 技能收录速度。
- 榜单批量扫描与收录支持最多 3 个仓库并发、断点恢复、失败项单独重试与进度核对。
- 扫描支持 `.claude/skills`、`.agents/skills`、`.github/skills`、`.codex/skills` 等目录。

### 优化
- 优化窄屏下的发现页、工具栏与导入弹窗布局，减少状态切换时的跳动。
- 优化技能库列表计数统计与 Markdown 表格排版。

## [0.1.0] - 2026-11-27

### 新增
- 初始化 skillhub 项目，支持技能收录、分类标签管理、版本对比、批量删除、导入导出备份（含预览与冲突合并）以及本机目录导入。
- 支持 macOS 桌面应用（`.dmg`）打包与容器化部署配置。

> 注：`v0.1.1` 与 `v0.1.0` 指向同一提交。

[Unreleased]: https://github.com/fino-apps/skillhub/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/fino-apps/skillhub/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/fino-apps/skillhub/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/fino-apps/skillhub/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/fino-apps/skillhub/compare/v0.2.8...v0.3.0
[0.2.8]: https://github.com/fino-apps/skillhub/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/fino-apps/skillhub/compare/v0.2.6...v0.2.7
[0.2.7-alpha.3]: https://github.com/fino-apps/skillhub/compare/v0.2.7-alpha.2...v0.2.7-alpha.3
[0.2.7-alpha.2]: https://github.com/fino-apps/skillhub/compare/v0.2.7-alpha.1...v0.2.7-alpha.2
[0.2.7-alpha.1]: https://github.com/fino-apps/skillhub/compare/v0.2.6...v0.2.7-alpha.1
[0.2.6]: https://github.com/fino-apps/skillhub/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/fino-apps/skillhub/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/fino-apps/skillhub/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/fino-apps/skillhub/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/fino-apps/skillhub/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/fino-apps/skillhub/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/fino-apps/skillhub/compare/v0.1.6...v0.2.0
[0.1.6]: https://github.com/fino-apps/skillhub/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/fino-apps/skillhub/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/fino-apps/skillhub/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/fino-apps/skillhub/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/fino-apps/skillhub/compare/v0.1.0...v0.1.2
[0.1.0]: https://github.com/fino-apps/skillhub/releases/tag/v0.1.0
