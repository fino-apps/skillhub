---
name: skillhub-frontend
description: skillhub 项目专属的前端实现与样式基线，叠加在 fino-frontend 之上。用于在 skillhub 中新增或调整页面时，直接复用现有外壳、语义 token、共享组件、布局类名与验证约定。不用于非 skillhub 项目，也不替代 frontend-design（大幅重设计）或 fino（契约与生成代码归属）。
---

# skillhub 前端基线

本 skill 是 `fino-frontend` 在 skillhub 仓库中的项目锚点层。通用布局原则与交互模式遵循 `fino-frontend`；涉及 `frontend/generated/`、`frontend/app/tool-shell.css`、`console/`、`issues/` 归属遵循 `fino`；涉及桌面端（macOS/Windows）能力与窗口验证结合 `fino-desktop`。

## 现有复用基线

样式表在 `frontend/main.tsx` 中按 `globals.css` → `ui.css` → `pages.css` 统一导入，各业务页面不再零散导入 CSS。新增或改动页面前优先复用以下入口，不重复造同类外壳、弹窗或基础样式：

| 层次 | 现有位置 | 关键导出／类名 |
|---|---|---|
| 入口与样式加载 | `frontend/main.tsx`、`frontend/index.html` | `lang="zh-CN"`、三层 CSS 固定顺序导入、首屏主题/配色防闪烁脚本 |
| 路由与兜底页 | `frontend/router.tsx` | 路由懒加载、中文 `RouteLoading`／`RouteError`／`NotFoundPage`（`.route-fallback`） |
| 应用外壳与侧栏 | `frontend/app/app-layout.tsx`、`frontend/app/theme-toggle.tsx` | `.desktop-app`、`.desktop-sidebar`、`.desktop-content`、技能库／MCP／发现／工作区导航、浅/深模式切换 |
| 语义 token 与全局控件 | `frontend/app/globals.css` | 浅／深主题 × 21 套配色（`original`、`goland`、`absolutely`、`ayu`、`catppuccin`、`dracula`、`everforest`、`github`、`gruvbox`、`linear`、`lobster`、`oscurange`、`raycast`、`rose-pine`、`sentry`、`solarized`、`temple`、`tokyo-night`、`vercel`、`vscode-plus`、`xcode`）；`button` / `.secondary` / `.danger` / `.danger-text` / `.text-button`；全局 `input` / `select` / `textarea` / `checkbox` / `radio` / `file`；`:focus-visible`；侧栏 `720px` 折叠；Desktop 顶距收紧 |
| 共享布局与原语样式 | `frontend/app/ui.css` | `.page-shell`、`.page-detail-shell`、`.page-toolbar`（含 `> .action-row` 自动靠右）、`.page-heading`、`.page-detail-heading`、`.detail-back`、`.filter-bar`、`.data-table`（含 `[data-refreshing]`）、`.load-more` / `.list-end-note`、`.empty-state`、`.app-dialog` / `.dialog-actions`、`.form-stack` / `.field-group` / `.field-card` / `.checkbox-row`、`.page-tabs` / `.segmented-control`、`.overlay-stack`（按侧栏宽度居中于主内容区）/ `.selection-bar` / `.operation-feedback`、`.compare-*`、`.code-block` / `.skill-markdown` |
| 页面局部样式 | `frontend/app/pages.css` | 设置/外观、技能库、发现、工作区、详情/版本、MCP、统计各节独立样式与容器断点 |
| 共享交互原语 | `frontend/app/skill-ui.tsx`、`frontend/app/loading.tsx` | `Dialog`、`ConfirmDialog` / `useConfirm`、`Popover`、`Menu`、`SearchInput`、`CopyButton` / `useCopyFeedback`、`Tabs`、`SegmentedControl`、`OverlayStack`、`OperationFeedback`、`useSkillOperation`、`Failure`、`ExportVersionDialog`、`Loading` |
| 全局设置与备份 | `frontend/app/settings-dialog.tsx`、`frontend/app/appearance-settings.tsx` | 侧栏固定入口弹窗、紧凑 `Aa` 配色网格、GitHub 更新设置、排除目录二级子视图、应用备份导出与恢复 |
| 平台与目录能力 | `frontend/lib/config.ts`、`frontend/app/library-api.ts` | `isDesktop`、`canPickDirectory`、`backendDirectoryLabel`、`archiveURL` |

## 视觉、布局与交互约定

- **尺度与命名容器断点。**
  - 侧栏宽 `208px`，仅侧栏外壳和侧栏联动切换走 `@media (max-width: 720px)`（折叠为 `60px` 图标栏）。
  - 内容区重排统一使用命名容器查询，不写内容区 `@media`：
    - `@container app-content`（声明于 `.desktop-content`）：列表、工具栏与表单重排（`808px` / `648px` / `600px` / `560px` / `520px`）。
    - `@container detail-shell`（声明于 `.page-detail-shell`）：详情与 MCP 双栏切单栏（`1000px`）及窄窗正文/工具栏微调（`560px` / `520px`）。
    - `@container version-list`（声明于 `.version-table`）：版本行与 MCP 服务行紧凑重排（`520px` / `480px`）。
  - 列表页用 `.page-shell`（占满可用宽度，页头 `.page-heading` `22px`）；详情与 MCP 配置页用 `.page-detail-shell`（`max-width: 1120px`，页头 `.page-detail-heading` `28px`）。控件统一 `36px` 高、`6px` 圆角；图标统一 `lucide-react`（`strokeWidth={1.7}`）。
