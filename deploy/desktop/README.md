# macOS Desktop App / macOS 桌面版

[English](#english) | [中文](#中文)

---

## English

The desktop build packages the frontend assets and the local Go service into a macOS application. It supports Intel Macs (`darwin/amd64`) and Apple Silicon Macs (`darwin/arm64`) running macOS 13 or later.

### Build and Install

On a Mac matching the target architecture, install Go, Node.js, and Xcode Command Line Tools, then run from the repository root:

```sh
./deploy/desktop/build.sh             # Intel (default: amd64)
# ./deploy/desktop/build.sh arm64     # Apple Silicon
open .fino/desktop/darwin-amd64/skillhub-0.2.0-amd64.dmg
```

The script installs frontend dependencies with `npm ci`, builds the desktop assets, packages the app using Go 1.27.5 and MyGo v0.10.0, and creates a DMG with installation instructions. App metadata and version live in [backend/mygo.json](../../backend/mygo.json). Default outputs:

```text
.fino/desktop/darwin-amd64/skillhub.app
.fino/desktop/darwin-amd64/skillhub-0.1.0-amd64.dmg
```

Apple Silicon artifacts are placed under `.fino/desktop/darwin-arm64/` with `arm64` in the filename. The version in the DMG filename comes from `backend/mygo.json`. Open the DMG and drag `skillhub` into the **Applications** shortcut to install or replace it, then launch from **Applications** (in-app auto-updates are supported afterward). You can eject the disk image after installing. Existing skill libraries can be imported from a backup ZIP.

### Verify and Release

After building, verify the app signature and disk image:

```sh
codesign --verify --strict --verbose=2 .fino/desktop/darwin-amd64/skillhub.app
hdiutil verify .fino/desktop/darwin-amd64/skillhub-0.1.0-amd64.dmg
```

Pushing a tag like `v1.2.3` triggers the [release workflow](../../.github/workflows/release.yml), which builds Intel and Apple Silicon DMGs with the tag version and publishes them along with SHA-256 checksums to GitHub Releases. The workflow uses the repository's default `GITHUB_TOKEN`; already-published releases are not overwritten, and failed runs can be retried to finish an unpublished draft. Current builds do not yet include Apple Developer ID signing or notarization.

Databases and snapshots are stored in `~/Library/Application Support/skillhub/`, and logs are written to `~/Library/Logs/skillhub/app.log`. GitHub imports require local Git 2.35+ and network access (using partial clone and sparse checkout). Git LFS files in unrelated repository paths do not affect scanning or importing; if a selected skill itself contains LFS files, fetch the full files manually and import via directory. For more usage details, see the [project README](../../README.md).

---

## 中文

桌面版将前端资源和本地 Go 服务一起打包为 macOS 应用。支持 Intel Mac（`darwin/amd64`）和 Apple Silicon Mac（`darwin/arm64`），最低支持 macOS 13。

### 构建和安装

在对应架构的 Mac 上准备 Go、Node.js 和 Xcode Command Line Tools，然后从项目根目录运行：

```sh
./deploy/desktop/build.sh             # Intel，默认 amd64
# ./deploy/desktop/build.sh arm64     # Apple Silicon
open .fino/desktop/darwin-amd64/skillhub-0.2.0-amd64.dmg
```

脚本使用 `npm ci` 安装前端依赖并构建桌面资源，再使用 Go 1.27.5 和 MyGo v0.10.0 打包，并使用 Go 的 DMG 工具生成带安装说明的磁盘映像。应用配置和版本号位于 [backend/mygo.json](../../backend/mygo.json)。默认输出为：

```text
.fino/desktop/darwin-amd64/skillhub.app
.fino/desktop/darwin-amd64/skillhub-0.1.0-amd64.dmg
```

Apple Silicon 的产物位于 `.fino/desktop/darwin-arm64/`，文件名中的架构为 `arm64`。DMG 文件名中的版本号取自 `backend/mygo.json`。打开 DMG 后将 `skillhub` 拖入「应用程序」快捷方式完成安装或替换，然后从「应用程序」启动即可（之后支持应用内自动更新）。安装后可以推出磁盘。已有技能库可以通过备份 ZIP 导入。

### 验证和发布

构建后可检查应用签名和磁盘映像：

```sh
codesign --verify --strict --verbose=2 .fino/desktop/darwin-amd64/skillhub.app
hdiutil verify .fino/desktop/darwin-amd64/skillhub-0.1.0-amd64.dmg
```

推送 `v1.2.3` 格式的标签会触发 [发布工作流](../../.github/workflows/release.yml)，使用标签中的版本号分别构建 Intel 和 Apple Silicon 的 DMG，并将它们与 SHA-256 校验文件发布到 GitHub Release。工作流使用仓库默认的 `GITHUB_TOKEN`；已发布的版本不会被重跑覆盖，失败后可重跑以完成尚未发布的草稿。当前构建没有配置 Apple Developer ID 签名和公证；自定义 DMG 还需接入签名和公证后才能开启相应配置。

数据库和快照保存在 `~/Library/Application Support/skillhub/`，日志位于 `~/Library/Logs/skillhub/app.log`。GitHub 收录需要本机 Git 2.35 或更高版本和网络，使用部分克隆和稀疏检出按需获取文件。仓库中其他目录使用 Git LFS 不影响扫描和收录；如果所选技能本身包含 LFS 文件，请先手动获取完整文件，再通过目录导入。更多使用说明见 [项目 README](../../README.md)。
