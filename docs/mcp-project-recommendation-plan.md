# MCP 协同项目技能推荐方案（Phase 1）

## 1. 目标与边界

利用已接入的 skillhub MCP Server，由外部 AI Agent（Codex、Claude Code、Gemini CLI、Antigravity 等）读取当前项目上下文并完成推理，将三层推荐方案回传至 skillhub；skillhub 桌面端负责可视化审阅、状态核对与一键装配。

### 核心范围

1. **本地技能库（可直接装配）**：匹配本地已收录技能，勾选后安装到目标项目技能目录。
2. **发现页外部源（建议收录）**：基于 `skills.sh` 真实搜索结果推荐，支持预览并收录到本地库。
3. **专属定制建议（建议新建）**：针对项目独有规范输出定制技能蓝图与一键复制的生成指令。

### 架构与实现原则

- **简洁收敛，不过度工程化**：不引入插件化推荐框架、多源适配器、模板管理后台或推荐历史版本对比。
- **复用现有能力，分层单一**：契约以 `proto/skillhub/v1/skillhub.proto` 为准；`mcpserver` 只做协议校验、转换与错误映射，直接复用 `app` / `domain` 用例。
- **直接重构，不留旧兼容**：现有 `mcpserver`、`discovery`、`workspace` 相关函数如有重复或接口不顺手，直接重构统一。

### 非目标

- 不在 skillhub 内置 LLM 配置或聊天界面。
- 不由 MCP 工具直接写入项目工作区文件或自动收录远程 GitHub 仓库。
- 推荐草稿不纳入技能库备份与恢复范围。
- 本地规则探测（Phase 2）、个性化发现排序与预设套装（Phase 3）留待后续演进。

---

## 2. 端到端数据流

```text
1. 用户在「工作区 → 项目」或「发现 → 项目推荐」一键复制内置推荐指令，发给外部 Agent
         │
         ▼
2. 外部 Agent 分析当前项目（go.mod / package.json / AGENTS.md / 目录结构等）
   ├─► 调用现有 search_skills({}) 分页浏览本地技能库
   ├─► （按需）调用 get_skill / read_skill_file 核实候选技能细节
   ├─► （按需）调用新增 search_discovery_skills 检索 skills.sh 真实条目
   └─► 调用新增 submit_project_recommendations 提交推荐草稿
         │
         ▼
3. skillhub MCP Server（Go 后端）
   ├─► 校验路径、数量、文本长度及本地 skillId 有效性
   └─► 按规范化后的 projectPath 覆盖写入本地 SQLite（上限 100 个项目，超限淘汰最旧）
         │
         ▼
4. skillhub 前端（「发现 → 项目推荐」聚合页 / 「工作区 → 项目」提示条）
   ├─► 窗口重新聚焦或手动刷新时拉取推荐数据
   ├─► 前端分别复用 scanProject 与发现页逻辑，比对本地安装状态与已收录状态
   └─► 确认目标目录后逐项调用 manageWorkspaceSkill 安装 / 预览收录 / 复制定制指令
```

---

## 3. MCP 工具设计（仅新增 2 个）

在 [backend/internal/skillhub/mcpserver/server.go](../backend/internal/skillhub/mcpserver/server.go) 中保持 **camelCase** 字段约定：

- **复用现有 `search_skills`**：不另建 `list_skill_catalog`，仅优化 `search_skills` 描述，明确留空参数即可分页遍历全库元数据。

### 3.1 `search_discovery_skills`（新增 · 只读）

复用 [backend/internal/skillhub/app/discovery.go](../backend/internal/skillhub/app/discovery.go) 的 `searchDiscovery`，确保外部推荐全部来自 `skills.sh` 真实条目：

- **输入**：`{ "query": "playwright", "limit": 10 }`（`limit` 范围 1–20，默认 10）
- **输出**：`{ "skills": [{ "id": "...", "name": "...", "source": "owner/repo", "installs": 12450 }] }`
- **异常**：离线或上游不可用时返回可读错误，Agent 可跳过外部推荐继续提交方案。

### 3.2 `submit_project_recommendations`（新增 · 写入草稿）

