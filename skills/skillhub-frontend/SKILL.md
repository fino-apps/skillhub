---
name: skillhub-frontend
description: SkillHub 项目专属的前端实现与样式基线，叠加在 fino-frontend 之上。用于在 SkillHub 中新增或调整页面时，直接复用现有外壳、语义 token、共享组件、布局类名与验证约定。不用于非 SkillHub 项目，也不替代 frontend-design（大幅重设计）或 fino（契约与生成代码归属）。
---

# SkillHub 前端基线

本 skill 是 `fino-frontend` 在 SkillHub 仓库中的项目锚点层。通用布局原则与交互模式遵循 `fino-frontend`；涉及 `frontend/generated/`、`frontend/app/tool-shell.css`、`console/`、`issues/` 归属遵循 `fino`；涉及 macOS 桌面能力与窗口验证结合 `fino-desktop`。

## 现有复用基线

新增或改动页面前优先复用以下入口，不重复造同类外壳、弹窗或基础样式：

| 层次 | 现有位置 | 关键导出／类名 |
|---|---|---|
| 路由与懒加载 | `frontend/router.tsx` | 路由挂载、`RouteLoading`、`RouteError`、`NotFoundPage` |
| 应用外壳与侧栏 | `frontend/app/app-layout.tsx` | `.desktop-app`、`.desktop-sidebar`、`.desktop-content`、技能库／MCP／发现／工作区导航 |
| 语义 token 与全局基础 | `frontend/app/globals.css` | 浅／深主题与 3 套配色变量、`button` / `button.secondary`、`:focus-visible`、侧栏 `720px` 折叠 |
| 业务共享样式 | `frontend/app/skillhub.css` | `.skillhub-shell`、`.skill-detail-shell`、`.skillhub-heading`、`.skill-tabs`、`.skill-detail-layout`、`.skillhub-search`、`.skillhub-table`、`.skillhub-empty`、`.library-overlays`、`.skillhub-text-button` |
| 共享交互原语 | `frontend/app/skill-ui.tsx`、`frontend/app/loading.tsx` | `Dialog`、`Popover`、`Menu`、`Failure`、`useSkillOperation`、`OperationFeedback`、`Loading` |
| 主题与全局设置 | `frontend/app/theme-toggle.tsx`、`frontend/app/settings-dialog.tsx` | 浅／深切换、`original`／`codex`／`goland` 配色、GitHub 更新与备份恢复弹窗 |
| 平台与目录能力 | `frontend/lib/config.ts`、`frontend/app/library-api.ts` | `isDesktop`、`canPickDirectory`、`backendDirectoryLabel`、`archiveURL` |

## 视觉与布局约定

- **尺度与容器断点。** 侧栏宽 `208px`（`@media (max-width: 720px)` 折叠为 `60px` 图标栏），`.desktop-content` 已声明 `container: app-content / inline-size`，页面内容区重排优先用 `@container app-content`（常用断点：详情双栏 `1000px`，列表与工具栏 `808px`／`648px`／`520px`／`480px`）。列表页用 `.skillhub-shell` 占满可用宽度，详情与配置页用 `.skill-detail-shell`（`max-width: 1120px`）。控件统一 `min-height: 36px`、`border-radius: 6px`，图标统一 `lucide-react`（`strokeWidth={1.7}`）。
- **主题与按钮层级。** 颜色全部走 `globals.css` 语义变量（`--background`、`--surface`、`--surface-muted`、`--surface-recessed`、`--sidebar-*`、`--line`、`--text`、`--muted`、`--accent`、`--accent-strong`、`--primary-button-bg`、`--danger`、`--ok`）。默认 `button` 为实心主按钮，次要按钮用 `button.secondary` 或 `.skillhub-text-button`，低频操作进 `Menu`。
- **共享交互边界。**
  - `Dialog`（原生 `<dialog>`）在关闭时只自动恢复仍在 DOM 中的触发点焦点；若触发点已被删除或卸载，由调用方将焦点移至邻近可操作元素。提交中传 `disableClose` 统一拦截关闭按钮、`Esc` 和遮罩点击。
  - `Popover`／`Menu` 基于原生 `<details>`，适合普通短菜单，不自带视口重算；需跨容器防裁切的自定义锚定浮层由调用方处理视口约束。
  - 批量操作条（`.library-selection`）与浮动提示（`OperationFeedback` `floating`）通过 `createPortal` 挂入 `.library-overlays` 底部悬浮栈。

## 典型页面参照

| 页面类型 | 参照实现（均位于 `frontend/app/`） | 复用重点 |
|---|---|---|
| 技能库列表、筛选与批量栏 | `home-page.tsx` | `.skillhub-search`、`.skillhub-table`、`.library-overlays` |
| 发现榜单与批量入库 | `discover-page.tsx`、`discovery-batch.tsx` | URL `board` 筛选、榜单列结构、逐项批量结果 |
| 工作区管理与回收站 | `workspace-page.tsx`、`workspace-manage.tsx` | 技能库／工作区双向动作、回收站恢复 |
| 详情、版本与差异对比 | `skill-detail.tsx`、`workspace-skill-detail.tsx`、`version-panel.tsx`、`compare-panel.tsx` | `.skill-tabs`、`.skill-detail-layout.is-versions`（`240px` 右栏）、`use-detail-tab-scroll.ts` |
| MCP 分步接入与服务管理 | `mcp-page.tsx` | `.mcp-connect-group`、`.mcp-step-number`、`.mcp-setting`、`<details className="mcp-advanced">` |
| 导入、设置与备份 | `settings-dialog.tsx`、`github-intake.tsx`、`local-intake.tsx`、`library-backup.tsx` | 二级设置返回焦点、预览→冲突→确认→结果 |

## SkillHub 交付核对

- 涉及颜色、边框、选中态或工具栏样式时，在浅／深模式 × `original`、`codex`、`goland` 三套配色下核对对比度与 `:focus-visible`。
- 在 `frontend/` 下运行 `npm run build`；若触及测试覆盖逻辑，同时运行 `npm test`。
- 涉及 Desktop 窄窗口下的主要操作、弹窗、滚动或焦点时，优先在桌面窗口验证；仅验证浏览器视口时在交付中明确说明。
