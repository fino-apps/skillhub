---
name: fino-desktop
description: 将 Fino Go 服务和前端封装为桌面应用（macOS 为主，可扩展 Windows）。用于 MyGo 启动、窗口与外观同步、嵌入资源、本地 HTTP 保护、原生能力、应用图标、自更新、打包与桌面运行排障；不用于纯 Web 服务或非桌面改动。
---

# Fino Desktop

用 MyGo 提供原生窗口，在同一 Go 进程内运行 Fino 服务并提供内嵌的 Vite 页面。先查项目现有桌面入口、Go 和 npm 依赖、HTTP 路由及打包配置，沿用已有平台和发布范围。涉及契约、生成目标或模块依赖时，项目提供 `fino` 则参照 `skills/fino/SKILL.md`。

## 参考文档

按需阅读对应专题：

- [从 0 到 1 最小起步](references/quickstart.md)：MVP 与进阶分层、最小 `mygo.json` 模板、启动装配顺序与前后端桥接约定。
- [macOS 打包与 DMG](references/macos-packaging.md)：拖拽安装与自安装取舍、App Translocation 避坑、`mkdmg` 布局与背景图 DPI、macOS Ventura 兼容、签名校验。
- [Windows 桌面适配](references/windows-desktop.md)：Build Tag 扩展、平台桩文件、日志路径与 SQLite DSN 规范化、`build.ps1` 构建与首次打开提示。
- [自更新与 CI 发布](references/updater-and-release.md)：`mygo.json` 更新配置、预发布切换、更新产物与校验、GitHub Actions 发布矩阵和未签名提示。

## 与前端协作

- 页面布局、主题和控件交互沿用 `fino-frontend`。双端已有共用页面时，从共用实现入手；已有独立入口或路由时，沿用各自入口并复用适合共享的组件和交互。文件选择、系统浏览器和下载等差异沿用项目的平台能力入口。
- 原生入口按实际能力开关开启。涉及文件任务时核对路径属于本机、浏览器已选文件还是后端机器。原生选择被取消时保留表单状态并回到原操作，能力不可用时使用项目已有的可用入口或说明限制。
- 窗口配置变更时，按桌面页面的主要流程确定最小宽高。检查实际窗口内容区是否能到达主要操作，尤其是弹窗关闭、滚动区域和保存入口。
- 采用一体化隐藏标题栏（如 macOS `TitleBarHiddenInset`）时，配置合适的 `TrafficLightPosition`、`BackgroundColor: "light-dark(...)"` 和 `StateKey`，并配合本地外观端点同步原生主题（`mygo.Theme.SetSource`）。

## 接入 Fino

- 保留生成的服务入口、HTTP Handler、endpoint 中间件及业务实现。在 `backend/cmd/<service>-server/` 保留生成的 `main.go`，把 `buildServer` 等共用装配放在无标签的手写文件。
- 桌面与服务器文件分别实现 `loadConfig`、`serve` 等差异函数，使用互补 Build Tag：
  - 仅 macOS：`darwin && <app>_desktop` 与 `!darwin || !<app>_desktop`
  - 覆盖 macOS 与 Windows：`(darwin || windows) && <app>_desktop` 与 `(!darwin && !windows) || !<app>_desktop`
- 把桌面版前端生产产物写到 Go 入口包的专用目录（如 `desktop-assets/`），用 `go:embed all:desktop-assets` 和 `fs.Sub` 提供静态资源。桌面前端使用相对 API 地址，原生功能通过现有前端开关按需开启。嵌入目录通常不入库，编译或测试带桌面标签的 Go 包前先产出静态资源。
- 监听 `127.0.0.1:0`，用监听器的实际地址让窗口加载页面。按项目 API 路由前缀转发给 Fino Handler（有多个前缀时逐一覆盖），SPA 回退只处理页面导航。
- 本地 HTTP 保护：
  - 校验 `r.Host` 与监听地址一致，设置 `Referrer-Policy: no-referrer`。
  - 启动凭证仅可用一次（`atomic.Bool` 保证 `launchPath` 只交换一次），首次交换响应设 `Cache-Control: no-store`，写会话 Cookie（`HttpOnly`、`SameSite=Strict`）后 `303` 重定向到 `/`；后续请求用 `subtle.ConstantTimeCompare` 校验会话 Cookie。
  - 使用 Go 标准库 `http.CrossOriginProtection` 校验跨源写请求；若有主题同步等桌面内部端点（如 `/__desktop/theme`），置于会话与跨源校验之后并限制请求方法、体大小和枚举值。
  - 用户主动打开的外部 HTTP(S) 链接交给系统浏览器；`OnWillNavigate` 放行同源页面及 `blob:<origin>/`（避免拦截前端导出与下载）。
