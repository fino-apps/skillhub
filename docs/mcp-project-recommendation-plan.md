# MCP 协同项目技能推荐设计方案（Phase 1）

## 1. 背景与目标

当用户在 SkillHub 中积累了较多技能，或新建 / 接手一个项目时，手动在本地技能库与发现页中筛选适配该项目的技能成本较高。SkillHub 是本地优先的桌面工具，不内置大模型 API Key 配置，也不主动将项目源码上传至第三方模型。

利用已接入的 SkillHub MCP Server，由用户日常使用的外部 AI Agent（Codex、Claude Code、Gemini CLI、Antigravity 等）读取当前项目上下文并完成推理，将结构化的推荐方案回传至 SkillHub；SkillHub 桌面端负责可视化审阅、差异核对、一键装配到工作区或跳转收录。

### Phase 1 目标

1. **三层推荐覆盖**：在同一份项目推荐方案中统一呈现三类供给：
   - **本地技能库（可直接装配）**：匹配本地已收录技能，支持勾选并一键安装到目标项目工作区。
   - **发现页外部源（建议收录）**：复用现有 `skills.sh` 搜索能力，仅推荐真实存在的外部条目，支持预览收录并装入工作区。
   - **专属定制建议（建议新建）**：针对项目独有规范给出定制技能蓝图与一键复制的生成指令。
2. **安全可控**：AI 仅通过 MCP 提交推荐草稿，不直接修改项目工作区文件，也不修改技能库元数据；安装与收录全部由用户在 UI 中确认执行。
3. **零 LLM 配置成本**：完全复用外部 Agent 的模型与项目上下文能力。

### 架构与实现原则

- **简洁收敛，不过度工程化**：只建最小闭环，不做多余抽象层（不引入插件化推荐引擎、多源适配器框架、模板管理系统或推荐历史版本对比）。
- **分层清晰，单一职责**：契约以 `proto/skillhub/v1/skillhub.proto` 为准；`mcpserver` 只做 MCP 协议参数转换与错误映射，直接复用 `app` / `domain` 现有业务逻辑，不另起平行实现。
- **直接重构，不背旧兼容包袱**：如现有 `mcpserver`、`discovery`、`workspace` 辅助函数存在重复或接口不顺手，直接重构收敛，不保留过渡兼容层。

### 非目标（Phase 1 不做）

- 不在 SkillHub 内置 LLM 配置或内置聊天窗口。
- 不由 MCP 工具直接写入项目工作区文件或自动收录远程 GitHub 仓库。
- 不做跨设备画像或协同过滤（本地规则探测、个性化排序与预设套装留待后续阶段）。
- 不干扰 [mcp-integration-plan.md](mcp-integration-plan.md) 的现有主线验收节奏。

---

## 2. 整体流程与数据流

```text
1. 用户在「工作区 → 项目」或「发现 → 项目推荐」复制推荐指令（或直接在新项目里对 Agent 开口）
   └─► 发送给 Codex / Claude Code / Gemini CLI / Antigravity
         │
         ▼
2. 外部 AI Agent 分析当前项目（读取 go.mod / package.json / AGENTS.md / 目录结构等）
   ├─► 调用 list_skill_catalog 获取本地技能库轻量目录
   ├─► （按需）调用 get_skill / read_skill_file 核实候选技能细节
   ├─► （按需）调用 search_discovery_skills 检索 skills.sh 真实外部技能
   └─► 调用 submit_project_recommendations 提交三层推荐方案（仅存草稿）
         │
         ▼
3. SkillHub MCP Server（Go 后端）
   ├─► 校验本地 skillId 是否存在、规范化项目路径与数量上限
   └─► 按 projectPath 覆盖写入本地 SQLite（保留最新方案）
         │
         ▼
4. SkillHub 前端（「发现 → 项目推荐」聚合页 / 「工作区 → 项目」提示条）
   ├─► 窗口重新聚焦或手动刷新时拉取最新推荐记录
   ├─► 实时关联本地技能元数据与该项目工作区安装状态
   └─► 用户勾选 → 一键安装到工作区 / 预览收录外部技能 / 复制定制生成指令
```

---

## 3. MCP 工具设计

