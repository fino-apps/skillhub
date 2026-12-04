# macOS 桌面版

桌面版将前端资源和本地 Go 服务一起打包为 macOS 应用。目前构建目标为 Intel Mac（`darwin/amd64`），最低支持 macOS 13。

## 构建和安装

在 Intel Mac 上准备 Go、Node.js 和 Xcode Command Line Tools，然后从项目根目录运行：

```sh
./deploy/desktop/build.sh
open .fino/desktop/darwin-amd64/skillhub-0.1.0-amd64.dmg
```

脚本使用 `npm ci` 安装前端依赖并构建桌面资源，再使用 Go 1.27.4 和 MyGo v0.10.0 打包。应用配置和版本号位于 [backend/mygo.json](../../backend/mygo.json)。默认输出为：

```text
.fino/desktop/darwin-amd64/skillhub.app
.fino/desktop/darwin-amd64/skillhub-0.1.0-amd64.dmg
```

DMG 文件名中的版本号取自 `backend/mygo.json`。打开 DMG，将 skillhub 拖到「应用程序」，推出磁盘后从「应用程序」启动。已有技能库可以通过备份 ZIP 导入。

## 验证和发布

构建后可检查应用签名和磁盘映像：

```sh
codesign --verify --strict --verbose=2 .fino/desktop/darwin-amd64/skillhub.app
hdiutil verify .fino/desktop/darwin-amd64/skillhub-0.1.0-amd64.dmg
```

推送 `v1.2.3` 格式的标签会触发 [发布工作流](../../.github/workflows/release.yml)，使用标签中的版本号构建 DMG，并将其与 SHA-256 校验文件发布到 GitHub Release。工作流使用仓库默认的 `GITHUB_TOKEN`；已发布的版本不会被重跑覆盖，失败后可重跑以完成尚未发布的草稿。当前构建没有配置 Apple Developer ID 签名和公证，对外分发需另行配置。

数据库和快照保存在 `~/Library/Application Support/SkillHub/`，日志位于 `~/Library/Logs/SkillHub/app.log`。GitHub 收录需要本机 Git 2.35 或更高版本和网络，使用部分克隆和稀疏检出按需获取文件。仓库中其他目录使用 Git LFS 不影响扫描和收录；如果所选技能本身包含 LFS 文件，请先手动获取完整文件，再通过目录导入。更多使用说明见 [项目 README](../../README.md)。