- **主题、按钮层级与表单作用域。**
  - 颜色与阴影全部走 `globals.css` 语义变量（`--background`、`--surface`、`--surface-muted`、`--surface-recessed`、`--sidebar-*`、`--line`、`--text`、`--muted`、`--accent`、`--accent-strong`、`--on-accent`、`--primary-button-*`、`--danger`、`--danger-strong`、`--on-danger`、`--ok`、`--shadow-overlay`、`--shadow-dialog`、`--backdrop`）。
  - 默认 `button` 为实心主按钮（同一工具栏保留唯一主操作），次要按钮用 `.secondary` 或 `.text-button`，危险主确认用 `.danger`，次要/菜单危险项用 `.danger-text`，低频操作进 `Menu`。
  - 全局表单样式直接定义在 `globals.css` 顶层（显式区分文本/下拉、复选/单选与文件输入），不依赖 `.page-shell` 祖先，确保 `SettingsDialog` 等外壳级与 Portal 弹窗样式一致。
- **共享交互边界与项目红线。**
  - **确认操作统一走 `useConfirm()` / `ConfirmDialog`**，禁止业务页面新增原生 `window.confirm` / `alert`。
  - **弹窗关闭与底部操作栏**：提交或异步执行中必须传 `disableClose={busy}`（表单子组件通过 `onBusyChange` 回传）；底部统一使用 `.dialog-actions`（取消／次要按钮在左，主操作或 `.danger` 确认在右）。`Dialog` 关闭时自动恢复仍在 DOM 中的触发点焦点；触发点被删除时由调用方接管焦点。
  - **单悬浮栈与反馈分级**：页面级浮动提示（`OperationFeedback floating`）与批量栏（`.selection-bar`）必须合入同一个 `<OverlayStack>`；`useSkillOperation` 对纯成功 `notice` 默认 4 秒自动消失，报错、导出路径及带撤销/跳转动作的提示常驻至用户关闭。弹窗内的反馈渲染非浮动内联 `OperationFeedback`，避免盖住弹窗底部按钮。
  - **搜索、复制、选项卡与菜单**：搜索框统一用 `SearchInput`（内置 IME 合成保护）；剪贴板复制统一用 `CopyButton` / `useCopyFeedback`（2 秒自动复位与状态播报）；页面级多视图用 `Tabs` 并同步 URL 查询参数，弹窗内模式切换用 `SegmentedControl`；`Menu` / `Popover` 在底部空间不足时自动切为 `data-placement="top"` 向上展开；自定义锚定浮层（如 `ProjectIconPicker`）同时监听 `resize` 与捕获阶段 `scroll`。
  - **禁止跨业务借用私有类名**：通用表单用 `.form-stack` / `.field-group` / `.field-card` / `.checkbox-row`，通用分段区域用 `.section-panel` / `.version-table`，异步状态统一用 `<Loading>`。

## 典型页面参照

| 页面类型 | 参照实现（均位于 `frontend/app/`） | 复用重点 |
|---|---|---|
| 技能库列表、筛选与批量栏 | `home-page.tsx` | `SearchInput`、`.filter-bar`、`.data-table`、`OverlayStack`、`useConfirm`、快捷入口隐藏与恢复 |
| 发现榜单与批量入库 | `discover-page.tsx`、`discovery-batch.tsx` | URL `board` / `q` / `uninstalled` 筛选、已收录直达徽章、单一 `OverlayStack`、自动扫描与完成自清理、快捷入口隐藏与恢复 |
| 工作区管理、多目标安装与回收站 | `workspace-page.tsx`、`workspace-manage.tsx`、`workspace-install.tsx` | 技能库／工作区双向动作、多选目标位置弹窗、单一 `OverlayStack` 合并撤销提示与批量栏、回收站恢复 |
| 使用统计 | `stats-page.tsx` | 进入视图按 5 分钟冷却期自动扫描、柱状图下钻与返回区间、辅助分布 `<details>` |
| 详情、版本与差异对比 | `skill-detail.tsx`、`workspace-skill-detail.tsx`、`version-panel.tsx`、`compare-panel.tsx` | `.detail-back`、`Tabs`（同步 URL）、`.detail-layout.has-sidebar`、`use-detail-tab-scroll.ts`、依赖目录忽略／CRLF 容忍／大文件预览保护、`CompareResults` |
| MCP 分步接入与服务管理 | `mcp-page.tsx` | `.mcp-connect-group`、`.mcp-step-number`、`.mcp-setting`、`<details className="mcp-advanced">`、`CopyButton`、`useConfirm` |
| 导入、设置与备份 | `settings-dialog.tsx`、`github-intake.tsx`、`local-intake.tsx`、`library-backup.tsx` | 二级设置（如排除目录）返回焦点、`onBusyChange` 透传 `disableClose`、预览→冲突→确认→结果 |

## skillhub 交付核对

- 涉及颜色、边框、选中态、代码／差异预览或工具栏样式时，在浅／深模式及代表性配色（如 `original`、`goland`、`github`、`dracula` 等）下核对对比度与 `:focus-visible`。
- 在 `frontend/` 下运行 `npm run build` 与 `npm test`。
- 涉及 Desktop 窄窗口下的主要操作、弹窗、滚动或焦点时，优先在桌面窗口验证；仅验证浏览器视口时在交付中明确说明。
- 需要更新 README 截图与 GIF（`docs/images/skillhub-*.png` / `*.gif`）时，遵循 [README 截图与 GIF 更新方案](references/readme-media.md)。
