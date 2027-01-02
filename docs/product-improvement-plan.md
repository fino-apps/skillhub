# skillhub 产品优化审批与落地方案

本文档基于 `skillhub` 当前的架构与功能现状（参见 [README.md](../README.md)、[MCP 服务集成说明](mcp.md) 与 [桌面版构建文档](../deploy/desktop/README.md)），对拟议的优化方向进行**合理性审批**，并给出**可执行、分阶段落地的改进方案**。

---

## 一、 优化项合理性审批结论

| 优化方向 | 审批结论 | 优先级 | 状态 | 核心审批意见（结合现有架构） |
| :--- | :--- | :---: | :---: | :--- |
| **1A. 内置 MCP 客户端一键合并配置** | **通过** | **P0** | ✅ 已完成 (`768b362`) | 复用现有只读校验路径解析，增加 `PreviewSkillhubMcpConfig` / `ApplySkillhubMcpConfig`、宽屏 diff 弹窗（`TextDiffViewer`）、自动备份与原子写入；JSON 写入保持多行缩进，Codex TOML 保留原有注释与配置表。 |
| **1B. 结构化 Skill 创作向导** | **通过（限缩范围）** | **P1** | ✅ 已完成 (`fc12fb3`) | 定位为“轻量表单生成 `SKILL.md` 并复用现有 `stageZip` / `commitUpload` 接口”（`skill-wizard.tsx`），内置 5 类职场模板与双栏 `.wizard-grid` 实时预览。 |
| **2A. macOS 签名与放行指引** | **通过（先放行指引）** | **P0** | ✅ 指引已完成 (`768b362`) | 暂未接入 Apple Developer ID 签名与公证；已在 `README.md`、`README.zh-CN.md` 与 `release.yml` 补充图形化“仍要打开”与命令行 `xattr -cr /Applications/skillhub.app` 放行指引。 |
| **2B. Win/Linux 桌面端与 Docker 适配** | **部分通过（拆分）** | **P1 / P2** | ✅ 边界已梳理 | 已在 `deploy/compose/README.md` 明确 macOS / Docker / Win & Linux 的适用边界与限制；Win/Linux 桌面端待 macOS 主流程稳定后按需推进。 |
| **3A. 外部 MCP 同步闭环** | **通过** | **P0** | ✅ 已完成 (`768b362`) | `library.go` 默认启用 `mcp.SetSynchronizer`（共用 `mcp-backups` 目录），`docs/mcp.md` 已移除“仍在开发中”状态说明。 |
| **3B. 外部 MCP 凭据安全与加密备份** | **通过（分步实施）** | **P1** | ✅ 本地加密已完成 (`fc12fb3`) | 已通过 `WithMcpCredentialEncryption` 对 `env_json` / `headers_json` 使用 AES-256-GCM（`enc:v1:`）落盘加密，macOS 优先 Keychain 保管主密钥并支持 `0600` 本地文件回退，兼容历史明文读取。 |
| **4. 技能健康度与清理洞察** | **通过** | **P1** | ✅ 已完成 (`fc12fb3`) | 技能库保留同名技能合并提示；「近 30 天未调用」已按实际资产模型迁至**工作区**，并拆分为「全部同步状态（含`有更新`）」下拉 +「近 30 天未调用」独立开关，补齐工作区批量「移出工作区」闭环（去除列表行内重复徽章降噪）。 |
| **5. 轻量级团队只读订阅** | **有条件通过（调整方案）** | **P2** | ✅ 已完成 | 不引入中心化团队后端；已在「导入 GitHub → 团队订阅」中落地（`team-subscriptions.tsx`），基于本地 `localStorage` 保存订阅源并复用 `previewImport` 检查 commit 变更与一键跳转预览导入。 |
| **6. 平台级全局指令同步（`AGENTS.md` 等）** | **有条件通过（调整方案）** | **P2** | ✅ 已落地（待桌面端巡检） | 仅管理平台级全局指令文件，项目级 `AGENTS.md` 交由项目自身 Git 维护；默认采用 `managed_block` 托管块合并（保留平台专属手写规则），遇到软链接默认跳过，支持查看/导入各平台现有内容，并复用 `Preview → Diff → Backup → Apply → Restore` 安全闭环。 |

---

## 二、 分阶段落地方案

### 阶段一（P0）：消除首次使用与连接摩擦

#### 1. macOS 应用签名与公证接入
- **目标**：消除非技术用户双击 DMG / `.app` 时的 macOS Gatekeeper 拦截提示。
- **落地点**：
  - [`.github/workflows/release.yml`](../.github/workflows/release.yml) 与 [`deploy/desktop/build.sh`](../deploy/desktop/build.sh)
