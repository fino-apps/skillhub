# README 截图更新方案

`README.md`（默认英文）与 `README.zh-CN.md` 仅展示一张技能库首页截图 `docs/images/skillhub-library.png`。顶部的在线体验入口和简介下方的截图均链接到 [在线演示](https://fino-apps.github.io/skillhub/demo/)。其余静态素材按需更新，品牌图标与社交分享图单独维护。

## 录制内容

| 文件 | 类型 | 场景与画面 |
|---|---|---|
| `skillhub-library.png` | 静态 | 技能库首页（默认英文界面），保留任务入口、筛选和列表，首屏兼顾办公、设计与开发 |
| `skillhub-usage.png` | 静态 | 全部工作区、30 天、按平台，完整展示汇总、每日趋势及平台图例与占比 |

## 准备独立演示环境

- 用临时工作目录、独立 HOME 和空数据库启动后端，设置 `SKILLHUB_DATA_DIR` 指向演示目录，快照和导出目录也留在临时目录。macOS 设置 `SKILLHUB_MCP_KEY_FILE_ONLY=1`，避免访问系统钥匙串。前后端使用单独的回环端口，确认前端代理指向演示服务。
- 在临时 HOME 下准备 Codex 和 Claude Code 技能目录。只使用示例路径和公开技能，不展示个人信息、令牌、私有文件或真实会话。统计使用示例记录，覆盖最近 60 天以便计算环比。
- 首次启动核对内置数量。在演示列表中优先展示 pptx、frontend-design、xlsx、code-review 和 pdf。

## 拍摄

1. 用 Playwright 打开 1200×800 的 Chromium 视口，设备像素比为 1。在 localStorage 设置 `fino-theme=dark`、`skillhub-palette=vscode-plus` 和 `skillhub-locale=en-US`，刷新后确认字体、语言与主题。统计页用 87.5% 页面缩放，首页用 100%。
2. 等待真实操作完成、内容稳定后截取关键画面。关闭菜单和弹窗，移开鼠标。
3. 单张 PNG 建议不超过 250 KB。

## 交付检查

- 核对两份 README 的素材顺序、链接、图注、替代文本和页面锚点，清理已替换的旧素材。
- 验证本次更新的素材尺寸为 1200×800，检查文字可读性和敏感信息。
- 关闭录制浏览器及本次启动的服务，清理临时数据。运行 `git diff --check` 和 `git status --short`，确认改动范围。
