# README 截图与 GIF 更新方案

`README.md` 与 `README.en.md` 共用 `docs/images/` 下的演示图。界面布局、核心流程或主题有明显变化时，按本方案在独立演示环境中统一重录并核对。

## 资产清单

| 文件 | 尺寸 | 当前体积参考 | 内容与流程 |
|---|---|---|---|
| `docs/images/skillhub-library.png` | `1200×800` PNG | ~190 KB | 技能库主界面（任务快捷入口、搜索筛选与技能列表） |
| `docs/images/skillhub-overview.gif` | `1200×800` GIF | ~317 KB（64 帧） | 快速上手：按任务找技能 → 看示例 → 选择助手并添加到 Codex |
| `docs/images/skillhub-mcp-appearance.gif` | `1200×800` GIF | ~207 KB（43 帧） | 助手管理：已安装技能 → 全局指令 → 连接 AI 助手（MCP） |
| `docs/images/skillhub-usage.png` | `1200×800` PNG | ~88 KB | 使用情况统计：本地多平台调用统计与趋势 |

`docs/images/skillhub-icon.svg`、`docs/images/skillhub-social-preview.png` 等品牌/分享图仅在品牌调整时替换，不随常规功能截图更新。

## 录制基线

- **视口与窗口尺寸**：固定 `1200×800`（与 README 说明保持一致）。
- **主题与配色**：设置 `localStorage`：
  - `fino-theme` = `"dark"`
  - `skillhub-palette` = `"vscode-plus"`（VS Code Plus 深色主题）
- **环境隔离**：
  - 在独立临时目录运行后端服务（后端默认使用相对目录 `skillhub-data/`，也可通过 `SKILLHUB_SNAPSHOT_DIR`、`SKILLHUB_EXPORT_DIR` 指定路径，见 `backend/cmd/skillhub-server/library_config.go`），避免污染本机 `~/Library/Application Support/skillhub/`、`~/Library/Logs/skillhub/` 及真实助手配置目录（如 `~/.codex`、`~/.claude` 等）。
  - 使用演示/示例数据填充技能库、工作区、全局指令、MCP 状态与调用统计；不暴露真实用户名、本机私有路径、Bearer Token 或私有技能内容。
- **工具依赖**：
  - 浏览器自动化：可使用 Python `playwright` 驱动截图（用法可参考 `frontend/scripts/smoke-check.py`）。
  - GIF 合成：将逐帧 PNG 通过 Pillow 或 `ffmpeg` 等本地工具合成为 GIF（若当前环境未安装，按需临时安装或使用等价工具）。

## GIF 帧节奏与体积参考

沿用现有 GIF 的交互节奏，确保动作清晰且体积可控：

- **光标移动 / 过渡帧**：`50ms`
- **点击按压 / 反馈帧**：`180ms` / `90ms` / `110ms` / `140ms`
- **关键画面停留帧**：`1600ms`–`3380ms`
- **体积目标**：单张 PNG 建议 ≤ `250 KB`，单张 GIF 建议 ≤ `500 KB`，避免 Git 历史膨胀。

## 更新步骤

1. **准备演示环境**：在临时目录启动后端与前端服务，准备干净且具有代表性的示例数据，确认无真实用户数据混入。
2. **预热与配置视口**：打开 `1200×800` 视口，写入 `fino-theme=dark` 和 `skillhub-palette=vscode-plus`，刷新确认主题变量、图标和字体正常加载，无控制台错误。
3. **重录静态截图**：分别截取技能库主页与使用情况统计页，覆盖写入 `docs/images/skillhub-library.png`、`docs/images/skillhub-usage.png`。
4. **重录交互 GIF**：按资产清单中的流程逐帧截取并按上述节奏合成，覆盖写入 `docs/images/skillhub-overview.gif`、`docs/images/skillhub-mcp-appearance.gif`。
5. **同步 README**：若展示流程、图片数量、窗口尺寸或默认主题发生变化，同步更新 `README.md` 与 `README.en.md` 中对应的图片链接、图注与底部说明文字。
6. **核对产物**：
   - 使用 `file docs/images/skillhub-library.png docs/images/skillhub-usage.png docs/images/skillhub-overview.gif docs/images/skillhub-mcp-appearance.gif` 确认尺寸均为 `1200 x 800`。
   - 逐张检查画面：无异常弹窗、裁切或横向溢出，无真实路径/Token/个人信息泄漏，GIF 停留时间可读且首尾衔接自然。
7. **清理临时资源**：停止临时前后端进程，删除临时数据目录与逐帧缓存文件，确认 `git status` 仅包含预期更新。
