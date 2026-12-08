---
name: fino-frontend
description: 按 SkillHub 既定的紧凑工具型前端设计统一布局、主题和交互。用于新增或调整 SkillHub 业务页面、复用外壳与共享控件，以及完善列表、表单、弹窗、详情和窄窗口／Desktop 交互。不用于大幅视觉重设计（改用 frontend-design）、纯 React 性能排查（改用 vercel-react-best-practices）或纯契约与生成代码维护（改用 fino）。
---

# SkillHub 前端规范

常规新增页面和局部调整直接沿用 SkillHub 现有外壳、样式 token、共享控件与最相近的业务页面。按实际接口和权限确定字段、状态与动作。需要探索新视觉方向或重做主导航与信息层级时，再结合 `frontend-design`；涉及原生能力、窗口配置、嵌入资源或桌面打包时，结合 `fino-desktop`；涉及 `frontend/generated/`、`frontend/app/tool-shell.css` 或 `console/`、`issues/` 归属时，遵循 `fino`。

## 复用基线

实现前先检查并优先复用以下现有入口，不重复造同类外壳、弹窗或样式：

| 层次 | 现有位置 | 职责 |
|---|---|---|
| 路由与懒加载 | `frontend/router.tsx` | 挂载页面路由、加载态与错误兜底 |
| 应用外壳与侧栏 | `frontend/app/app-layout.tsx` | `.desktop-app` 侧栏导航、底部主题切换与设置入口 |
| 语义 token 与全局基础 | `frontend/app/globals.css` | 浅／深主题与 3 套配色变量、焦点轮廓、基础控件与侧栏响应式 |
| 业务共享样式 | `frontend/app/skillhub.css` | `.skillhub-shell`、`.skillhub-heading`、`.skillhub-search`、`.skillhub-table`、`.skillhub-empty`、`.skillhub-text-button` 等 |
| 共享交互原语 | `frontend/app/skill-ui.tsx`、`frontend/app/loading.tsx` | `Dialog`、`Popover`、`Menu`、`Failure`、`useSkillOperation`、`OperationFeedback`、`Loading` |
| 主题与全局设置 | `frontend/app/theme-toggle.tsx`、`frontend/app/settings-dialog.tsx` | 浅／深切换、`original`／`codex`／`goland` 配色与备份／更新设置 |

多个页面确实需要同一交互行为时再抽入共享组件；只有视觉一致时共用 class 或语义 token。

## 统一设计约束

- **紧凑布局与尺度。** 桌面端沿用 `208px` 固定侧栏 + 左对齐内容区（`≤ 720px` 自动收窄为 `60px` 图标栏）。列表与管理页使用 `.skillhub-shell` 占满可用宽度；详情页与长表单使用 `.skill-detail-shell`（`max-width: 1120px`）控制阅读宽度。常规控件统一 `min-height: 36px`、`border-radius: 6px`，图标统一 `lucide-react`（`strokeWidth={1.7}`）。
- **语义主题与按钮层级。** 所有表面、文字、边框、链接和状态色必须使用 `globals.css` 的语义变量（如 `--background`、`--surface`、`--surface-muted`、`--line`、`--text`、`--muted`、`--accent`、`--primary-button-bg`、`--danger`、`--ok`），不写死色值。默认 `button` 即实心主按钮，次要操作用 `button.secondary` 或 `.skillhub-text-button`，低频操作进 `Menu`。状态色始终搭配文字或图标。
- **克制的分组与稳定布局。** 用背景层级、细分隔线、间距和字重区分区域，不在普通列表或详情中堆叠装饰卡片。筛选条、计数变化和按钮加载文案使用预留位置或就地反馈，避免展开筛选、勾选或提交时推挤结果区。
- **响应式与可访问性。** 优先按内容挤压在既有断点（`720px`、`600px`、`480px`）重排，先保主信息与高频动作再折叠次要项；宽表和长行预览在自身区域滚动；被截断的文本能通过详情或展开读全；隐藏或迁移的控件退出焦点顺序；动效尊重 `prefers-reduced-motion`。

## 按场景查阅交互模式

按本次改动涉及的页面类型，读取[页面布局与交互模式](references/page-patterns.md)中对应章节：

| 场景 | 参考章节 | 参照页面／模块 |
|---|---|---|
| 侧栏导航、分组展开、主题与配色切换 | [应用外壳与主题](references/page-patterns.md#应用外壳与主题) | `app-layout.tsx`、`settings-dialog.tsx` |
| 技能库、MCP、发现榜单的搜索、筛选与多选 | [列表、榜单与筛选](references/page-patterns.md#列表榜单与筛选) | `home-page.tsx`、`mcp-page.tsx`、`discover-page.tsx` |
| 技能库与工作区同步、批量处理与回收站恢复 | [集中管理、工作区与批量恢复](references/page-patterns.md#集中管理工作区与批量恢复) | `workspace-page.tsx`、`workspace-manage.tsx`、`discovery-batch.tsx` |
| 技能详情、文件预览、版本切换与差异对比 | [详情、版本与差异](references/page-patterns.md#详情版本与差异) | `skill-detail.tsx`、`workspace-skill-detail.tsx`、`version-panel.tsx`、`compare-panel.tsx` |
| 弹窗、设置子页、导入向导与操作反馈 | [弹窗、设置、导入与反馈](references/page-patterns.md#弹窗设置导入与反馈) | `skill-ui.tsx`、`settings-dialog.tsx`、`github-intake.tsx`、`local-intake.tsx` |
| 窄窗口重排、浮层定位与 Web／Desktop 能力差异 | [窄窗口与 Web／Desktop](references/page-patterns.md#窄窗口与-webdesktop) | `globals.css`、`skillhub.css`、`lib/config.ts`、`library-api.ts` |

## 交付检查

- 按改动选择代表路径，走一遍正常、失败和恢复流程：列表重点核对筛选、选择范围、详情返回和窄窗口长文本；提交弹窗重点核对提交中防重复与关闭策略、失败保留输入、关闭后焦点恢复。
- 涉及颜色、边框、选中态或工具栏样式时，在浅／深模式及 `original`、`codex`、`goland` 配色下核对默认、悬停、焦点、选中与禁用对比度。
- 在 `frontend/` 下运行 `npm run build`；若触及测试覆盖的逻辑，同时运行 `npm test`。
- 涉及 Desktop 窄窗口下的主要操作、弹窗、滚动或焦点时，在运行中的桌面窗口验证受影响流程。只能验证浏览器视口时，在交付说明中明确注明实际桌面窗口尚未验证，并列出已核对的页面与状态范围。
