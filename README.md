# skillhub

中文 | [English](README.en.md)

skillhub 是一个本地优先的 AI Agent Skills 图形化管理工具。它帮助你收集散落在本地、项目和 GitHub 上的技能，比较版本，并在工作区中管理和复用。

- 从 skills.sh 发现技能，从 GitHub、本地目录或 ZIP 收录。
- 查看文件、比较差异、保留版本历史，并跟踪 GitHub 来源的更新。
- 在用户级和项目级工作区管理技能，备份或迁移技能库。

## 开始使用

- **macOS 桌面版**：支持 macOS 13 及以上的 Apple Silicon 和 Intel Mac。查看 [Release 页面](https://github.com/fino-apps/skillhub/releases)是否有适合你设备的安装包，或参照[桌面版文档](deploy/desktop/README.md)自行构建。当前构建尚未配置 Apple Developer ID 签名和公证。
- **Docker Compose**：现有配置尚未适配仅本机监听的启动方式。

打开应用后，在「发现」中浏览技能，或通过「导入文件」收录本地目录和 ZIP；在「工作区」中管理和使用已有技能。

## 工作区与数据

桌面版内置用户级目录预设：共享目录 `~/.agents/skills`，以及 Codex、Claude Code、Cursor、GitHub Copilot、OpenCode、CodeBuddy、Junie 和 Pi 的技能目录。目录不存在时会显示为缺失；这些预设说明应用会检查哪些路径，不代表已经验证所有 Agent 的每个版本。项目目录也可以作为工作区扫描。

桌面版的数据库和快照保存在 `~/Library/Application Support/SkillHub/`，日志保存在 `~/Library/Logs/SkillHub/app.log`。Docker 版使用持久化卷，详见[部署文档](deploy/compose/README.md)。GitHub 收录、上游更新检查和在线发现需要网络；本地技能和已保存版本可离线查看和导出。

## 界面预览

![skillhub 技能库](docs/images/skillhub-library.png)

导入示例技能后，可以查看技能库、文件内容和版本记录：

![skillhub 导入与浏览示例](docs/images/skillhub-overview.gif)

*画面使用独立演示环境和示例数据。*

## 功能

### 发现和收录

在「发现」浏览 skills.sh 的热门与趋势技能，或通过关键词搜索。找到需要的技能后，可以从 GitHub 仓库预览并选择收录，也可以从本地目录或 ZIP 导入。导入前可填写用途、分类、标签和来源，方便日后查找。

### 整理技能库

按名称、来源、分类和标签筛选技能，查看说明和文件内容。对相似或重复的技能，可以先比较差异，再合并或保留为独立条目。技能可导出为目录或 ZIP，方便分享和迁移。

### 管理工作区

在一个界面查看用户级和项目级技能目录，将技能库中的默认版本添加到工作区，也可以将工作区中的技能保存到库中。应用已有版本前可以预览差异；误删的工作区技能可以从回收站恢复。

### 跟踪版本与更新

为技能保存多个版本，查看历史内容、比较差异并选择默认版本。GitHub 来源的技能可以跟踪上游变化，按需检查更新或自动保存新版本；已保存的版本可以离线查看和导出。

### 备份与恢复

支持导出和恢复技能库或应用备份，方便迁移到另一台机器。恢复前可以预览并选择合并、独立导入或跳过已有条目。

### MCP 服务配置

本机 Web 开发可在 `backend/` 目录运行 `go run ./cmd/skillhub-server`，并在 `frontend/` 运行 `npm run dev`；打开页面中的「MCP 服务」即可管理 MCP。本机模式的 HTTP、gRPC 和调试服务均绑定回环地址；HTTP API 浏览器请求须与 Web 页面同源，扫描和命令测试操作的是后端所在机器。当前服务仅支持本机监听；现有 Compose 配置尚未适配。

macOS 桌面版可在「MCP 服务」中保存、编辑和删除本地命令或远程 HTTP 服务定义，扫描并导入 Codex、Claude Code 和 Cursor 的用户级配置，也可主动测试连接和查看工具列表。无法完整表达的配置会标为不支持；测试本地服务会启动所选命令，测试结果不代表其他 Agent 已连接。环境变量和请求头的值可能以明文存储在本机数据库中；界面只显示已保存的变量名。当前技能库备份不包含这些 MCP 服务配置或凭据。配置同步到其他 Agent 仍在开发中。

内置 MCP 在首次运行时默认启用，可在「MCP 服务」中调整开关、本机端口并复制 Codex 配置；SkillHub 关闭后服务停止。配置含访问令牌，请妥善保存。SkillHub MCP 默认只读；在桌面界面明确开启后，客户端可修改技能分类、用途和标签。客户端不一定逐次确认，撤销授权后新写入会被拒绝。桌面端实际运行验证仍待完成。

接入 Codex 时，将复制的配置加入 `~/.codex/config.toml`；已有同名配置时更新原配置，避免重复。运行 `codex mcp list` 可检查配置是否启用，在新 Codex 会话中搜索技能可检查实际调用。服务显示运行中仅表示正在监听；连接失败时检查 SkillHub 是否运行及端口是否一致，认证失败时重新复制配置，整理技能前检查修改权限。

「连接技能库」中的“测试连接”使用当前服务地址和令牌进行 MCP 握手并读取工具列表。该检查只验证 SkillHub 本机服务，不检查 Codex 中的配置或其实际连接状态。

页面也会只读检查 Codex 用户配置中的 `skillhub` 条目，并比较地址和令牌；可手动刷新状态。默认检查 `~/.codex/config.toml`，也可在页面输入绝对目录路径进行检查；该输入仅用于本次页面检查，不改变 Codex 配置或客户端扫描和同步的默认目录。检查不修改配置，也不能证明 Codex 会话已连接。无法识别的配置选项需要手动检查。

## 技术

skillhub 使用 [Fino](https://fino-apps.github.io/) 构建。Fino 基于 Protobuf 契约生成 Go 服务、前端应用骨架和部署配置。
