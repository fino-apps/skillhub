# 自更新与 CI 发布

## `mygo.json` 更新配置

在 `backend/mygo.json` 的 `updates` 字段配置公钥与发布仓库：

```json
{
  "updates": {
    "publicKey": "<ed25519-public-key>",
    "github": "<owner>/<repo>"
  }
}
```

打包时通过环境变量 `MYGO_UPDATER_PRIVATE_KEY` 注入对应私钥（CI 中存放在仓库 Secrets，不要入库）。

## 桌面端自更新接入

- 在桌面端实现文件（如 `version_desktop.go`）封装 `mygo.Updater`：
  - `Enabled()`：返回 `mygo.Updater.Enabled()`，并透传给前端决定是否展示更新入口。
  - `Check(ctx)`：调用 `mygo.Updater.Check(ctx)`，转换为业务层的版本、说明、RFC3339 发布时间和 `Install` 回调。
  - `Relaunch()`：调用 `mygo.App.Relaunch()`。
  - 若当前运行版本为预发布版（包含 `-`，如 `0.1.0-alpha.1`），初始化时调用 `mygo.Updater.SetPrereleases(true)`。
  - 若 `selfUpdater.Check` 返回 `404`（例如尚未上传目标平台的 `update-<os>-<arch>.json`），可回退到 GitHub Releases API 提示手动下载。
- 版本号优先读取 `mygo.App.Version()`，为空时回退构建注入的 `appVersion`，最终回退 `"dev"`。
- 非桌面端（如 `version_default.go`）返回 `nil` updater 且 `IsDesktop: false`、`UpdateSupported: false`。

## GitHub Actions 发布要点

- **Tag 校验与矩阵裁剪**：
  - 正式版 tag 格式：`v1.2.3`，构建全部目标平台（如 macOS `amd64`/`arm64` 与 Windows `amd64`）。
  - 预发布 tag 格式：`v1.2.3-(alpha|beta|rc).1`，按需要裁剪构建矩阵（如仅构建 macOS 单个架构）以节省资源。
  - 在构建前从 tag 写入 `backend/mygo.json` 的 `version`。
- **Runner 选择**：按 GitHub Actions 可用性选择 macOS runner（例如 Intel 使用 `macos-15-intel`，Apple Silicon 可在 `macos-15` 排队异常时改用 `macos-26`）。
- **更新产物收集**：除安装包（`.dmg` / `.exe`）及 `.sha256` 外，一并收集同目录生成的 `update-<os>-<arch>.json`、`*.tar.gz` 和 `*.delta` 上传至 Release。
- **幂等与安全**：发布前检查目标 tag 是否已存在非草稿 Release，避免覆盖已发布版本。
- **Changelog 与指引**：优先提取 `CHANGELOG.md` 中精确匹配版本号的章节（注意不要误匹配正式版与预发布版前缀），缺失时回退 `git log`；附带对比链接及未签名平台首次打开指引。
