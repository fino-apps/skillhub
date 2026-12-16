---
name: fino-desktop
description: 将 Fino Go 服务和前端封装为 macOS 桌面应用。用于 MyGo 启动、窗口与嵌入资源、原生能力接入、应用图标、.app/.dmg 构建和桌面运行排障；不用于纯 Web 服务或非桌面改动。
---

# Fino Desktop

用 MyGo 提供原生窗口，在同一 Go 进程内运行 Fino 服务并提供内嵌的 Vite 页面。先查项目现有桌面入口、Go 和 npm 依赖、HTTP 路由及打包配置，沿用已有平台和发布范围。涉及契约、生成目标或模块依赖时，项目提供 `fino` 则参照 `skills/fino/SKILL.md`。

## 与前端协作

- 页面布局、主题和控件交互沿用 `fino-frontend`。双端已有共用页面时，从共用实现入手。已有独立入口或路由时，沿用各自入口并复用适合共享的组件和交互。文件选择、系统浏览器和下载等差异沿用项目的平台能力入口。
- 原生入口按实际能力开启。涉及文件任务时核对路径属于本机、浏览器已选文件还是后端机器。原生选择被取消时保留表单状态并回到原操作，能力不可用时使用项目已有的可用入口或说明限制。
- 窗口配置变更时，按桌面页面的主要流程确定最小宽高。检查实际窗口内容区是否能到达主要操作，尤其是弹窗关闭、滚动区域和保存入口。

## 接入 Fino

- 保留生成的服务入口、HTTP Handler、endpoint 中间件及业务实现。在 `backend/cmd/<service>-server/` 保留生成的 `main.go`，把 `buildServer` 等共用装配放在无标签的手写文件。桌面与服务器文件分别实现 `loadConfig` 和 `serve`，使用互补标签 `darwin && <app>_desktop` 和 `!darwin || !<app>_desktop`。
- 把桌面版前端生产产物写到 Go 入口包的专用目录（如 `desktop-assets/`），用 `go:embed all:desktop-assets` 和 `fs.Sub` 提供静态资源。桌面前端使用相对 API 地址，原生功能通过现有前端配置按需开启。嵌入目录通常不入库，编译或测试带桌面标签的 Go 包前先产出静态资源。
- 监听 `127.0.0.1:0`，用监听器的实际地址让窗口加载页面。按项目 API 路由前缀转发给 Fino Handler（有多个前缀时逐一覆盖），SPA 回退只处理页面导航。复用现有本地 HTTP 保护，确保启动凭证仅可用一次、会话 Cookie 为 `HttpOnly` 和 `SameSite=Strict`，校验 Host 和跨源写请求。用户主动打开的外部 HTTP(S) 链接交给系统浏览器。
- 先确定应用是否需要离线运行，梳理配置中心、数据库、消息和下游 RPC 依赖。按运行方式选用本地配置与存储或保留必要的远程依赖。用 MyGo 的单实例、数据目录、日志目录和对话框能力。拿到单实例锁后再打开本地数据库，二次启动时恢复并聚焦已有窗口；服务就绪后创建窗口，启动失败通过错误弹窗提示并写入日志，退出时先关闭 HTTP 再释放数据库。随包配置使用稳定的绝对数据路径并限制为当前用户可读写，从 Finder 启动或修改应用显示名后也能定位持久化文件。
- **macOS DMG 双击自安装（可选）**：当应用从 `/Volumes/` 下的只读挂载卷（`statfs` 含 `MNT_RDONLY`）启动时，可在初始化前通过临时暂存目录复制（`ditto` + 原子重命名 `RenamexNp(..., RENAME_EXCL)`）自动安装到 `/Applications/<app>.app` 并用 `open -n` 启动已安装实例，开发构建与可写目录启动不触发。若 `/Applications` 已存在同名应用，先比对包内容：一致时直接打开，不一致或目录不可写时通过 `mygo.Dialog.Error` 提示用户退出旧版本并手工拖入替换。
- 显式锁定 MyGo 时在 `package.yaml` 声明依赖，打包脚本与后端使用同一版本。调整契约或生成依赖时，对已有且受影响的目标执行 `fino build`，环境或生成目标变化前用相同参数运行 `fino doctor`。仅改图标、桌面启动实现或打包脚本可直接验证对应桌面构建。

