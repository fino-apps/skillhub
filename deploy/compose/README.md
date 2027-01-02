# Docker Compose

[English](#english) | [中文](#中文)

---

## English

> The server currently only supports loopback listeners. The existing Compose configuration has not been adapted yet and is not ready for deployment.

### Scope and Cross-Platform Boundaries

- **macOS Desktop (recommended)**: Supports macOS 13+ (Apple Silicon / Intel) with full local directory scanning, native folder picker, workspace sync and trash, local usage statistics, built-in MCP, and Keychain credential encryption.
- **Docker Compose (boundaries)**: Even after network listener and authentication adaptation, a container environment does **not** support scanning host agent directories (such as `~/.codex`, `~/.claude`), native folder pickers, or local MCP process management. It is only suitable as a browser-based library archive, preview, and ZIP import/export endpoint.
- **Windows / Linux Desktop**: To be evaluated and adapted on top of `MyGo` builds and user-level agent path presets once the macOS core flow stabilizes.

`compose.yaml` runs the skillhub backend and frontend. `compose.infra.yaml` provides reusable logging, metrics, and tracing services; both connect via the `infra` Docker network.

Commands run from the repository root by default. For cluster deployment, see the [Helm docs](../helm/README.md).

### Build and Release

Install GoReleaser 2.15+, the Go version required by `go.mod`, and Docker with Buildx. See `frontend/package.json` for the Node.js version; the build hook installs frontend dependencies and builds static assets.

The commands below build `linux/amd64` images. SQLite uses CGO and is statically linked via Zig. Before deploying to a NAS or other host, verify the target architecture matches.

#### Local Build

```sh
goreleaser check --config .goreleaser.yaml
CC='zig cc -target x86_64-linux-musl' \
  goreleaser release --config .goreleaser.yaml --snapshot --clean
```

Snapshot loads images into local Docker and writes archives and checksums to `.fino/release/`. Pass `--skip=publish` to skip image builds.

#### Release Build

On a clean working tree checked out at a versioned Git tag, log in to the registry configured in `dockers_v2.images`. A release build pushes app images according to the config. Pin the released tag in `.env` for easier rollbacks.

```sh
CC='zig cc -target x86_64-linux-musl' \
  goreleaser release --config .goreleaser.yaml --clean
```

### Configuration and Startup

#### Prepare Configuration

Create `deploy/compose/.env` from the example on first deployment. When updating, keep the existing `PAGINATION_ENCODED_KEY` so issued pagination tokens remain valid.

```sh
test -f deploy/compose/.env || cp deploy/compose/.env.example deploy/compose/.env
```

Align `IMAGE_REPOSITORY`, `SKILLHUB_SERVER_IMAGE`, and `SKILLHUB_FRONTEND_IMAGE` with your local build or target release tag. Verify full image names and tags with the command below. When enabling the shared observability stack, set `GRAFANA_ADMIN_PASSWORD` in the same `.env`.

```sh
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml config --images
```

#### Start

When bringing up the shared observability stack for the first time, start it before the app. If it is already running, run only the second command.

```sh
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.infra.yaml up -d --wait
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml up -d --wait
```

skillhub uses local SQLite and can run without the observability stack. Create the shared network with `docker network create infra` on first deployment (or reuse the existing one).

#### Access and Data

For direct access over Tailscale, configure the entry point in `deploy/compose/.env`:

```dotenv
SKILLHUB_FRONTEND_BIND=100.118.125.84
SKILLHUB_FRONTEND_PORT=30011
SKILLHUB_URL=http://100.118.125.84:30011
```

`SKILLHUB_FRONTEND_BIND` and `SKILLHUB_FRONTEND_PORT` control the host bind address and port. Set `SKILLHUB_URL` to the actual URL opened in the browser so the backend validates API requests correctly. Behind an HTTPS reverse proxy, keep the loopback bind, set `SKILLHUB_URL` to the HTTPS URL, and preserve the browser `Host` header.

For local access, use the default `http://127.0.0.1:8082` and leave `SKILLHUB_URL` empty. When the observability stack is enabled, Grafana is served at `/monitor/` on the same origin.

SQLite, snapshots, uploads, and exports persist in the `skillhub_data` volume and survive container recreation. Stop the backend before backing up the volume.

In container deployments, upload directories or ZIPs from the browser without mounting source folders. Production frontend builds disable the desktop directory picker by default; set `VITE_DESKTOP_DIRECTORY_PICKER=true` at build time if the backend runs on a desktop environment.

Backend default ports are `31101` (HTTP), `31102` (gRPC), and `31103` (debug), configurable via `SERVER_HTTP_PORT`, `SERVER_GRPC_PORT`, and `SERVER_DEBUG_PORT`. Override the export directory with `SKILLHUB_EXPORT_DIR` (defaults to `skillhub-data/exports` under the backend working directory).

If you customize `db.dsn` or `SKILLHUB_SNAPSHOT_DIR`, include those paths in backups as well. Version snapshots are stored as ZIP files; missing GitHub snapshots can be re-fetched from their original commit.

### Status, Logs, and Shutdown

The backend writes logs to `logs/app.log` inside the `skillhub_data` volume across container restarts.

```sh
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml ps
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml exec skillhub-server tail -f /app/skillhub-data/logs/app.log
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml logs -f
```

Stop the application stack:

```sh
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml down
```

Once no other services depend on the observability stack, run `down` on `compose.infra.yaml`. `down -v` deletes persistent volumes.

### Offline Bundle

An offline bundle packages images, Compose files, and backend config for transfer to a NAS or another Docker host. First complete the [local build](#local-build) or pull the app images, then pull the shared platform images referenced in `.env`. Confirm the target host architecture matches.

The bundle includes your current `.env`; treat it as a credential file. Back up and restore the `skillhub_data` volume separately when migrating existing data.

```sh
PACKAGE_NAME="package-$(date +%Y%m%d-%H%M%S)"
PACKAGE_DIR="${PWD}/.fino/release/${PACKAGE_NAME}"

mkdir -p "${PACKAGE_DIR}/deploy" "${PACKAGE_DIR}/backend" "${PACKAGE_DIR}/images"

for compose in compose.infra.yaml compose.yaml; do
  docker compose \
    -f "deploy/compose/${compose}" \
    --env-file "deploy/compose/.env" \
    config --images
done | sort -u > "${PACKAGE_DIR}/images/images.txt"

#xargs docker image save \
#  -o "${PACKAGE_DIR}/images/images.tar" \
#  < "${PACKAGE_DIR}/images/images.txt"

cp -R deploy/compose "${PACKAGE_DIR}/deploy/"
cp -R backend/configs "${PACKAGE_DIR}/backend/"

COPYFILE_DISABLE=1 tar -C "${PWD}/.fino/release" \
  -czf "${PACKAGE_DIR}.tgz" "${PACKAGE_NAME}"
(cd .fino/release && shasum -a 256 "${PACKAGE_NAME}.tgz" > "${PACKAGE_NAME}.tgz.sha256")
```

Transfer both `.tgz` and `.tgz.sha256` to the target host, then verify, extract, and load the images:

```sh
shasum -a 256 -c package-*.tgz.sha256
tar -xzf package-*.tgz
docker image load -i package-*/images/images.tar

cd package-*/
docker compose -f "deploy/compose/compose.infra.yaml" --env-file "deploy/compose/.env" up -d --wait
docker compose -f "deploy/compose/compose.yaml" --env-file "deploy/compose/.env" up -d --wait
```

---

## 中文

> 当前服务仅支持本机回环地址监听，现有 Compose 配置尚未适配，暂不可用于部署。

### 适用范围与跨平台边界

- **macOS 桌面版（当前推荐）**：支持 macOS 13+（Apple Silicon / Intel），完整提供本机目录扫描、原生文件夹选择器、工作区同步与回收站、本地调用统计、内置 MCP 与 Keychain 凭据加密。
- **Docker Compose（边界说明）**：即便后续完成网络监听与鉴权适配，容器环境也**不支持**宿主机 Agent 目录扫描（如 `~/.codex`、`~/.claude`）、原生文件选择器与本机 MCP 进程管理；仅适合作为浏览器端技能库归档、预览与 ZIP 导入/导出入口。
- **Windows / Linux 桌面版**：待 macOS 主流程稳定后，按需评估并推进对应平台的 `MyGo` 构建与用户级 Agent 路径预设适配。

`compose.yaml` 运行 skillhub 后端和前端。`compose.infra.yaml` 提供可复用的日志、指标和链路观测服务，两者通过 Docker 网络 `infra` 连接。

命令默认在项目根目录执行。集群部署见 [Helm 文档](../helm/README.md)。

### 构建与发布

准备 GoReleaser 2.15+、项目 `go.mod` 要求的 Go，以及带 Buildx 的 Docker。Node.js 版本见 `frontend/package.json`，构建 hook 会安装前端依赖并生成静态资源。

以下命令生成 `linux/amd64` 镜像。SQLite 后端启用了 CGO，通过 Zig 编译并静态链接。部署到群晖等设备前，先确认目标机支持该镜像架构。

#### 本地构建

```sh
goreleaser check --config .goreleaser.yaml
CC='zig cc -target x86_64-linux-musl' \
  goreleaser release --config .goreleaser.yaml --snapshot --clean
```

Snapshot 将镜像加载到本机 Docker，归档和校验文件写入 `.fino/release/`。使用 `--skip=publish` 会跳过镜像构建。

#### 正式发布

在干净工作区切到带版本 Git tag 的提交，并登录 `dockers_v2.images` 指定的镜像仓库。正式构建按配置推送应用镜像。部署时可在 `.env` 中使用本次发布的版本标签，便于回滚。

```sh
CC='zig cc -target x86_64-linux-musl' \
  goreleaser release --config .goreleaser.yaml --clean
```

### 配置与启动

#### 准备配置

首次部署时从示例创建 `deploy/compose/.env`。更新时保留已有的 `PAGINATION_ENCODED_KEY`，以免已发出的分页 token 失效。

```sh
test -f deploy/compose/.env || cp deploy/compose/.env.example deploy/compose/.env
```

将 `IMAGE_REPOSITORY`、`SKILLHUB_SERVER_IMAGE` 和 `SKILLHUB_FRONTEND_IMAGE` 与本地构建产物或要部署的发布版本对齐。可以用下方命令核对完整镜像名和标签。启用共享观测平台时，在同一份 `.env` 中设置 `GRAFANA_ADMIN_PASSWORD`。

```sh
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml config --images
```

#### 启动

首次运行共享观测平台时，先启动平台，再启动业务。共享平台已运行时，直接执行第二条命令。

```sh
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.infra.yaml up -d --wait
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml up -d --wait
```

skillhub 使用本地 SQLite，可以只启动业务。首次部署时用 `docker network create infra` 创建业务所需的网络，已有同名网络可直接复用。

#### 访问与数据

通过 Tailscale 直接访问时，在群晖的 `deploy/compose/.env` 中统一配置访问入口，再按前面的业务 Compose 命令启动。

```dotenv
SKILLHUB_FRONTEND_BIND=100.118.125.84
SKILLHUB_FRONTEND_PORT=30011
SKILLHUB_URL=http://100.118.125.84:30011
```

`SKILLHUB_FRONTEND_BIND` 和 `SKILLHUB_FRONTEND_PORT` 决定宿主机监听的地址和端口。`SKILLHUB_URL` 填浏览器实际打开的地址，供后端校验 API 请求。使用群晖 HTTPS 反向代理时，可以保留回环绑定，将 `SKILLHUB_URL` 设为 HTTPS 地址，并让代理保留浏览器的 Host。

本机访问时可使用默认入口 `http://127.0.0.1:8082`，并留空 `SKILLHUB_URL`。启用共享观测平台后，Grafana 入口是同一地址下的 `/monitor/`。

SQLite、快照、上传暂存和导出文件保存在 `skillhub_data` 卷，应用重建时会复用该卷。备份 SQLite 和文件时，先停后端，再备份整卷。

容器部署时可从浏览器上传目录或 ZIP，无需挂载源目录。前端生产构建默认关闭桌面目录选择器；如果后端运行在有桌面环境的机器上，可在构建前端时设置 `VITE_DESKTOP_DIRECTORY_PICKER=true` 启用。

后端默认使用 HTTP 端口 `31101`、gRPC 端口 `31102` 和调试端口 `31103`，可分别通过 `SERVER_HTTP_PORT`、`SERVER_GRPC_PORT` 和 `SERVER_DEBUG_PORT` 修改。导出目录可通过 `SKILLHUB_EXPORT_DIR` 指定，默认位于后端工作目录的 `skillhub-data/exports`。

自定义 `db.dsn` 或 `SKILLHUB_SNAPSHOT_DIR` 后，备份时也需保存对应位置。版本快照以 ZIP 存储；缺少快照的 GitHub 版本可按原 commit 重新拉取。

### 查看状态、日志与停止

后端启动后会在 `skillhub_data` 卷中自动创建 `logs/app.log`，容器重建时会保留日志。

使用 `ps` 查看容器状态，使用 `tail` 跟踪后端日志。前端和容器启动脚本的输出仍可通过 `docker compose logs` 查看。

```sh
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml ps
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml exec skillhub-server tail -f /app/skillhub-data/logs/app.log
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml logs -f
```

停止业务时执行以下命令。

```sh
docker compose --env-file deploy/compose/.env -f deploy/compose/compose.yaml down
```

确认其他服务已停用共享平台后，可对 `compose.infra.yaml` 执行 `down`。`down -v` 会删除持久化卷。

### 离线包

离线包包含镜像、Compose 配置和后端配置，可用于传到群晖或其他 Docker 主机。打包前先完成[本地构建](#本地构建)或拉取应用镜像，再按 `.env` 拉取共享平台镜像。确认目标机的架构与打包的镜像一致。

包内包含当前 `.env`，请按凭据文件保管。迁移已有 skillhub 时，另行备份和恢复 `skillhub_data` 卷。

```sh
PACKAGE_NAME="package-$(date +%Y%m%d-%H%M%S)"
PACKAGE_DIR="${PWD}/.fino/release/${PACKAGE_NAME}"

mkdir -p "${PACKAGE_DIR}/deploy" "${PACKAGE_DIR}/backend" "${PACKAGE_DIR}/images"

for compose in compose.infra.yaml compose.yaml; do
  docker compose \
    -f "deploy/compose/${compose}" \
    --env-file "deploy/compose/.env" \
    config --images
done | sort -u > "${PACKAGE_DIR}/images/images.txt"

#xargs docker image save \
#  -o "${PACKAGE_DIR}/images/images.tar" \
#  < "${PACKAGE_DIR}/images/images.txt"

cp -R deploy/compose "${PACKAGE_DIR}/deploy/"
cp -R backend/configs "${PACKAGE_DIR}/backend/"

COPYFILE_DISABLE=1 tar -C "${PWD}/.fino/release" \
  -czf "${PACKAGE_DIR}.tgz" "${PACKAGE_NAME}"
(cd .fino/release && shasum -a 256 "${PACKAGE_NAME}.tgz" > "${PACKAGE_NAME}.tgz.sha256")
```

将生成的 `.tgz` 与 `.tgz.sha256` 一起传到目标机，在存放这对文件的目录中校验、解包并导入镜像。

```sh
shasum -a 256 -c package-*.tgz.sha256
tar -xzf package-*.tgz
docker image load -i package-*/images/images.tar

cd package-*/
docker compose -f "deploy/compose/compose.infra.yaml" --env-file "deploy/compose/.env" up -d --wait
docker compose -f "deploy/compose/compose.yaml" --env-file "deploy/compose/.env" up -d --wait
```