在 [backend/internal/skillhub/mcpserver/server.go](../backend/internal/skillhub/mcpserver/server.go) 中增量新增 3 个工具，字段命名统一沿用现有 **camelCase** 约定。

### 3.1 `list_skill_catalog`（只读）

一次性返回本地技能库的轻量索引，解决 `search_skills` 必须先猜关键词的问题：

- **输入**：
  ```json
  {
    "pageSize": 100,
    "pageToken": ""
  }
  ```
- **输出**：
  ```json
  {
    "categories": ["frontend", "backend", "security"],
    "tags": ["fino", "react", "go", "playwright"],
    "skills": [
      {
        "id": "sk_01J...",
        "name": "fino-frontend",
        "purpose": "按既定紧凑工具风格构建和优化 Fino 业务前端",
        "category": "frontend",
        "tags": ["fino", "react"],
        "defaultVersionId": "ver_01J..."
      }
    ],
    "nextPageToken": ""
  }
  ```
- **实现说明**：不返回正文内容，控制单次响应体积；需要详情时由 Agent 按需调用现有 `get_skill` / `read_skill_file`。

### 3.2 `search_discovery_skills`（只读）

直接复用 [backend/internal/skillhub/app/discovery.go](../backend/internal/skillhub/app/discovery.go) 的 `searchDiscovery`（查询 `https://skills.sh/api/search`），确保外部推荐全部来自真实条目，杜绝幻觉链接：

- **输入**：
  ```json
  {
    "query": "playwright",
    "limit": 10
  }
  ```
- **输出**：
  ```json
  {
    "skills": [
      {
        "id": "playwright-cli",
        "name": "playwright",
        "source": "owner/repo",
        "installs": 12450
      }
    ]
  }
  ```
- **边界**：离线或上游不可用时返回清晰错误提示，Agent 可跳过外部推荐，继续基于本地库与定制建议提交方案。

### 3.3 `submit_project_recommendations`（写入草稿）

接收 AI 生成的项目推荐方案并按 `projectPath` 覆盖落盘：

- **输入**：
  ```json
  {
    "projectPath": "/Users/yueke/go/src/my-new-app",
    "projectName": "my-new-app",
    "sourceClient": "codex",
    "projectTags": ["Go", "React", "PostgreSQL"],
    "summary": "Go + React 全栈项目，建议先装配已有工程规范，并补充 E2E 与项目专属接口技能。",
    "localSkills": [
      {
        "skillId": "sk_01J...",
        "priority": "high",
        "reason": "检测到前端使用 React，可用于排查渲染瀑布与包体积问题。"
      }
    ],
    "discoverySkills": [
      {
        "provider": "skills.sh",
        "externalId": "playwright-cli",
        "name": "playwright",
        "source": "owner/repo",
        "reason": "项目包含 e2e 测试目录，本地库暂无浏览器自动化技能。"
      }
    ],
    "customProposals": [
      {
        "suggestedName": "my-new-app-api-guide",
        "purpose": "约束本项目的错误码、鉴权中间件与分层约定",
        "keyRules": [
          "Handler 层不直接访问数据库",
          "所有外部接口统一返回标准错误结构",
          "新增接口同步更新 OpenAPI 定义"
        ],
        "reason": "项目存在内部约定的目录与错误码体系，通用技能无法覆盖。"
      }
    ]
  }
  ```
- **校验与防幻觉规则**：
  - `projectPath` 必填且必须为绝对路径，服务端先做 `filepath.Clean` 规范化。
  - 上限控制：`localSkills <= 30`、`discoverySkills <= 20`、`customProposals <= 10`、`projectTags <= 20`。
  - `localSkills` 逐项校验 `skillId` 是否存在于本地库并去重；不存在的 ID 不入库并在响应中返回 `invalidSkillIds`，方便 Agent 立即修正。
  - `priority` 仅接受 `high` / `medium` / `low`（默认 `medium`）。
  - `discoverySkills` 的 `provider` 在 Phase 1 固定收敛为 `skills.sh`。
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

## 4. 权限边界与收敛决策

为保持体验顺畅同时不越界，Phase 1 直接按以下决策收敛：

