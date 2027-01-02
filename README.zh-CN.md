<p align="center">
  <img src="docs/images/skillhub-icon.svg" width="96" alt="skillhub logo">
</p>

<h1 align="center">skillhub</h1>

<p align="center">本地 AI 技能管理器 —— 收集、对比，并同步到你的每个助手</p>

<p align="center"><a href="README.md">English</a> | 中文</p>

<p align="center">
  <a href="https://fino-apps.github.io/skillhub/demo/">在线体验</a> ·
  <a href="https://github.com/fino-apps/skillhub/releases">下载 macOS 版</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/guide.zh-CN.md">详细文档</a> ·
  <a href="#本地开发">本地开发</a>
</p>

[![技能库首页的常用任务、搜索筛选和技能列表](docs/images/skillhub-library-zh.png)](https://fino-apps.github.io/skillhub/demo/)

<p align="center"><sub>在演示站搜索 <code>pptx</code> 体验技能说明与文件预览，数据仅在当前浏览器生效，可随时重置。</sub></p>

## 核心特性

- **内置 429 个精选技能** — 首次启动自动导入，支持常用任务快捷入口、检索筛选、Markdown 预览与目录/ZIP 导出。
- **发现与收录** — 浏览 `skills.sh` 榜单、主题与官方发布者；支持 GitHub、本地文件夹/ZIP、团队 Git 订阅导入及向导式新建。
- **工作区同步与回退** — 统一管理用户级与项目级技能目录，更新前预览差异，支持从更新记录或回收站恢复，并可单源同步全局指令（保留手写规则）。
- **版本追踪与上游更新** — 保留历史版本，支持与默认版本或本地目录对比差异，并可后台检查 GitHub 上游更新。
- **本地调用统计** — 可选开启的增量会话日志采集，提供 7/30 天趋势、多维度分布与目录排除。
- **内置 MCP 服务** — 让 AI 助手检索技能库、搜索 `skills.sh` 并提交项目推荐供审阅安装；macOS 桌面版支持外部 MCP 管理。
- **备份与主题** — 支持仅技能库备份或应用迁移，内置浅色/深色模式与 20+ 配色主题。

## 快速开始

### macOS 桌面版（推荐）

支持 **macOS 13+**（Apple Silicon 与 Intel）。前往 [Releases](https://github.com/fino-apps/skillhub/releases) 下载 DMG 安装包，或按 [桌面版构建文档](deploy/desktop/README.md) 自行构建。

<details>
<summary>首次打开被 macOS Gatekeeper 拦截？</summary>

当前构建尚未配置 Apple Developer ID 签名与公证，可通过任一方式放行：

- **图形化**：**系统设置 → 隐私与安全性 → 仍要打开**
- **命令行**：拖入「应用程序」后执行：
  ```bash
  xattr -cr /Applications/skillhub.app
  ```

</details>

### 从源码运行

```bash
# 终端 1 —— 后端服务（仅监听本机回环地址）
cd backend && go run ./cmd/skillhub-server

# 终端 2 —— 前端开发服务
cd frontend && npm ci && npm run dev
```

### 首次使用

1. 在 **「技能库」** 选择常用任务或搜索技能，点击 **「添加到助手」**。
2. 选择目标 AI 助手或项目并确认。
3. 在对应助手的新对话中复制示例试用，或点击 **「检查技能」** 进行验证。

> **提示：** [Docker Compose 配置](deploy/compose/README.md) 尚未完成回环监听适配，暂不建议用于常规启动。

## 支持的助手

| 能力 | 支持范围 |
| --- | --- |
| **用户级技能目录预设 (16)** | 共享目录 (`~/.agents/skills`)、Codex、Claude Code、Gemini CLI、Antigravity、Cursor、GitHub Copilot、OpenCode、WorkBuddy、Junie、Pi、Trae、Qoder、Qwen Code、Cline、Roo Code |
| **项目目录自动探测 (5)** | `.agents/skills`、`.claude/skills`、`.codex/skills`、`.github/skills`、`skills` |
| **调用日志采集 (10)** | Claude Code、Codex、GitHub Copilot CLI、WorkBuddy、Pi、Gemini CLI、Antigravity、Cursor、Junie、OpenCode 2.x |
| **全局指令同步 (8)** | Codex、Claude Code、Gemini CLI & Antigravity（共用 `~/.gemini/GEMINI.md`）、OpenCode、WorkBuddy、GitHub Copilot、Qwen Code、Pi |
| **MCP 配置生成与导入 (13+)** | Codex、Claude Code、Gemini CLI、Antigravity、Cursor、GitHub Copilot、OpenCode、WorkBuddy、Qwen Code、Qoder、Trae、Cline、Roo Code 及其他 Streamable HTTP 客户端 |

## 数据与隐私

- **本地存储**（macOS）：数据库与快照位于 `~/Library/Application Support/skillhub/`，日志位于 `~/Library/Logs/skillhub/app.log`。
- **离线可用**：查看、对比与导出本地技能无需联网；在线发现、GitHub 收录与上游更新检查需要网络。
- **调用统计**：新安装默认关闭，采集数据仅保存在本机。

## 文档导航

- [使用指南](docs/guide.zh-CN.md) — 详细功能说明、工作区规则、备份范围与统计解析细节
- [MCP 服务集成说明](docs/mcp.md) — 权限边界、客户端校验、令牌管理与问题排查
- [桌面版构建文档](deploy/desktop/README.md) — macOS 桌面应用构建与打包
- [更新日志](CHANGELOG.md) — 版本发布记录

## 本地开发

skillhub 基于 [Fino](https://fino-apps.github.io/) 从 `proto/` 契约生成。协作规范、文件归属与 Go 排版规则见 [AGENTS.md](AGENTS.md)。

```bash
# 测试与构建
cd backend && go test ./...
cd go && go test ./...
cd frontend && npm run build

# 重新生成契约代码（项目根目录）
fino build --output=. --targets=<targets>
```

## 开源协议

`skillhub` 本体源码采用 [Apache License 2.0](LICENSE) 开源。内置的 429 个精选技能及导入的社区/GitHub 技能版权与协议归各自原作者所有。
