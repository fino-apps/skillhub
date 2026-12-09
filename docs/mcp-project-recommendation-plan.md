# MCP 协同项目技能推荐设计方案（Phase 1）

## 1. 背景与目标

当用户在 SkillHub 中积累了较多技能，或新建 / 接手一个项目时，手动在本地技能库和发现页中筛选适配该项目的技能成本较高。同时，SkillHub 是本地优先的桌面工具，不适合强行内置大模型 API Key 配置或将项目源码上传至第三方模型。

利用已接入的 SkillHub MCP Server，可以由用户日常使用的外部 AI Agent（Codex、Claude Code、Gemini CLI、Antigravity 等）读取当前项目上下文并完成推理，将结构化的推荐方案回传至 SkillHub；SkillHub 桌面端提供「项目推荐」页面，用于审阅方案、查看差异、一键装配到工作区或跳转收录。

### Phase 1 目标

1. **三层推荐覆盖**：在同一份项目推荐方案中，同时覆盖：
   - **本地技能库（可直接装配）**：匹配本地已收录技能，支持勾选并一键安装到目标项目工作区。
   - **发现页外部源（建议收录）**：通过 SkillHub 后端代理查询 `skills.sh` 真实条目，避免 AI 编造链接，支持预览收录并装入工作区。
   - **专属定制建议（建议新建）**：针对项目独有规范（通用技能无法覆盖），给出定制技能蓝图和一键复制的生成指令。
2. **安全可控**：AI 仅通过 MCP 提交“推荐草稿”，不直接修改项目工作区文件，也不修改技能库元数据；最终安装和收录动作全部由用户在 UI 中确认执行。
3. **零 LLM 配置成本**：完全复用外部 Agent 的模型与项目上下文能力。

### 非目标（Phase 1 不做）

- 不在 SkillHub 内置 LLM API Key 管理或聊天对话框。
- 不由 MCP 工具直接向项目工作区写入技能文件或自动收录远程 GitHub 仓库。
- 不做跨设备云端画像或复杂的协同过滤算法（本地规则探测和个性化发现重排留待 Phase 2 / 3）。
- 不影响 [mcp-integration-plan.md](mcp-integration-plan.md) 中当前的 Codex 只读连接主线验收；本方案作为主线稳定后的增量能力推进。

---

## 2. 整体流程与数据流

```text
1. 用户在 SkillHub「项目推荐」页选择项目路径（或直接在新项目里对 Agent 开口）
   └─► 一键复制带上下文的推荐指令，发给 Codex / Claude Code / Antigravity
         │
         ▼
2. 外部 AI Agent 分析项目（读取 go.mod / package.json / AGENTS.md / 目录结构等）
   ├─► 调用 list_skill_catalog 获取本地技能库轻量目录
   ├─► （按需）调用 get_skill / read_skill_file 核实候选技能细节
   ├─► （按需）调用 search_discovery_skills 检索 skills.sh 真实外部技能
   └─► 调用 submit_project_recommendations 提交三层推荐方案
         │
         ▼
3. SkillHub MCP Server（Go 后端）
   ├─► 校验本地 skillId 是否存在、规范化项目路径、截断超长文本与数量上限
   └─► 将推荐草稿写入本地 SQLite
         │
         ▼
4. SkillHub「项目推荐」页（React 前端）
   ├─► 窗口重新聚焦或手动刷新时拉取最新推荐记录
   ├─► 关联本地技能库与项目工作区当前状态（未安装 / 已安装 / 有差异）
   └─► 用户勾选 → 一键安装到工作区 / 预览收录外部技能 / 复制定制生成指令
```

---

## 3. MCP 工具设计

在现有 [backend/internal/skillhub/mcpserver/server.go](../backend/internal/skillhub/mcpserver/server.go) 基础上增量扩展，参数字段统一沿用现有 **camelCase** 风格。

### 3.1 `list_skill_catalog`（新增 · 只读）

现有 `search_skills` 需要先提供关键词或标签，Agent 难以一次看清全库概览。新增轻量目录工具，供推荐场景一次性拉取索引：

- **输入参数**：
  ```json
  {
    "pageSize": 100,
    "pageToken": ""
  }
  ```
- **返回结构**：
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
- **说明**：不返回正文文件内容和冗长描述，控制单次响应 Token 开销；Agent 选中候选后可按需调用 `get_skill` 或 `read_skill_file` 复核。

### 3.2 `search_discovery_skills`（新增 · 只读）

直接复用现有 [backend/internal/skillhub/app/discovery.go](../backend/internal/skillhub/app/discovery.go) 中的 `searchDiscovery`（查询 `https://skills.sh/api/search`），让 AI 基于真实外部目录做推荐，防止幻觉链接。