- **输入**：
  ```json
  {
    "projectPath": "/Users/yueke/go/src/my-new-app",
    "projectName": "my-new-app",
    "sourceClient": "codex",
    "projectTags": ["Go", "React"],
    "summary": "Go + React 全栈项目，建议先装配已有规范并补充 E2E 与项目专属接口技能。",
    "localSkills": [
      { "skillId": "sk_01J...", "priority": "high", "reason": "匹配 React 性能审查场景。" }
    ],
    "discoverySkills": [
      { "provider": "skills.sh", "externalId": "playwright-cli", "name": "playwright", "source": "owner/repo", "reason": "项目有 e2e 目录，本地库暂无对应技能。" }
    ],
    "customProposals": [
      {
        "suggestedName": "my-new-app-api-guide",
        "purpose": "约束本项目的错误码、鉴权中间件与目录分层",
        "keyRules": ["Handler 层不直接操作数据库", "统一错误返回结构"],
        "reason": "项目有内部约定的分层规范，通用技能无法覆盖。"
      }
    ]
  }
  ```
- **校验与防滥用限制**：
  - `projectPath` 必填、绝对路径（`<= 1024` 字符），服务端统一 `filepath.Clean` 并去除尾部 `/`。
  - 长度上限：`projectName <= 200`、`sourceClient <= 64`、`summary <= 1000`、`reason <= 500`、`purpose <= 300`、`keyRules` 单条 `<= 200`（最多 10 条）。
  - 数量上限：`projectTags <= 20`、`localSkills <= 30`、`discoverySkills <= 20`、`customProposals <= 10`。
  - `localSkills` 逐条校验 `skillId` 是否存在于本地库并去重；无效 ID 不入库并在响应中返回 `invalidSkillIds` 供 Agent 修正。
  - `priority` 仅接受 `high` / `medium` / `low`（默认 `medium`）；`provider` 固定为 `skills.sh`。
  - 权限边界：仅写独立草稿表，不改技能库本体与项目工作区文件，随内置 MCP 启用即可提交；实现时同步更新 [README.md](../README.md) 对 MCP 权限范围的说明。
- **输出**：
  ```json
  {
    "recommendationId": "rec_01J...",
    "acceptedLocalCount": 3,
    "invalidSkillIds": [],
    "acceptedDiscoveryCount": 1,
    "acceptedCustomCount": 1
  }
  ```

---

## 4. 数据模型与 RPC 契约

统一定义在 `proto/skillhub/v1/skillhub.proto`，经 `fino build` 生成代码并在扩展点实现。

### 4.1 SQLite 单表：`project_recommendations`

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `TEXT` (PK) | UUID |
| `project_path` | `TEXT` (UNIQUE) | 规范化后的项目绝对路径（同路径直接覆盖更新） |
| `project_name` | `TEXT` | 展示名（缺省取路径末段） |
| `source_client` | `TEXT` | 来源客户端（可选） |
| `project_tags_json` | `TEXT` | JSON 字符串数组 |
| `summary` | `TEXT` | 项目推荐总结 |
| `local_items_json` | `TEXT` | `[{skillId, priority, reason, dismissed}]` |
| `discovery_items_json` | `TEXT` | `[{provider, externalId, name, source, reason, dismissed}]` |
| `custom_proposals_json` | `TEXT` | `[{suggestedName, purpose, keyRules, reason, dismissed}]` |
| `created_at` / `updated_at` | `TIMESTAMP` | 创建与更新时间（表总行数上限 100，写入时淘汰最旧记录） |

### 4.2 前端 RPC（最小 4 个）

1. **`ListProjectRecommendations`**：按 `updated_at DESC` 返回各项目推荐摘要与待处理计数。
2. **`GetProjectRecommendation`**：按 `id` 或 `project_path` 返回推荐详情，并附带本地技能最新元数据（名称、分类、标签、默认版本、是否已删除）。
3. **`DismissProjectRecommendationItem`**：将指定分组下的单条推荐标记为已忽略。
4. **`DeleteProjectRecommendation`**：删除某个项目的推荐记录。

> 不在后端猜测项目工作区子目录：本地安装状态由前端结合 `scanProject` 比对，外部发现条目已收录状态直接复用现有发现页判断逻辑。

---

## 5. 前端入口与页面设计