## 构建 macOS 应用

在 `backend/mygo.json` 配置应用名、稳定的 Bundle ID、版本、Go 入口 `main`、输出目录 `out` 和 `macos.minimumSystemVersion`。桌面产物建议统一写到项目根目录的 `.fino/desktop/`。当配置位于 `backend/mygo.json` 时，设置 `"out": "../.fino/desktop"`。例如，`darwin/arm64` 的 `.app` 和 `.dmg` 会输出到 `.fino/desktop/darwin-arm64/`。已有项目使用自定义路径时沿用其配置。

优先复用项目的桌面构建脚本。以下示例使用 Fino 默认的 npm/Vite 布局。从仓库根目录运行，替换服务目录和构建标签，并设置 `mygo_version`、`desktop_arch` 和 `min_macos`（与 `mygo.json` 的 `macos.minimumSystemVersion` 保持一致）。首次或干净环境先运行 `npm --prefix frontend ci`；项目如有原生功能开关，一并传给前端构建。

```sh
VITE_API_BASE='' npm --prefix frontend run build -- \
  --outDir ../backend/cmd/app-server/desktop-assets

CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET="${min_macos}" GOFLAGS='-tags=app_desktop' \
  go -C backend run "github.com/egoist/mygo/cmd/mygo@${mygo_version}" build -platform "darwin/${desktop_arch}"
```

用目标 macOS 上的 Go、Node.js 和 Xcode Command Line Tools 构建。按目标机器选择 `arm64` 或 `amd64`，根据锁定版本和原生依赖确认系统最低版本。需要自定义 DMG 背景、卷标图标和图标布局时，可在 `mygo build` 后使用 `github.com/leaanthony/dmg/cmd/mkdmg` 重新封装（配合双击自安装时可设 `-applications-symlink=false`）；若自定义 DMG 步骤未接入签名与公证，构建前应校验配置中的 `signingIdentity` / `notarize` 避免静默跳过。遇到打包工具兼容问题时先定位失败命令，再为受影响的环境做兼容处理。将嵌入目录和本地打包输出加入项目忽略规则。

## 配置应用图标

MyGo 默认可读取 `backend/resources/icon.png`。自定义路径可设 `mygo.json` 顶层 `icon`，路径相对于配置所在目录。建议使用带透明通道的 1024 × 1024 方形 PNG。已有 macOS 专用 `.icns` 时，可设 `macos.icon`。应用窗口内的字标由前端资源管理。图标换版后查看 16、32、64 px 预览，再确认生成的 `.app` 图标及实际 Dock 和 Finder 效果。

## 按改动验证

- 接入或修改启动装配时，验证普通服务和桌面版都能编译。在目标 macOS 上打包并从 Finder 启动 `.app`，按约定的联网条件验证窗口渲染、一次 API 读写和重启后数据可读。按改动补查单实例、关闭释放资源、文件选择与下载；涉及 DMG 自安装逻辑时，补充单元测试覆盖首次安装、同版本直开、不同版本拦截与目录不可写提示。同源路由或会话有变更时，运行已有测试并检查 SPA 深链接、无会话请求和跨源写请求。
- 修改构建或图标时，检查 `.app` 和 `.dmg` 产物，用 `file` 核对应用可执行文件架构、用 `codesign --verify --strict` 验证 `.app` 签名、用 `hdiutil verify` 校验 `.dmg`；有图标变更时核对 `Contents/Info.plist` 和 `Contents/Resources/`。对外分发时按项目发布要求处理 Developer ID 签名和公证。
- 改动原生能力或窗口行为时，在实际 macOS 窗口验证受影响流程，按需检查最小有效尺寸、成功、取消和失败后的恢复。有 Web 路径时核对对应入口与界面文案。桌面页面布局和交互的验收按 `fino-frontend` 的交付检查执行。
- 排查桌面启动异常、白屏或接口失败时，优先核对日志目录输出、启动错误弹窗、WebView 加载失败回调、本地路由前缀及嵌入资源是否与当前前端构建同步。
- 共用代码或桌面 Go 代码有变更时，项目提供 `fino` 则按 `skills/fino/references/build-and-verify.md` 检查受影响的 Go 模块与前端（并遵守项目 Go 排版复查）。若环境只允许静态检查，说明实际打包和 Finder 启动是否已验证。