- **输入参数**：
  ```json
  {
    "query": "playwright",
    "limit": 10
  }
  ```
- **返回结构**：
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
- **边界**：当本机离线或 `skills.sh` 不可达时返回明确可读错误，Agent 可跳过外部推荐并仅基于本地库和定制建议提交方案。

### 3.3 `submit_project_recommendations`（新增 · 写入草稿）

接收 AI 生成的项目推荐方案并持久化，供前端页面渲染。

- **输入参数**：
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
- **服务端校验与防幻觉规则**：
  - `projectPath` 必填，需为规范化的本地绝对路径（拒绝空值或相对路径）。
  - 数量上限：`localSkills` 最多 30 条、`discoverySkills` 最多 20 条、`customProposals` 最多 10 条、`projectTags` 最多 20 个，防止异常大 payload 污染本地库。
  - `localSkills` 逐条校验 `skillId` 是否存在于本地数据库并去重：
    - 存在：入库；
    - 不存在：不入库，并在工具返回结果中列出 `invalidSkillIds`，便于 AI 立即感知并修正，而不是静默失败。
  - `priority` 仅接受 `high` / `medium` / `low`（默认 `medium`）。
- **返回结构**：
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

## 4. 权限边界与安全约束

1. **只写推荐草稿，不触碰核心数据**：
   - `submit_project_recommendations` 仅写入独立的推荐记录表，**不修改**技能库本体、**不修改**技能元数据、**不读写**用户项目工作区文件。
2. **授权策略（待确认，详见第 8 节）**：
   - **方案 A（推荐）**：推荐草稿写入风险极低，可在内置 MCP 启用时默认允许，或在 `连接客户端` 页提供一个独立小开关「允许客户端提交项目推荐」（默认开启）。
   - **方案 B（更保守）**：统一复用现有「允许修改元数据」写权限开关，未开启时拒绝 `submit_project_recommendations`。
3. **数据脱敏与隐私**：
   - Prompt 模板中明确提示 Agent 仅输出技术栈特征和规则摘要，不要把密钥、环境变量值或业务敏感源码写入 `summary` / `reason`。

---

## 5. 数据模型与契约草案

按 `AGENTS.md` 约定，模型与 RPC 契约统一定义在 `proto/skillhub/v1/skillhub.proto` 中，经 `fino build` 生成代码并在扩展点实现。

### 5.1 存储模型（SQLite）

采用「按 `project_path` 覆盖更新（保留最新一次）或按时间保留历史」两种策略中的**按 `project_path` 维护最新方案**作为 Phase 1 默认模型（结构最简洁，避免同一项目堆积大量过期推荐）：

- **`project_recommendations` 表**：
  - `id` (UUID, PK)
  - `project_path` (TEXT, UNIQUE, 规范化后的绝对路径)
  - `project_name` (TEXT)
  - `source_client` (TEXT, 可选，如 `codex` / `claude` / `antigravity`)
  - `project_tags_json` (TEXT, JSON 数组)
  - `summary` (TEXT)
  - `local_items_json` (TEXT, 存 `{skillId, priority, reason, dismissed}`)
  - `discovery_items_json` (TEXT, 存 `{provider, externalId, name, source, reason, dismissed}`)
  - `custom_proposals_json` (TEXT, 存 `{suggestedName, purpose, keyRules, reason, dismissed}`)
  - `created_at` / `updated_at` (TIMESTAMP)

> 注：如果用户希望保留同一项目的多次历史推荐对比，可改为去掉 `project_path` 唯一约束并按 `updated_at DESC` 列表展示（见第 8 节待确认项）。

### 5.2 前端 RPC 接口（Fino HTTP/RPC）

1. `ListProjectRecommendations`：获取所有项目的推荐摘要列表（按更新时间倒序，含各分组待处理条数）。
2. `GetProjectRecommendation`：获取单个项目的推荐详情，后端实时拼装：
   - 本地技能最新元数据（名称、分类、标签、默认版本、是否已被删除）；
   - 目标项目工作区的实时安装状态（`not_installed` / `installed` / `diff`）；
   - 外部发现条目是否已经收录到本地库。
3. `DismissProjectRecommendationItem`：将某条推荐标记为“已忽略”，不再默认勾选或展示。
4. `DeleteProjectRecommendation`：删除某个项目的推荐记录。

> 安装本地技能到工作区、预览并收录外部发现技能，**全部直接复用现有 RPC 与前端弹窗/流程**，不重复造轮子。

---

## 6. 前端页面设计与交互细节

遵循 `skillhub-frontend` 紧凑工具型风格，复用 `page-detail-shell`、`Tabs`、`CopyButton`、抽屉详情和工作区安装确认流程。

### 6.1 入口位置