- **实施要点**：
  1. 在 CI 中接入 Apple Developer ID Application 证书与 App-specific password（Secrets）。
  2. 在打包 DMG 前对 `skillhub.app` 执行带 hardened runtime 的 `codesign`，生成 DMG 后执行 `xcrun notarytool submit --wait` 与 `stapler staple`。
  3. 同步更新 [`deploy/desktop/README.md`](../deploy/desktop/README.md) 中的验证说明。

#### 2. 内置 MCP 客户端配置一键写入（带备份与差异预览）
- **目标**：让用户无需手动打开 `~/.codex/config.toml`、`~/.claude.json`、`~/.gemini/settings.json`、`~/.gemini/config/mcp_config.json` 或 `~/.cursor/mcp.json` 复制粘贴 JSON/TOML。
- **落地点**：
  - 契约与后端：`proto/skillhub/v1/mcp.proto`、`backend/internal/skillhub/app/mcp.go`
  - 前端：[`frontend/app/mcp-connect.tsx`](../frontend/app/mcp-connect.tsx)
- **实施要点**：
  1. 复用现有路径解析与只读校验逻辑，新增**配置写入预览（Preview）与执行（Apply）**接口。
  2. 写入前自动在同目录或 `skillhub` 数据目录生成时间戳备份文件（如 `config.toml.bak`），支持一键回滚。
  3. 对 JSON 客户端执行局部键合并（仅更新 `mcpServers.skillhub` / 对应节点）；对 Codex 的 TOML 文件采用结构化/段落级更新，避免破坏用户已有注释与配置。
  4. 令牌轮换（Bearer Token）后，在弹窗中提供“一键同步更新已接入客户端配置”的快捷选项。

#### 3. 外部 MCP 配置同步闭环收尾
- **目标**：打通“在 `skillhub` 管理外部 MCP → 安全同步至 Codex / Claude Code / Cursor”的完整流程，消除 [mcp.md](mcp.md) 中“仍在开发中”的断点。
- **落地点**：
  - 契约与后端：`proto/skillhub/v1/mcp.proto`（`PreviewMcpSync` / `ApplyMcpSync` / `RestoreMcpSync`）及对应后端实现
  - 前端：[`frontend/app/mcp-servers.tsx`](../frontend/app/mcp-servers.tsx)
- **实施要点**：
  1. 明确同步边界：仅同步目标客户端支持的标准字段，不支持的字段在预览阶段清晰标注并保留原文件冲突项（复用 `KeepMcpSyncConflict`）。
  2. 完善同步前备份与 `ListMcpSyncHistory` / `RestoreMcpSync` 恢复入口，确保误同步可秒级回退。
  3. 更新 [`docs/mcp.md`](mcp.md) 移除“仍在开发中”的状态说明，补充同步冲突处理指引。

---

### 阶段二（P1）：提升非技术专家的创作与整理效率

#### 4. 结构化 Skill 创作向导
- **目标**：让不熟悉 Markdown 规范或目录结构的职场专家，能在应用内 1 分钟创建规范可用的 Skill。
- **落地点**：
  - 前端：在「技能库」新建/导入入口（参考 [`frontend/app/local-intake.tsx`](../frontend/app/local-intake.tsx)）增加「新建自定义技能」标签页。
  - 后端：直接复用现有技能导入/创建与版本写入接口，无需新增复杂存储模型。
- **实施要点**：
  1. 提供 3–5 个职场常用模板（如：内容审校/改写、调研分析框架、数据/文档结构化提取、项目规范约束）。
  2. 表单字段拆解为：**技能名称、适用场景（触发描述）、输入要求、执行步骤、输出格式、禁忌/注意事项**，实时预览生成的 `SKILL.md` 与 frontmatter。
  3. 保存后直接入库并支持一键添加到指定工作区。

#### 5. 外部 MCP 凭据加密存储
- **目标**：解决本地 SQLite 明文保存环境变量与请求头敏感值的安全隐患。
- **落地点**：
  - 后端：`backend/internal/skillhub/infra/` 与 `app/` 中的 MCP 凭据读写层
- **实施要点**：
  1. macOS 桌面版优先使用 macOS Keychain 保管主密钥（或直接托管敏感 Secret），SQLite 中仅存储加密后的密文与脱敏后的键名。
  2. 保持前端脱敏展示逻辑（仅显示已保存的变量名，更新时按需覆盖）。
  3. 明确区分普通库备份与含外部 MCP 凭据的备份边界（若后续支持导出外部 MCP，需强制要求设置导出密码）。

#### 6. 基于统计数据的“技能健康度”洞察
- **目标**：帮专家定期清理冗余技能，保持工作区上下文精简。
- **落地点**：
  - 技能库：[`frontend/app/home-page.tsx`](../frontend/app/home-page.tsx)（同名技能健康度提示与合并入口）
  - 工作区与统计：[`frontend/app/workspace-page.tsx`](../frontend/app/workspace-page.tsx) 与 [`frontend/app/stats-page.tsx`](../frontend/app/stats-page.tsx)
