# skillhub

中文 | [English](README.en.md)

**skillhub** 是一个本地优先的 AI Agent Skills 图形化管理工具。帮助你收集散落在本地、项目和 GitHub 上的技能，对比版本差异，并在多工作区中统一管理与复用。

- **多渠道收录**：从 `skills.sh` 发现热门技能，或从 GitHub、本地目录与 ZIP 包导入。
- **版本与差异**：查看文件内容、对比版本差异、保留历史快照，并跟踪 GitHub 上游更新。
- **工作区与迁移**：统一管理用户级与项目级工作区，支持技能库备份、恢复与迁移。

## 开始使用

目前推荐使用 **macOS 桌面版** 或 **本地源码运行**：

- **macOS 桌面版**：支持 macOS 13 及以上系统的 Apple Silicon 和 Intel Mac。前往 [Release 页面](https://github.com/fino-apps/skillhub/releases) 下载安装包，或参照 [桌面版构建文档](deploy/desktop/README.md) 自行构建。
  > 当前构建尚未配置 Apple Developer ID 签名和公证。
- **本地源码运行**：参照下方 [本地开发](#本地开发) 启动前后端服务。
- **Docker Compose**：当前服务端仅支持本机回环监听，[现有 Compose 配置](deploy/compose/README.md) 尚未完成适配，暂不建议直接用于常规启动。

打开应用后，可在 **「发现」** 中浏览或导入技能，在 **「工作区」** 中管理各个 Agent 目录中的已安装技能。

## 界面预览

![skillhub 技能库](docs/images/skillhub-library.png)

导入示例技能后，可以查看技能库、文件内容与版本记录：

![skillhub 导入与浏览示例](docs/images/skillhub-overview.gif)

*画面使用独立演示环境和示例数据。*

## 核心功能

### 发现与收录
- 在 **「发现」** 浏览 `skills.sh` 的热门与趋势技能，或通过关键词检索。
- 支持预览 GitHub 仓库后选择收录，也支持从本地目录或 ZIP 压缩包导入。
- 导入前可补充用途、分类、标签与来源信息，便于后续检索。

### 整理技能库
- 按名称、来源、分类和标签多维度筛选技能，在线查看说明与文件树。
- 对相似或重复的技能先对比内容差异，再决定合并或保留为独立条目。
- 支持将技能导出为目录或 ZIP 压缩包，方便分享与迁移。

### 管理工作区
- 在同一界面统一查看用户级与项目级技能目录。
- 将技能库中的默认版本添加到工作区（应用前可预览差异），或将工作区中的技能反向保存至技能库。
- 误删的工作区技能支持从回收站恢复。

### 跟踪版本与更新
- 为单个技能维护多个历史版本，支持查看历史内容、对比差异和切换默认版本。
- 技能库用「检查中 4/39」显示 GitHub 检查进度，结束后自动刷新「有更新」。自动检查统计本轮到期的技能。手动检查默认覆盖全部 GitHub 来源，选中「有更新」后优先复查筛选结果并显示这批技能的进度。批量更新时显示「已保存数/本批待更新数」。

### 备份与恢复
- 支持导出和恢复技能库或应用备份，方便跨设备迁移。
- 恢复前支持预览变更，并选择合并、独立导入或跳过已有条目。

### MCP 服务集成
- **内置 MCP 服务**：首次运行时默认启用，可在 **「MCP 服务」** 中调整开关、本机端口并复制客户端配置（SkillHub 关闭后服务停止）。
  - 技能库本体默认只读；在桌面界面开启元信息写入授权后，客户端可更新技能的分类、用途和标签。
  - 客户端可搜索 `skills.sh` 公开技能并提交**项目推荐草稿**，用户可在 **「发现 → 项目推荐」** 或项目工作区中审阅并确认安装。
- **接入 Codex**：将复制的配置（含访问令牌，请妥善保管）加入 `~/.codex/config.toml`，运行 `codex mcp list` 检查启用状态后即可在 Codex 会话中调用。
- **外部 MCP 管理（macOS 桌面版）**：支持保存本地命令或远程 HTTP MCP 服务定义，扫描导入 Codex、Claude Code 和 Cursor 的用户级配置，并测试连接与查看工具列表。

> 更多关于权限边界、Codex 配置校验、明文存储提醒及排查步骤，请阅读 [MCP 服务集成说明](docs/mcp.md)。

## 工作区与数据

- **预设目录（桌面版）**：内置检查共享目录 `~/.agents/skills`，以及 Codex、Claude Code、Cursor、GitHub Copilot、OpenCode、CodeBuddy、Junie 和 Pi 的用户级技能目录（不存在的目录会显示为缺失；这些预设仅表示扫描路径，不代表已验证所有 Agent 的每个版本）。项目目录也可作为工作区扫描。
- **数据与日志路径（macOS 桌面版）**：
  - 数据库与快照：`~/Library/Application Support/SkillHub/`
  - 运行日志：`~/Library/Logs/SkillHub/app.log`
- **网络与离线能力**：在线发现、GitHub 收录与上游更新检查需要网络连接；本地技能与已保存版本可离线查看和导出。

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
