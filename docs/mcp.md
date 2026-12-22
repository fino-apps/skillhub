# MCP 服务集成说明

本文档补充说明 skillhub 中「连接 AI 助手」的权限边界、配置管理机制与常见问题排查。

## 1. 内置 MCP 服务

### 启动与监听
- 内置 MCP 在首次运行时默认启用，可在「连接 AI 助手」页面调整开关与本机端口；skillhub 关闭后服务随之停止。
- 本机模式下 HTTP、gRPC 和调试服务均绑定回环地址（loopback）；HTTP API 浏览器请求须与 Web 页面同源。

### 权限与写入边界
- **技能库本体默认只读**：客户端默认无法修改技能库内容。
- **元信息写入授权**：在桌面界面明确开启授权后，客户端可修改技能的**分类、用途和标签**；撤销授权后，新的写入请求会被拒绝。
- **项目推荐草稿**：启用内置 MCP 后，客户端可搜索 `skills.sh` 公开技能，并将推荐草稿提交至独立的推荐记录表；用户需在「发现 → 项目推荐」或项目工作区中审阅并确认后才会安装，不会直接修改技能库或项目工作区文件。

## 2. 多客户端接入与令牌管理

1. 在「连接 AI 助手」中选择 **Codex、Claude Code、Gemini CLI、Antigravity、Cursor、GitHub Copilot、OpenCode、CodeBuddy、Qwen Code、Qoder、Trae、Cline 或 Roo Code**，点击「连接」并确认。确认前可展开查看文件变更，写入时会自动备份原文件。设置保存后在助手中新建对话，回到此页检查连接状态。「已配置」只表示设置匹配，实际连接请看「连接状态」。
   如需手动连接，可展开「手动配置与文件位置」复制配置片段或 CLI 添加命令（Claude Code、OpenCode、CodeBuddy、Qwen Code）。其他支持 Streamable HTTP 的客户端请选择「其他」。配置包含连接密钥，请勿发到对话中。
2. 手动连接时，将配置合并写入对应客户端的配置文件（若已有同名条目请更新），默认路径分别为：
   - Codex：`~/.codex/config.toml`
   - Claude Code：`~/.claude.json`
   - Gemini CLI：`~/.gemini/settings.json`
   - Antigravity：`~/.gemini/config/mcp_config.json`
   - Cursor：`~/.cursor/mcp.json`
   - GitHub Copilot：`~/.copilot/mcp-config.json`
   - OpenCode：`~/.config/opencode/opencode.json`（使用 v2 `mcp.servers` 格式；拒绝混写已有 v1 配置）
   - CodeBuddy：`~/.codebuddy/.mcp.json`
   - Qwen Code：`~/.qwen/settings.json`
   - Qoder：`~/.qoder/settings.json`
   - Trae：`~/Library/Application Support/Trae/User/mcp.json`
   - Cline：`~/.cline/data/settings/cline_mcp_settings.json`
   - Roo Code：`~/Library/Application Support/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json`
3. 若客户端配置位于自定义目录，可在页面点击配置文件路径旁的编辑图标修改目录绝对路径。
4. 支持在页面直接轮换访问令牌（Bearer Token，需二次确认）；轮换后旧令牌立即失效，需重新复制配置并更新客户端。

### 状态检查与排查
- **“运行中”与“测试连接”**：界面显示“运行中”仅表示正在监听；「连接技能库」中的“测试连接”使用当前服务地址和令牌进行 MCP 握手并读取工具列表，只验证 skillhub 本机服务，不检查外部客户端的实际连接状态。
- **配置只读检查**：对于上述 13 个客户端，页面支持只读检查对应配置文件（或自定义目录路径）中的 `skillhub` 条目并比对地址与令牌，支持手动刷新。该检查不会修改配置文件，无法识别的配置选项需手动核对，也不能替代客户端会话内的实际调用验证。
- **常见错误**：
  - **连接失败**：检查 skillhub 是否正在运行，以及监听端口是否与配置一致。
  - **认证失败**：检查是否轮换过访问令牌，或在界面重新复制最新配置更新客户端配置文件。
  - **无法整理技能**：检查是否已在桌面界面开启元信息写入权限。

## 3. 管理外部 MCP 服务（macOS 桌面版）

- **配置管理**：支持保存、编辑和删除本地命令或远程 HTTP MCP 服务定义，并可扫描导入上述 13 个客户端的用户级配置（无法完整表达的配置会标记为不支持）。
- **连接测试**：可主动测试连接并查看工具列表。测试本地服务会实际启动所选命令；测试结果仅代表本机连通性，不代表其他 Agent 已连接。
- **配置同步与恢复**：支持将外部 MCP 服务配置预览同步至上述 13 个客户端（含冲突检测与同步前备份），并可在同步历史中一键恢复同步前配置。
- **安全与备份限制**：
  - 环境变量和请求头的值在写入本机数据库前默认使用 AES-256-GCM 加密存储（macOS 桌面版优先将主密钥保存在系统钥匙串 Keychain，受限环境回退至本地权限为 `0600` 的密钥文件；历史明文记录仍可兼容读取），界面仅显示已保存的变量名。
  - 当前技能库备份不包含外部 MCP 服务配置或凭据。
