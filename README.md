# skillhub

中文 | [English](README.en.md)

**skillhub** 是一个本地优先的 AI Agent Skills 图形化管理工具。帮助你收集散落在本地、项目和 GitHub 上的技能，对比版本差异，并在多工作区中统一管理与复用。

- **开箱即用**：内置 490 个精选技能，首次启动自动导入，支持按名称、来源、分类与标签快速检索。
- **多渠道收录**：浏览 `skills.sh` 榜单与推荐，或从 GitHub 仓库（支持批量扫描与稀疏检出）、本地目录及 ZIP 包导入。
- **版本与差异**：在线查看说明与文件树，维护历史快照，对比版本差异并跟踪 GitHub 上游更新。
- **工作区管理**：统一管理用户级与项目级 Agent 技能目录，支持双向同步与回收站恢复。
- **MCP 服务与多主题**：内置本机 MCP 服务（支持 Codex 一键接入与项目推荐草稿），支持外部 MCP 管理及多款浅/深色配色主题。

## 开始使用

目前推荐使用 **macOS 桌面版** 或 **本地源码运行**：

- **macOS 桌面版**：支持 macOS 13 及以上系统的 Apple Silicon 和 Intel Mac。前往 [Release 页面](https://github.com/fino-apps/skillhub/releases) 下载 DMG 安装包（拖入「应用程序」或从挂载镜像双击启动即可自动安装），或参照 [桌面版构建文档](deploy/desktop/README.md) 自行构建。
  > 当前构建尚未配置 Apple Developer ID 签名和公证。
- **本地源码运行**：参照下方 [本地开发](#本地开发) 启动前后端服务。
- **Docker Compose**：当前服务端仅支持本机回环监听，[现有 Compose 配置](deploy/compose/README.md) 尚未完成适配，暂不建议直接用于常规启动。

打开应用后，即可在 **「技能库」** 中浏览内置的 490 个精选技能并添加到工作区，也可在 **「发现」** 中检索更多社区技能，或在 **「工作区」** 中管理各 Agent 目录的已安装技能。

## 界面预览

![skillhub 技能库](docs/images/skillhub-library.png)

**技能库筛选、详情预览与添加到工作区：**

![skillhub 技能库筛选与添加到工作区](docs/images/skillhub-overview.gif)

**工作区管理、MCP 服务接入与多主题外观设置：**

![skillhub 工作区、MCP 服务与外观主题](docs/images/skillhub-mcp-appearance.gif)

*画面基于 1200×800 桌面窗口尺寸（VS Code Plus 深色主题），使用独立演示环境与示例数据录制。*

## 核心功能

### 技能库与内置精选
- **内置 490 个精选技能**：首次启动自动导入，开箱可用；清空后可在空状态页或技能库右上角 **「... → 导入技能库」** 中随时一键重新导入（支持差异预览与冲突合并，老用户也可安全补充新增技能）。
- **高效检索与预览**：支持按名称、来源、分类和标签多维度筛选（每批 100 项懒加载），在线查看 Markdown 说明与文件树。
- **对比与导出**：对相似或重复的技能可先对比内容差异，再决定合并或保留为独立条目；支持导出为目录或 ZIP 压缩包，方便分享与迁移。

### 发现与收录
- 在 **「发现」** 浏览 `skills.sh` 的总榜、趋势榜与热门榜，或通过关键词检索；支持勾选多个 GitHub 结果按仓库批量扫描候选目录并收录。
- 支持预览 GitHub 仓库后选择收录，也支持从本地目录或 ZIP 压缩包导入；导入前可补充用途、分类、标签与来源信息。
- 支持在 **「发现 → 项目推荐」** 中审阅通过 MCP 提交的项目推荐草稿并确认安装。

### 工作区管理
- 在同一界面统一查看用户级与项目级技能目录（按目录修改时间从新到旧排序）。
- 将技能库中的默认版本批量添加到工作区（应用前可预览差异），或将工作区中的技能反向保存至技能库（自动记录来源项目名称与路径）。
- 误删的工作区技能支持从回收站恢复。

### 版本对比与上游更新
- 为单个技能维护多个历史版本，支持查看历史内容、对比差异和切换默认版本。
- 支持自动或手动检查 GitHub 来源技能的上游更新，实时展示复查进度与「有更新」状态，支持一键批量更新或自动保存新版本。

### 备份、恢复与外观设置
- **备份与恢复**：支持导出和恢复技能库或应用备份，方便跨设备迁移；恢复前可预览变更，并选择合并、独立导入或跳过已有条目。
- **外观与偏好**：支持浅色 / 深色模式及 20+ 款配色主题（含 VS Code Plus、GitHub、Tokyo Night、Catppuccin、Dracula、GoLand 等），并可在设置中配置 GitHub 更新策略与网络代理。

### MCP 服务集成
- **内置 MCP 服务**：首次运行时默认启用，可在 **「MCP 服务」** 中调整开关、本机端口、测试服务连接并复制客户端配置（skillhub 关闭后服务停止）。
  - 技能库本体默认只读；在桌面界面开启元信息写入授权后，客户端可更新技能的分类、用途和标签。
  - 客户端可搜索 `skills.sh` 公开技能并提交**项目推荐草稿**，用户可在 **「发现 → 项目推荐」** 或项目工作区中审阅并确认安装。
- **接入 Codex**：将复制的配置（含访问令牌，请妥善保管）加入 `~/.codex/config.toml`，可在页面直接刷新校验配置状态，或运行 `codex mcp list` 检查启用状态后在 Codex 会话中调用。
- **外部 MCP 管理（macOS 桌面版）**：支持保存本地命令或远程 HTTP MCP 服务定义，扫描导入 Codex、Claude Code 和 Cursor 的用户级配置，并测试连接与查看工具列表。

> 更多关于权限边界、Codex 配置校验、明文存储提醒及排查步骤，请阅读 [MCP 服务集成说明](docs/mcp.md)。

## 工作区与数据

- **预设目录（桌面版）**：内置检查共享目录 `~/.agents/skills`，以及 Codex、Claude Code、Cursor、GitHub Copilot、OpenCode、CodeBuddy、Junie 和 Pi 的用户级技能目录（不存在的目录会显示为缺失；这些预设仅表示扫描路径，不代表已验证所有 Agent 的每个版本）。项目目录也可作为工作区扫描。
- **调用统计**：支持从 Claude Code、Codex、GitHub Copilot CLI、CodeBuddy CLI、Pi、Gemini CLI、Antigravity、Cursor、Junie 和 OpenCode 2.x 本地会话采集；Cursor 识别转录中的绝对路径读取，调用时间近似为前一条提问时间（分钟精度）；Junie 识别已完成的文件查看步骤并合并重复更新。CodeBuddy CLI 识别带时间戳的 `Skill` 和 `Read` 调用，Gemini 识别成功的 `activate_skill`，Antigravity 识别会话转录中的 Skill 文件读取，OpenCode 读取 SQLite 中的 Skill 激活记录和已完成的 `skill` 工具调用。Copilot CLI 识别 `skill.invoked`，Pi 识别通过 `read` 工具读取 `SKILL.md` 的记录。已有配置需在采集设置中勾选新增平台后扫描。

  新安装默认关闭采集，需由用户在调用统计页面或设置中开启；可全选或全部取消采集平台，未选择平台时不扫描。调用统计页面可删除指定工作区的统计记录，也可排除目录以阻止后续扫描导入；采集设置中可以恢复排除，恢复后可全量重扫历史日志。统计保留 skill 归属及会话工作目录，历史调用需重扫补齐会话目录。
- **数据与日志路径（macOS 桌面版）**：
  - 数据库与快照：`~/Library/Application Support/skillhub/`
  - 运行日志：`~/Library/Logs/skillhub/app.log`
- **网络与离线能力**：在线发现、GitHub 收录与上游更新检查需要网络连接；本地技能与已保存版本可离线查看和导出。 手动更新检查可在关闭弹窗后继续；全库检查逐项执行，每项等待与检查合计最多 2 分钟，失败项可在对应技能中查看原因。

## 本地开发

> 协作规范、文件归属及代码风格要求见 [AGENTS.md](AGENTS.md)。

1. **启动后端**（绑定本机回环地址）：
   ```bash
   cd backend
   go run ./cmd/skillhub-server
   ```
2. **启动前端**：
   ```bash
   cd frontend
   npm ci      # 首次运行或依赖变更时执行
   npm run dev
   ```
3. **验证与契约生成**：
   - 后端测试：在 `backend/`（或 `go/`）下运行 `go test ./...`
   - 前端构建：在 `frontend/` 下运行 `npm run build`
   - 契约重新生成：在项目根目录运行 `fino build --output=. --targets=<targets>`

## 技术

skillhub 基于 [Fino](https://fino-apps.github.io/) 构建，通过 `proto/` 契约自动生成 Go 服务端、前端应用骨架与部署配置。