1. **权限归属**：`submit_project_recommendations` 仅写入独立的推荐草稿表，**不修改技能库本体，也不修改项目工作区文件**，因此随内置 MCP 启用即可调用，不绑定到「允许修改元数据」的高风险写开关，也不额外增加复杂权限矩阵。
2. **覆盖策略**：同一 `projectPath` 再次提交时直接覆盖为最新方案，不保留多版本历史记录，避免列表冗余。
3. **外部源范围**：Phase 1 的 `discoverySkills` 仅接受来自 `skills.sh`（经 `search_discovery_skills` 检索）的真实条目，不引入任意外部 URL 抓取。
4. **Prompt 模板**：前端内置 1 份简洁、带项目路径的默认推荐指令模板，支持一键复制，不做模板管理功能。
5. **隐私约束**：默认推荐指令中明确要求 Agent 仅提炼技术栈特征与规范要点，不写入密钥、环境变量值或业务敏感源码。

---

## 5. 数据模型与契约设计

所有模型与 RPC 统一定义在 `proto/skillhub/v1/skillhub.proto`，经 `fino build` 生成代码并在扩展点实现。

### 5.1 存储模型（SQLite）

单表 `project_recommendations`，结构简洁无多余关联表：

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `TEXT` (PK) | UUID |
| `project_path` | `TEXT` (UNIQUE) | 规范化后的项目绝对路径 |
| `project_name` | `TEXT` | 项目展示名（缺省取路径末段） |
| `source_client` | `TEXT` | 来源客户端标识（可选） |
| `project_tags_json` | `TEXT` | JSON 字符串数组 |
| `summary` | `TEXT` | 项目推荐总结 |
| `local_items_json` | `TEXT` | `[{skillId, priority, reason, dismissed}]` |
| `discovery_items_json` | `TEXT` | `[{provider, externalId, name, source, reason, dismissed}]` |
| `custom_proposals_json` | `TEXT` | `[{suggestedName, purpose, keyRules, reason, dismissed}]` |
| `created_at` / `updated_at` | `TIMESTAMP` | 创建与更新时间 |

### 5.2 前端 RPC 接口（最小集合）

1. **`ListProjectRecommendations`**：按 `updated_at DESC` 返回各项目推荐摘要（含各分组待处理数量），供聚合页和工作区提示条复用。
2. **`GetProjectRecommendation`**：按 `id` 或 `project_path` 返回单项目完整推荐视图，服务端实时拼装：
   - 本地技能最新元数据（名称、分类、标签、默认版本、是否已删除）；
   - 目标项目工作区的实时安装状态（`not_installed` / `installed` / `diff`）；
   - 外部发现条目是否已在本地库收录。
3. **`DismissProjectRecommendationItem`**：按分组与条目键将某条推荐标记为已忽略。
4. **`DeleteProjectRecommendation`**：删除某个项目的推荐记录。

> 安装本地技能到工作区、预览并收录外部发现技能，全部直接复用现有 RPC 与前端弹窗组件，不新增重复接口。

---

## 6. 前端入口与页面设计

遵循 `skillhub-frontend` 紧凑工具型风格，复用 `page-detail-shell`、`CopyButton`、详情抽屉和工作区安装预览流程。

### 6.1 导航入口（一聚合 + 一场景）

基于现有侧边栏结构（[frontend/app/app-layout.tsx](../frontend/app/app-layout.tsx)），不新增一级导航，也不把业务列表塞进「MCP 服务」配置页：

1. **聚合总入口：「发现」侧边栏子项 → `项目推荐`**
   - 在 `发现` 展开的子榜单列表中新增 `项目推荐` 子项（路由可复用 `/discover?board=recommended` 或独立视图切换，保持侧边栏视觉一致）。
   - 集中展示**所有项目**的推荐方案，包括尚未手动添加到工作区侧边栏的新项目；后续 Phase 3 的个性化推荐也可平滑演进于此。
2. **场景入口：「工作区 → 具体项目」内直达**
   - 在 [frontend/app/workspace-page.tsx](../frontend/app/workspace-page.tsx) 选中某个项目工作区时：
     - 若匹配到同 `projectPath` 的待处理推荐，在项目页顶部展示轻量提示条（例如：`收到来自 Codex 的 4 条技能推荐 · 查看方案`），点击直接展开或跳转至该项目推荐方案；
     - 若项目工作区尚无技能且无推荐记录，在空态中提供一键「复制 AI 推荐指令」快捷入口。
