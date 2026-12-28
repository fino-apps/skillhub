# 从 0 到 1 最小起步（MVP 清单）

新建 Fino 桌面端项目时，先按 **MVP 必做** 跑通本地闭环，再按需叠加进阶能力，避免冷启动阶段一次堆入太多打包和发布配置。

## 1. 范围分层：MVP vs 进阶

| 层次 | 范围 |
|---|---|
| **MVP 必做** | `mygo.json` 最小配置、Build Tag 拆分、`go:embed` 静态资源、`127.0.0.1:0` + 本地会话保护、单实例锁、SQLite WAL/权限收紧、原生目录选择（按需）、基础 `mygo build` |
| **进阶可选** | `TitleBarHiddenInset` + `/__desktop/theme` 主题同步、自定义 DMG（`mkdmg` + 144 DPI 背景图）、Ventura 兼容 wrapper、Windows `build.ps1`、自更新（`mygo.Updater`）、GitHub Actions Release |

## 2. 最小 `backend/mygo.json`

MVP 阶段可先省略 `updates`、`macos.signingIdentity` 等发布配置：

```json
{
  "name": "<app>",
  "identifier": "io.fino.<app>",
  "version": "0.1.0",
  "main": "./cmd/<service>-server",
  "out": "../.fino/desktop",
  "macos": {
    "minimumSystemVersion": "13.0"
  }
}
```

同时在 `package.yaml` 的 `package.dependencies` 中显式锁定 `github.com/egoist/mygo@<version>`，构建脚本与后端使用同一版本。

## 3. 最小启动装配顺序

桌面版 `serve(ctx, cfg)` 按以下顺序装配，避免并发竞争和资源泄漏：

1. **设置稳定路径**：基于 `os.UserConfigDir()` 固定数据目录（如 `<app>`）和日志目录，调用 `mygo.App.SetPath(...)`。
2. **先拿单实例锁**：`mygo.App.RequestSingleInstanceLock()` 返回 `false` 时直接退出，避免两个进程同时打开同一本地 SQLite。
3. **收紧目录与日志**：创建并收紧数据目录（`0700`）及数据库与 `-wal`/`-shm` 伴生文件（`0600`），初始化文件日志。
4. **初始化数据库与服务**：配置 SQLite（WAL、busy timeout、外键约束），装配 `newInfra()` 与共用 `buildServer(...)`，注册退出释放。
5. **启动本地监听**：`net.Listen("tcp4", "127.0.0.1:0")`，挂载 `desktopHandler`（校验 Host → 一次性 `launchPath` 交换 `HttpOnly`/`SameSite=Strict` Cookie → `subtle.ConstantTimeCompare` 校验会话 → `http.CrossOriginProtection` → API 前缀转发 → SPA 回退）。
6. **就绪后建窗**：`mygo.App.WhenReady` 创建窗口并加载 `origin + launchPath`；注册 `OnSecondInstance` 恢复并聚焦已有窗口、`OnWillNavigate` 放行同源与 `blob:<origin>/` 并将外链交系统浏览器。
7. **有序退出**：`mygo.App.Run()` 返回后，先 `server.Shutdown` 关闭 HTTP，再释放数据库与其他资源。

## 4. 前后端最小桥接约定

桌面前端构建时通过环境变量注入相对 API 地址与能力开关：

```sh
VITE_API_BASE='' VITE_APP_DESKTOP=true VITE_DESKTOP_DIRECTORY_PICKER=true \
  npm --prefix frontend run build -- --outDir ../backend/cmd/<service>-server/desktop-assets
```

在前端能力入口（如 `frontend/lib/config.ts`）集中读取并做 Web 降级：

- `apiBase`：桌面端固定为空字符串 `''`（同源请求本地 Go 服务）。
- `isDesktop`：控制是否启用桌面专属行为（如调用 `/__desktop/theme` 同步原生浅深色外观、展示“检查更新”入口）。
- `canPickDirectory`：仅在 `isDesktop` 且启用目录选择开关时暴露原生目录选择按钮，Web 端回退为手动输入路径或浏览器文件选择。
- **可选主题同步**：仅在 `isDesktop` 下 `POST /__desktop/theme` 发送 `{"theme": "light" | "dark"}`，失败静默忽略，不阻塞前端主题切换。

## 5. 常见冷启动踩坑

- **`mygo` 被 `go mod tidy` 清理**：若在 `desktop.go` 创建前先执行过 `fino build`，其末尾的 `go mod tidy` 会清理尚未引用的 `mygo`；新增 `desktop.go` 后执行一次 `go -C backend get github.com/egoist/mygo@<version>`。
- **`fino.db` 长文本字段**：使用 `len: 65535`，不要写 `type: "text"`。
- **标准 CRUD 字段类型一致**：模型字段与 API 输入／视图字段类型需保持一致（例如逗号分隔标签统一用 `string`）。
- **工具链版本**：若系统默认 Go 低于 Fino 要求，构建和 `fino doctor` 时显式指定 `GOTOOLCHAIN=go<version>`。
- **macOS `TitleBarHiddenInset` 遮挡左上角品牌**：仅在 Desktop 模式标记 `html[data-desktop="true"]`，于侧栏与主内容区顶部预留固定高度（如 `36px`）的 `-webkit-app-region: drag` 拖拽条，内容区在拖拽条下方独立滚动（Web 端保持紧凑不留白）。
