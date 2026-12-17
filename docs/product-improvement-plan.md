# skillhub 产品优化审批与落地方案

本文档基于 `skillhub` 当前的架构与功能现状（参见 [README.md](../README.md)、[MCP 服务集成说明](mcp.md) 与 [桌面版构建文档](../deploy/desktop/README.md)），对拟议的优化方向进行**合理性审批**，并给出**可执行、分阶段落地的改进方案**。

---

## 一、 优化项合理性审批结论

| 优化方向 | 审批结论 | 优先级 | 核心审批意见（结合现有架构） |
| :--- | :--- | :---: | :--- |
| **1A. 内置 MCP 客户端一键合并配置** | **通过** | **P0** | 现有页面已实现多客户端配置路径识别与只读校验，升级为“备份 + 预览 diff + 写入”投入产出比极高；需注意 Codex 为 TOML 格式，合并写入时应保留原有配置结构与注释。 |
| **1B. 结构化 Skill 创作向导** | **通过（限缩范围）** | **P1** | 定位为“轻量表单生成 `SKILL.md` 并调用现有导入/建版接口”，不做重型富文本 IDE，避免偏离管理工具主线。 |
| **2A. macOS 签名与公证** | **通过** | **P0** | 当前 `release.yml` 与桌面构建未配置 Apple Developer ID 签名与公证，是阻断非技术用户首次使用的最大体验障碍；工程改动小，主要依赖证书资源就绪。 |
| **2B. Win/Linux 桌面端与 Docker 适配** | **部分通过（拆分）** | **P1 / P2** | 深度依赖本机目录扫描与 Git 稀疏检出，多端桌面构建维护成本高。建议 **P1 先明确/修复 Docker 或本机 Web 启动边界**，Win/Linux 桌面端作为 **P2** 按需推进。 |
| **3A. 外部 MCP 同步闭环** | **通过** | **P0** | `proto/skillhub/v1/mcp.proto` 已定义 `PreviewMcpSync`、`ApplyMcpSync`、`RestoreMcpSync` 等契约，具备完善基础，应优先收尾而非另起炉灶。 |
| **3B. 外部 MCP 凭据安全与加密备份** | **通过（分步实施）** | **P1** | 优先解决本机 SQLite 明文存储环境变量/请求头的问题（接入系统钥匙串或本地主密钥加密）；加密备份作为后续可选能力，避免影响普通用户恢复体验。 |
| **4. 技能健康度与清理洞察** | **通过** | **P1** | 可直接复用现有 `GetSkillUsageStats` 调用统计与 `CompareSkills` 差异对比能力，无需新增采集链路，能显著提升高频用户的整理效率。 |
| **5. 轻量级团队只读订阅** | **有条件通过（调整方案）** | **P2** | **不建议**引入中心化团队后端与账号权限体系（会破坏本地优先架构）。**调整为**：基于现有 `BindGitHubSource` 与 `CheckGitHubUpdates`，支持导入“团队清单/仓库集合”并一键拉取更新。 |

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
  - 后端：基于 `GetSkillUsageStats` 聚合数据与技能库列表新增轻量洞察查询
  - 前端：[`frontend/app/stats-page.tsx`](../frontend/app/stats-page.tsx) 与 [`frontend/app/home-page.tsx`](../frontend/app/home-page.tsx)
- **实施要点**：
  1. **沉睡技能提示**：在统计页或技能库筛选中增加「近 30 天未调用」筛选条件，支持批量从工作区移除（保留在技能库中，不丢失资产）。
  2. **重复/相似技能提醒**：对同源或名称/描述高度接近的技能给出“去对比/合并”快捷入口（直接跳转现有对比与合并面板）。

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

---

## 三、 验收与演进原则

1. **契约先行**：涉及新增或调整接口的改造（如一键写入 MCP 配置、健康度筛选），先修改 `proto/skillhub/v1/*.proto` 并通过 `fino build` 同步生成 Go 与前端骨架，再补齐业务逻辑。
2. **安全兜底**：任何会修改用户本机外部配置文件（Agent 配置、工作区技能目录）的操作，必须满足**“操作前预览 + 操作前备份/可进回收站 + 一键回滚”**三条基线。
3. **验证闭环**：每次落地改动后，分别在 `backend/`、`go/` 执行 `go test ./...`，在 `frontend/` 执行 `npm run build`，并在桌面端实际跑通对应操作路径。