1. **主视图**：在 [frontend/app/mcp-page.tsx](../frontend/app/mcp-page.tsx) 顶部 `Tabs` 增加第三个页签：
   - `连接客户端` | `管理其他服务` | **`项目推荐`**（当有待处理的推荐方案时，页签可显示轻量数量徽标）
2. **工作区联动**：在 [frontend/app/workspace-page.tsx](../frontend/app/workspace-page.tsx) 选中某个项目工作区时，若匹配到同 `projectPath` 的待处理推荐，在工作区顶部展示一条轻量提示条（例如：`收到来自 Codex 的 4 条技能推荐 · 查看方案`），点击直达对应项目推荐视图。

### 6.2 页面布局

- **顶部栏（发起与切换）**：
  - 左侧：已有推荐的项目切换下拉（或紧凑侧栏列表） + 刷新按钮；
  - 右侧：**「生成推荐指令」**操作区：支持选择已有项目工作区或输入本地项目路径，一键复制标准化 Prompt（`CopyButton`）。
- **方案头部（项目画像）**：
  - 项目名称、完整路径、来源客户端、更新时间；
  - 特征标签（`projectTags` 胶囊）与一句话总结（`summary`）；
  - 操作按钮：`重新复制指令`、`删除此方案`。
- **主体内容（三层分区）**：
  1. **本地技能库 · 可直接装配**
     - 按优先级（`推荐优先` / `可选增强`）排序；
     - 每行显示：复选框 + 技能名 + 分类/标签 + 工作区状态徽章（`未安装` / `已安装` / `版本有差异`）+ 推荐理由 + `查看` / `忽略`；
     - 默认勾选「`high` 优先级且 `未安装`」的条目；
     - 区块底部提供主按钮 **`安装已选技能到工作区 (N)`**，点击后复用现有工作区安装与差异预览弹窗。
  2. **发现推荐 · 建议收录**
     - 每行显示：技能名 + 来源（如 `skills.sh · owner/repo`）+ 推荐理由 + 状态（`未收录` / `已在本地库`）；
     - 操作按钮：**`预览并收录`**（直接复用现有发现/GitHub 预览收录流程；收录完成后状态刷新为已在本地库，可直接装配）与 `忽略`。
  3. **专属定制 · 建议新建**
     - 卡片展示：`suggestedName`、`purpose`、推荐理由、`keyRules` 要点列表；
     - 操作按钮：**`复制生成指令`**（一键复制含该蓝图的 Prompt，用户贴回 Agent 即可在当前项目生成规范的 `SKILL.md`）与 `忽略`。

### 6.3 页面状态与刷新机制

- **未启用内置 MCP**：显示引导空态，提供直达「连接客户端」按钮。
- **已启用但无推荐记录**：展示 3 步极简引导 + 项目路径选择 + 一键复制推荐指令按钮。
- **自动感知新提交**：监听 `window` 的 `focus` 与 `document` 的 `visibilitychange` 事件，用户从终端/IDE 切回 SkillHub 窗口时自动静默刷新一次推荐列表，兼顾实时感与实现简洁度。

---

## 7. 后续演进路线（Phase 2 / 3 预览）

本方案的数据模型和页面结构为后续阶段预留了平滑演进空间：

- **Phase 2（本地项目探测，离线可用）**：工作区扫描项目目录时，后端本地解析 `go.mod`、`package.json`、`pyproject.toml`、`fino.yaml` 等清单文件提取技术栈标签，在不依赖外部 Agent 的情况下也能直接生成本地规则推荐。
- **Phase 3（个性化偏好与技能套装）**：统计用户高频安装的技能、MCP 读取频次及忽略记录，在「发现」页增加个性化排序；同时支持把一套满意的项目推荐保存为可复用的技能预设（Preset/Bundle），新建同类项目一键装配。

---

## 8. 待确认细节（评审清单）

在进入 Proto 修改与代码实现前，建议先确认以下 4 个细节：

1. **权限开关归属**：`submit_project_recommendations` 是独立默认开启的小开关（因仅写草稿表、不改技能库和项目文件），还是必须打开现有的「允许修改元数据」总开关才允许提交？
2. **同项目历史记录**：同一个 `projectPath` 再次提交推荐时，是直接**覆盖为最新方案**（界面最清爽），还是保留多次历史记录？
3. **外部发现范围**：Phase 1 的 `discoverySkills` 是否先严格限定通过 `search_discovery_skills`（`skills.sh`）查到的真实条目，还是也允许 AI 附带公开 GitHub 仓库地址（后端校验可访问性）？
4. **Prompt 模板管理**：一键复制给 Agent 的推荐指令，Phase 1 是否先内置一份默认模板（支持用户直接复制），后续有需要再开放自定义模板？