3. **MCP 页轻量引导**
   - 在 [frontend/app/mcp-connect.tsx](../frontend/app/mcp-connect.tsx) 中仅保留一句能力提示与跳转链接（连接后可在「发现 → 项目推荐」或项目工作区中使用），不在 [frontend/app/mcp-page.tsx](../frontend/app/mcp-page.tsx) 增加第三个 Tab。

### 6.2 「项目推荐」页面布局

- **顶部栏**：
  - 左侧：项目推荐切换选择器（按更新时间倒序） + 手动刷新按钮；
  - 右侧：**「生成推荐指令」**：选择已有项目工作区或输入本地项目路径，一键复制内置 Prompt（`CopyButton`）。
- **方案头部（项目画像）**：
  - 项目名称、完整路径、来源客户端、更新时间；
  - `projectTags` 特征胶囊 + `summary` 一句话总结；
  - 快捷操作：`复制指令重跑`、`删除方案`。
- **主体三层分区**：
  1. **本地技能库 · 可直接装配**
     - 按 `high` → `medium` → `low` 排序；
     - 每行包含：复选框、技能名、分类/标签、工作区状态徽章（`未安装` / `已安装` / `版本有差异`）、推荐理由、`查看`、`忽略`；
     - 默认勾选「`high` 且 `未安装`」项；
     - 区块主按钮：**`安装已选技能到工作区 (N)`**（直接复用现有工作区安装与差异预览弹窗）。
  2. **发现推荐 · 建议收录**
     - 每行包含：技能名、来源（`skills.sh · owner/repo`）、推荐理由、状态（`未收录` / `已在本地库`）；
     - 操作按钮：**`预览并收录`**（复用现有发现/GitHub 预览收录流程；收录完成后状态刷新为已在本地库）与 `忽略`。
  3. **专属定制 · 建议新建**
     - 展示 `suggestedName`、`purpose`、推荐理由与 `keyRules` 规则要点；
     - 操作按钮：**`复制生成指令`**（一键复制含该蓝图的标准化 Prompt，贴回 Agent 即可在当前项目生成 `SKILL.md`）与 `忽略`。

### 6.3 页面状态与刷新

- **内置 MCP 未启用**：展示简洁空态与直达「MCP 服务」的引导按钮。
- **已启用但无推荐记录**：展示 3 步极简引导 + 项目路径选择 + 一键复制推荐指令按钮。
- **自动感知新提交**：监听窗口 `focus` 与 `visibilitychange`，从终端/IDE 切回 SkillHub 时自动静默刷新一次推荐列表，无需引入 WebSocket。

---

## 7. 后续演进（Phase 2 / 3）

- **Phase 2（离线本地探测）**：项目工作区扫描时，后端本地解析 `go.mod`、`package.json`、`pyproject.toml`、`fino.yaml` 等清单提取技术栈特征，离线也可生成本地规则推荐。
- **Phase 3（个性化发现与技能预设）**：基于本地高频安装与 MCP 读取统计对「发现」页做个性化排序，并支持将满意的项目推荐保存为可复用的技能套装（Bundle）。

---

## 8. 实施拆分建议

1. **契约与存储**：在 `proto/skillhub/v1/skillhub.proto` 定义推荐模型与 4 个 RPC，运行 `fino build` 生成代码，补齐 SQLite 迁移与仓储实现。
2. **领域与应用层**：实现推荐入库校验（路径规范化、ID 校验、覆盖更新）及详情拼装（关联技能元数据与工作区安装状态）。
3. **MCP 适配层**：在 `mcpserver` 新增 `list_skill_catalog`、`search_discovery_skills`、`submit_project_recommendations`，补充单元测试。
4. **前端页面与联动**：接入「发现 → 项目推荐」聚合页、「工作区 → 项目」提示条与 MCP 页引导，复用现有安装与预览收录组件。
5. **验证**：分别在 `go/`、`backend/` 运行 `go test ./...`，在 `frontend/` 运行 `npm run build`，并通过真实 MCP 客户端完成一次端到端推荐与装配验证。