遵循 `skillhub-frontend` 紧凑工具型风格，复用 `page-detail-shell`、`CopyButton`、详情抽屉与现有安装/收录流程。

### 5.1 入口（一聚合 + 一场景）

1. **聚合页：「发现」侧边栏子项 → `项目推荐`（独立路由 `/discover/recommendations`）**
   - 挂在 [app-layout.tsx](../frontend/app/app-layout.tsx) 的「发现」展开列表中，**不混入** [discovery-boards.ts](../frontend/app/discovery-boards.ts) 的 `skills.sh` 榜单定义。
   - 集中查看所有项目（含尚未添加到工作区的新项目）的推荐方案。
2. **场景入口：「工作区 → 具体项目」内直达**
   - 在 [workspace-page.tsx](../frontend/app/workspace-page.tsx) 选中项目工作区时，对路径做去尾部 `/` 规范化后匹配推荐记录：
     - 有待处理推荐：顶部展示轻量提示条，点击直达对应项目推荐视图；
     - 无技能且无推荐：空态提供「复制 AI 推荐指令」快捷按钮。
3. **MCP 页轻量引导**
   - 在 [mcp-connect.tsx](../frontend/app/mcp-connect.tsx) 保留一句能力说明与跳转链接，不在 [mcp-page.tsx](../frontend/app/mcp-page.tsx) 增加新 Tab。

### 5.2 「项目推荐」页面布局与交互

- **顶部栏**：项目推荐切换器 + 刷新按钮 + **「复制推荐指令」**（选择已有项目工作区或输入绝对路径，一键复制内置默认 Prompt，提示 Agent 不输出密钥与敏感源码）。
- **方案头部**：项目名、路径、来源客户端、更新时间、`projectTags` 胶囊、`summary` 总结、`复制指令重跑`、`删除方案`。
- **主体三层分区**：
  1. **本地技能库 · 可直接装配**
     - 按 `high` → `medium` → `low` 排序，展示技能名、分类/标签、安装状态（基于 `scanProject` 比对）、推荐理由、`查看`、`忽略`；
     - 默认勾选 `high` 且未安装项；
     - 点击 **`安装已选技能 (N)`**：选择或确认目标技能目录（优先匹配已有同路径项目工作区，否则默认 `<projectPath>/.agents/skills` 并允许修改），前端逐项调用现有 `manageWorkspaceSkill({ action: "install", ... })` 并展示逐项安装结果。
  2. **发现推荐 · 建议收录**
     - 展示技能名、来源（`skills.sh · owner/repo`）、推荐理由与已收录状态（复用现有发现页比对逻辑）；
     - 操作：**`预览并收录`**（复用现有发现/GitHub 预览收录弹窗）与 `忽略`。
  3. **专属定制 · 建议新建**
     - 展示 `suggestedName`、`purpose`、推荐理由与 `keyRules`；
     - 操作：**`复制生成指令`**（一键复制含蓝图的 Prompt，贴回 Agent 生成 `SKILL.md`）与 `忽略`。
- **空态与刷新**：
  - 未启用内置 MCP 时引导前往「MCP 服务」；无记录时展示 3 步引导与复制指令按钮。
  - 监听 `window` `focus` 与 `document` `visibilitychange`，切回桌面端窗口时静默刷新推荐列表。

---

## 6. 实施顺序与验证

1. **契约与存储**：更新 `proto/skillhub/v1/skillhub.proto`，运行 `fino build`，补齐 `project_recommendations` 迁移与仓储（含 100 条上限淘汰）。
2. **业务与 MCP 层**：实现推荐校验、覆盖落盘与查询拼装；在 `mcpserver` 更新 `search_skills` 描述，新增 `search_discovery_skills` 和 `submit_project_recommendations` 及单测。
3. **前端实现**：新增 `/discover/recommendations` 页面、侧边栏入口、工作区提示条与 MCP 页轻量引导；同步更新 [README.md](../README.md) 权限说明。
4. **验证**：在 `go/`、`backend/` 运行 `go test ./...`，在 `frontend/` 运行 `npm run build`，并通过真实 MCP 客户端完成一次「分析项目 → 提交推荐 → 页面装配」端到端验证。
