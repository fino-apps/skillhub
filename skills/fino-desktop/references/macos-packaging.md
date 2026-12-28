# macOS 打包与 DMG

## 安装方式取舍

- **默认推荐：拖拽到「应用程序」布局**
  - 使用 `mkdmg` 时设置 `-applications-symlink=true`，配合带箭头指引的背景图，将 `.app` 拖入「应用程序」快捷方式完成安装或替换。
  - 行为可预期，不受 macOS App Translocation 路径影响。
- **可选方案：DMG 双击自安装（谨慎启用）**
  - 仅在应用从 `/Volumes/` 下只读挂载卷（`statfs` 含 `MNT_RDONLY`）启动时，在初始化前通过临时暂存目录（`ditto` + `RenamexNp(..., RENAME_EXCL)`）复制到 `/Applications/<app>.app` 并用 `open -n` 启动已安装实例。开发构建与可写目录启动不得触发。
  - `/Applications` 已存在同名应用时先比对包内容：一致直接打开；不一致时确认替换或通过 `mygo.Dialog.Error` 提示用户退出旧版本并手工拖入替换；目录不可写时提示手工拖入。
  - **重要避坑**：不要把 App Translocation（`/private/var/folders/.../AppTranslocation/...`）路径纳入自安装触发条件，否则在只读隔离环境下可能出现无限重启循环。若保留自安装逻辑，必须补充单元测试覆盖首次安装、同版本直开、不同版本拦截与目录不可写提示。

## 自定义 DMG 与 `mkdmg`

在 `mygo build` 后使用 `github.com/leaanthony/dmg/cmd/mkdmg` 重新封装自定义 DMG（背景图、卷标图标和图标布局）：

- **签名与公证前置校验**：自定义 DMG 步骤若未接入签名与公证，构建前应检查 `backend/mygo.json` 中的 `macos.signingIdentity`（排除 `"-"` ad-hoc）和 `macos.notarize`，避免静默跳过。
- **背景图 DPI**：按逻辑窗口尺寸匹配像素与 DPI 元信息；例如 `600 × 400` 逻辑窗口使用 `1200 × 800` 的 2x Retina 背景图时，需将 PNG 的 `dpiWidth`/`dpiHeight` 设为 `144` DPI（否则 Finder 按 72 DPI 渲染会出现裁剪或缩放异常）。
- **常用参数**：`-volname`、`-app`、`-output`、`-applications-symlink=true`、`-background`、`-volume-icon`（指向 `.app/Contents/Resources/AppIcon.icns`），以及窗口与图标坐标 `-x`、`-y`、`-width`、`-height`、`-icon-size`、`-text-size`。

## macOS Ventura 兼容处理

在较老的 macOS（如 Ventura 13）上构建时，若遇到：

- `/usr/bin/ditto --noclone` 报 `unrecognized option`；
- `diskutil image create from -h` 行为导致 MyGo 未回退到 `hdiutil`。

可在构建脚本的临时目录中创建 `ditto`（剥离 `--noclone`）和 `diskutil`（拦截 `image create from -h` 返回非零以触发 `hdiutil` 回退）的 wrapper，并在 `trap` 清理范围内前置加入 `PATH`。

## 产物校验清单

从仓库根目录按目标架构核对：

```sh
app=".fino/desktop/darwin-${arch}/<app>.app"
dmg=".fino/desktop/darwin-${arch}/<app>-${version}-${arch}.dmg"
file "${app}/Contents/MacOS/<app>"
lipo "${app}/Contents/MacOS/<app>" -verify_arch "${binary_arch}" # amd64 传 x86_64
codesign --verify --strict --verbose=2 "${app}"
hdiutil verify "${dmg}"
shasum -a 256 "${dmg}"
```

未配置 Developer ID 签名与公证时，在发布说明中指引用户通过「系统设置 → 隐私与安全性 → 仍要打开」或执行 `xattr -cr /Applications/<app>.app` 清除隔离属性。