- 离线与生命周期：
  - 先确定应用是否需要离线运行，梳理配置中心、数据库、消息和下游 RPC 依赖。
  - 使用稳定的绝对数据路径和日志路径（避免应用显示名变化导致数据丢失），在打开 SQLite 前收紧数据目录（`0700`）及数据库与 `-wal`/`-shm` 伴生文件（`0600`）权限，并显式配置 WAL、busy timeout 与外键约束。
  - 拿到 MyGo 单实例锁后再打开本地数据库，二次启动时恢复并聚焦已有窗口；服务就绪后创建窗口，启动失败通过错误弹窗提示并写入日志，退出时先关闭 HTTP 再释放数据库。
- 显式锁定 MyGo 时在 `package.yaml` 声明依赖，打包脚本与后端使用同一版本。调整契约或生成依赖时，对已有且受影响的目标执行 `fino build`，环境或生成目标变化前用相同参数运行 `fino doctor`。仅改图标、桌面启动实现或打包脚本可直接验证对应桌面构建。

## 构建与应用图标

- 在 `backend/mygo.json` 配置应用名、稳定的 Bundle ID、版本、Go 入口 `main`、输出目录 `out` 和 `macos.minimumSystemVersion`。桌面产物建议统一写到项目根目录的 `.fino/desktop/`（`backend/mygo.json` 中设 `"out": "../.fino/desktop"`），例如 `darwin/arm64` 输出到 `.fino/desktop/darwin-arm64/`。已有项目使用自定义路径时沿用其配置。
- 优先复用项目的桌面构建脚本（如 `deploy/desktop/build.sh` / `build.ps1`）。以下为默认 npm/Vite 布局示例，按项目替换目录、构建标签、前端功能开关、`mygo_version`、`desktop_arch` 和 `min_macos`：

```sh
VITE_API_BASE='' npm --prefix frontend run build -- \
  --outDir ../backend/cmd/app-server/desktop-assets

CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET="${min_macos}" GOFLAGS='-tags=app_desktop' \
  go -C backend run "github.com/egoist/mygo/cmd/mygo@${mygo_version}" build -platform "darwin/${desktop_arch}"
```

- 图标默认可放在 `backend/resources/icon.png`（或通过 `mygo.json` 顶层 `icon` 指定相对路径），建议使用带透明通道的 1024 × 1024 方形 PNG；已有 macOS 专用 `.icns` 时可设 `macos.icon`。应用窗口内的字标由前端资源管理。图标换版后查看 16、32、64 px 预览，再确认生成的 `.app` 图标及实际 Dock 和 Finder 效果。
- 将嵌入目录和本地打包输出加入项目忽略规则。

## 按改动验证

- **启动装配与生命周期**：验证普通服务和桌面版都能编译。在目标平台启动产物，按约定的联网条件验证窗口渲染、一次 API 读写和重启后数据可读；按改动补查单实例、关闭释放资源、文件选择与下载。
- **本地路由与安全**：运行已有测试并检查 SPA 深链接、无会话请求、错误 Host 和跨源写请求；若有主题同步端点，验证合法/非法载荷与原生外观切换。
- **构建产物与图标**：
  - macOS：用 `file` 和 `lipo -verify_arch` 核对架构，用 `codesign --verify --strict` 验证 `.app` 签名，用 `hdiutil verify` 校验 `.dmg`，有图标变更时核对 `Contents/Info.plist` 和 `Contents/Resources/`。
  - Windows：检查安装包或可执行文件产物及 SHA-256 校验文件。
  - 对外分发时按项目发布要求处理签名与公证。
- **原生能力与窗口**：在实际桌面窗口验证受影响流程，按需检查最小有效尺寸、成功、取消和失败后的恢复。有 Web 路径时核对对应入口与界面文案。页面布局和交互验收按 `fino-frontend` 的交付检查执行。
- **排障优先级**：遇到启动异常、白屏或接口失败时，优先核对日志目录输出、启动错误弹窗、WebView 加载失败回调、本地路由前缀、导航放行规则及嵌入资源是否与当前前端构建同步。
- **代码与规范**：共用代码或桌面 Go 代码有变更时，项目提供 `fino` 则按 `skills/fino/references/build-and-verify.md` 检查受影响的 Go 模块与前端（并遵守项目 Go 排版复查）。若环境只允许静态检查，说明实际打包和桌面启动是否已验证。
