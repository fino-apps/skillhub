# README 截图与 GIF 更新方案

`README.md` 与 `README.en.md` 仅展示一张技能库首页截图 `docs/images/skillhub-library.png`。顶部的在线体验入口和简介下方的截图均链接到 [在线演示](https://fino-apps.github.io/skillhub/demo/)。其余素材按需录制，无需随首页截图一起更新。品牌图标与社交分享图单独维护。

## 录制内容

| 文件 | 参考时长 | 场景与结束画面 |
|---|---|---|
| `skillhub-library.png` | 静态 | 技能库首页，保留任务入口、筛选和列表，首屏兼顾办公、设计与开发 |
| `skillhub-overview.gif` | 12.35 秒 | 制作 PPT → 打开 pptx 查看示例 → 添加到 AI 助手 → 选择 Codex → 确认安装，停在成功提示与示例指令 |
| `skillhub-discover.gif` | 12.22 秒 | 总榜搜索 prototype → 预览 mattpocock/skills 的结果 → 仅保存 → 查看技能库，停在新增条目 |
| `skillhub-workspace.gif` | 13.67 秒 | 已安装中的 Codex → code-review 查看差异 → 版本页查看差异 → 核对 SKILL.md → 应用到工作区 → 确认版本一致，返回列表核对 pdf 仍有本地修改 |
| `skillhub-usage.png` | 静态 | 全部工作区、30 天、按平台，完整展示汇总、每日趋势及四个平台的图例与占比 |

## 准备独立演示环境

- 用临时工作目录、独立 HOME 和空数据库启动后端，设置 `SKILLHUB_DATA_DIR` 指向演示目录，快照和导出目录也留在临时目录。macOS 设置 `SKILLHUB_MCP_KEY_FILE_ONLY=1`，避免访问系统钥匙串。前后端使用单独的回环端口，确认前端代理指向演示服务。
- 在临时 HOME 下准备 Codex 和 Claude Code 技能目录。只使用示例路径和公开技能，不展示个人信息、令牌、私有文件或真实会话。统计使用示例记录，覆盖最近 60 天以便计算环比。
- 首次启动核对内置数量。在演示列表中优先展示 pptx、frontend-design、xlsx、code-review 和 pdf。先截首页，再安装 pptx。社区演示选择尚未收录的来源，核对保存后新增一项。榜单变化时可以替换技能，如 README 引用该示例，同步更新中英文说明和替代文本。
- 为更新演示准备一个仅技能库版本变动的 code-review 和一个本地有修改的 pdf。让说明文件的改动集中在相邻几行，确保红绿差异、恢复提示与应用按钮同屏。只更新 code-review。

## 拍摄与合成

1. 用 Playwright 打开 1200×800 的 Chromium 视口，设备像素比为 1。在 localStorage 设置 `fino-theme=dark` 和 `skillhub-palette=vscode-plus`，刷新后确认字体与主题。统计页用 87.5% 页面缩放，其余素材用 100%。
2. 等待真实操作完成、内容稳定后截取关键画面。保留安装、收录和更新结果，剪去网络等待。静态图关闭菜单和弹窗，移开鼠标。
3. 用 Pillow 或 ffmpeg 合成循环 GIF。光标移动每帧约 50 毫秒，点击反馈约 180 毫秒，普通画面停留 1–2 秒，差异和结果停留 2–3.3 秒。单张 PNG 建议不超过 250 KB，单段 GIF 建议不超过 500 KB。

## 交付检查

- 核对两份 README 的素材顺序、链接、图注、替代文本和页面锚点，清理已替换的旧素材。
- 验证本次更新的素材尺寸为 1200×800，如有 GIF 则逐帧解码，检查循环、点击位置、文字可读性、首尾画面和敏感信息。
- 关闭录制浏览器及本次启动的服务，清理临时数据。运行 `git diff --check` 和 `git status --short`，确认改动范围。
