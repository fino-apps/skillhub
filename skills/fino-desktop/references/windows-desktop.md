# Windows 桌面适配

## Build Tag 与平台桩文件

同时支持 macOS 和 Windows 桌面端时，使用以下互补 Build Tag：

- 桌面实现：`//go:build (darwin || windows) && <app>_desktop`
- 非桌面实现：`//go:build (!darwin && !windows) || !<app>_desktop`
- 仅 macOS 逻辑（如 DMG 自安装）：`//go:build darwin && <app>_desktop`
- 对应 Windows 空实现（如 `desktop_install_windows.go`）：`//go:build windows && <app>_desktop`

## 路径与 SQLite 适配

- **SQLite DSN 路径规范化**：在 Windows 上 `filepath.Join` 会生成反斜杠和盘符（如 `C:\...`）。构造 `file:` URI 前应转为正斜杠并确保以 `/` 开头（得到 `file:///C:/...`），避免 URI 解析失败：

```go
path := filepath.ToSlash(filepath.Join(data, "catalog.db"))
if !strings.HasPrefix(path, "/") {
    path = "/" + path
}
```

- **日志目录**：macOS 通常写入 `~/Library/Logs/<app>/app.log`；Windows 优先使用 `os.UserCacheDir()` 下的 `<app>/Logs/app.log`，不可用时回退到数据目录下的 `logs/app.log`。
- **数据目录**：使用 `os.UserConfigDir()` 下的 `<app>`，并在打开数据库前创建并收紧目录与数据库文件权限。

## 构建脚本约定（`build.ps1`）

使用 PowerShell 构建 `windows/amd64`：

- 设置 `$ErrorActionPreference = "Stop"` 并在每次外部命令后检查 `$LASTEXITCODE`。
- 先执行 `npm --prefix frontend ci`，再携带项目原生开关和 `VITE_API_BASE = ""` 构建到 `../backend/cmd/<service>-server/desktop-assets`。
- 设置 `GOTOOLCHAIN`、`CGO_ENABLED = "1"`、`GOFLAGS = "-tags=<app>_desktop"`，调用与锁定版本一致的 `mygo build -platform "windows/amd64"`（支持通过环境变量覆盖预装 `mygo` 二进制路径）。

## 运行依赖与首次打开指引

- Windows 桌面窗口依赖系统 **WebView2 Runtime**（Windows 10/11 通常已自带）。
- 未配置代码签名时，发布说明中应提示用户在 SmartScreen 拦截页面点击 **“更多信息 → 仍要运行”**。
- 产物校验优先查找安装包 `*-setup-*-amd64.exe`（若无则回退单文件 `<app>.exe`），并生成对应 `.sha256` 校验文件。