- **实施要点与调整记录**：
  1. **沉睡技能提示（已从技能库迁至工作区）**：技能库属于资产仓库，筛选“未调用”会把大量内置精选技能误标为待清理；最终落于**工作区**页面，拆分为正交的「全部同步状态（`有差异` / `未收录` / `有更新`）」下拉与「近 30 天未调用」独立开关，去除列表行内重复徽章降噪，并补齐批量「移出工作区（移入回收站，保留技能库本体）」闭环。
  2. **重复/相似技能提醒**：在技能库列表对同名技能给出“查看并合并”快捷入口（直接跳转详情页合并面板）。

---

### 阶段三（P2）：轻量团队协作与跨平台拓展

#### 7. 基于 Git 的“团队技能集”只读订阅
- **目标**：在不引入中心化服务器与账号系统的前提下，支持团队内共享标准化工作流。
- **实施要点**：
  1. 复用现有 GitHub 批量扫描与源绑定能力，支持将某个团队仓库或指定子目录保存为「订阅源」。
  2. 在常规更新检查中一并检查订阅源的新增/变更技能，由成员在桌面端预览差异后自主决定是否导入或更新。

#### 8. 跨平台与容器化部署边界梳理
- **实施要点**：
  1. **Docker Compose**：若定位为局域网/个人 NAS 预览技能库，需在 [`deploy/compose/README.md`](../deploy/compose/README.md) 中明确其适用范围（不支持本机桌面 Agent 目录扫描与原生文件选择器），或提供对应的挂载目录映射指南。
  2. **Windows / Linux 桌面版**：待 macOS 主流程（签名、一键 MCP 配置、创作向导）稳定后，再按需评估对应平台的构建与路径预设适配。

#### 9. 平台级全局指令单源同步（`AGENTS.md` / `CLAUDE.md` / `GEMINI.md` 等）
- **目标**：在不侵入项目仓库 Git 工作流的前提下，解决个人通用指令分散在多个平台用户目录、重复维护的问题。
- **边界与原则**：
  1. **只管平台级，不管项目级**：项目根目录的 `AGENTS.md` 属于团队仓库资产，继续交由项目自身的 Git / PR 维护；`skillhub` 不另存一份覆盖源。
  2. **不污染「已安装 - 我的助手」左侧列表**：左侧助手列表继续严格对应用户级技能目录；长期上将「全局指令」视为与「MCP 连接」同层的本机全局配置，助手页仅保留快捷入口。
  3. **主源纯 Markdown**：在 `skillhub` 本地数据目录维护唯一一份个人全局指令主文本，避免锁死在私有结构中，便于迁移或备份。
- **平台路径映射（v1 收敛范围）**：
  - 支持明确的单文件平台：`codex`（`~/.codex/AGENTS.md`）、`claude`（`~/.claude/CLAUDE.md`）、`gemini` 与 `antigravity`（共用 `~/.gemini/GEMINI.md`，避免按路径去重失效导致重复注入）、`opencode`（`~/.config/opencode/AGENTS.md`）、`pi`（`~/.pi/agent/AGENTS.md`）。
  - `cursor`、`copilot` 等非单一 `.md` 文件或规则目录分散的平台暂不纳入 v1；内部契约按 `(client, path, mode)` 抽象以预留后续扩展。
- **实施要点**：
  1. **默认托管块合并（`managed_block`）**：使用成对标记包裹通用主文本（如 `<!-- skillhub:global-instructions:start -->` / `<!-- skillhub:global-instructions:end -->`），仅同步块内内容，保留各平台块外手写的专属指令；`replace`（整文件替换）仅作为可选模式。
  2. **兼容 dotfiles / 软链接**：检测到目标文件为软链接时，默认标记为 `symlink` 并跳过写入（仅提示），避免破坏用户既有管理方式。
  3. **复用安全闭环**：契约对齐现有 `PreviewSkillhubMcpConfig` / `ApplySkillhubMcpConfig`，补齐 `GetGlobalInstructions`、`SaveGlobalInstructions`、`PreviewGlobalInstructionsSync`、`ApplyGlobalInstructionsSync`、`RestoreGlobalInstructionsSync`，前端复用 `TextDiffViewer` 与自动备份恢复机制。

---

## 三、 验收与演进原则

1. **契约先行**：涉及新增或调整接口的改造（如一键写入 MCP 配置、健康度筛选），先修改 `proto/skillhub/v1/*.proto` 并通过 `fino build` 同步生成 Go 与前端骨架，再补齐业务逻辑。
2. **安全兜底**：任何会修改用户本机外部配置文件（Agent 配置、工作区技能目录）的操作，必须满足**“操作前预览 + 操作前备份/可进回收站 + 一键回滚”**三条基线。
3. **验证闭环**：每次落地改动后，分别在 `backend/`、`go/` 执行 `go test ./...`，在 `frontend/` 执行 `npm run build`，并在桌面端实际跑通对应操作路径。
