# skillhub

skillhub 是单机 Skill 技能库。直接导入或导出完整文件夹，也可以按 GitHub commit 收录第三方 Skill。已保存版本可离线查看、比对和导出。

## macOS 桌面版

在 Intel Mac 上准备 Go、Node.js 和 Xcode Command Line Tools，再从仓库根目录运行：

```sh
./build-desktop.sh
open .fino/desktop/darwin-amd64/skillhub-0.1.0-amd64.dmg
```

脚本使用 Go 1.27.4 和 MyGo v0.10.0，同时生成 `skillhub.app` 和 `.dmg`。打开磁盘映像，将 skillhub 拖到「应用程序」，推出磁盘后从「应用程序」启动。应用随包提供前端和本地 Go 服务，运行时可以直接从 Finder 启动。数据库和快照保存在 `~/Library/Application Support/SkillHub/`，日志在 `~/Library/Logs/SkillHub/app.log`。已有技能库可以通过备份 ZIP 导入。GitHub 收录需要本机 Git 2.35 或更高版本和网络，使用部分克隆和稀疏检出按需获取文件。仓库中其他目录使用 Git LFS 不影响扫描和收录；如果所选技能本身包含 LFS 文件，请先手动获取完整文件，再通过目录导入。

推送形如 `v1.2.3` 的标签后，GitHub Actions 会先运行 Go 测试，再构建 Intel 版 DMG，并将其和 SHA-256 校验文件发布到当前仓库的 GitHub Release。发布版本号取自标签，工作流使用仓库默认的 `GITHUB_TOKEN`，无需配置额外的发布令牌。已发布的版本不会被重跑覆盖；失败后可以重跑以完成尚未发布的草稿。首次使用前需将工作流文件推送到 GitHub：

```sh
git tag v1.2.3
git push origin v1.2.3
```

当前构建没有配置 Apple Developer ID 签名和公证，下载后 macOS 可能阻止直接打开应用；对外分发时需要另行配置签名和公证。

## 前后端分开部署

从项目根目录用 `.goreleaser.yaml` 构建两份 Linux AMD64 镜像。需要 Go 1.27.4 或更新版本、符合 `frontend/package.json` 要求的 Node.js、GoReleaser 2.15+、Zig 和 Docker。SQLite 需要 CGO，下面用 Zig 编译并静态链接到后端程序。GoReleaser 会安装前端依赖并构建网页，将镜像加载到本机 Docker。

```sh
CC='zig cc -target x86_64-linux-musl' \
  goreleaser release --config .goreleaser.yaml --snapshot --clean
```

首次部署时从 `.env.example` 创建 `.env`，并准备 Fino 的共享 Docker 网络。后端会在 `skillhub_data` 卷中自动创建 `logs/app.log`。

```sh
test -f deploy/compose/.env || cp deploy/compose/.env.example deploy/compose/.env
docker network inspect infra >/dev/null 2>&1 || docker network create infra
docker compose --env-file deploy/compose/.env \
  -f deploy/compose/compose.yaml up -d --wait
```

打开 `http://127.0.0.1:8082`。Caddy 提供页面，并通过 Docker 网络转发 `/skillhub/v1` 请求。SQLite、快照和导出文件保存在 `skillhub_data` 卷。容器部署时，可以直接从浏览器上传当前设备上的目录或 ZIP，无需挂载该目录。前端生产构建默认关闭桌面目录选择器。如果后端运行在有桌面环境的机器上，可在构建前端时设置 `VITE_DESKTOP_DIRECTORY_PICKER=true` 启用。

| 环境变量 | 默认值与用途 |
| --- | --- |
| `SERVER_HTTP_PORT` | `31101`，后端 HTTP 端口 |
| `SERVER_GRPC_PORT` | `31102`，Fino 本机 gRPC 端口 |
| `SERVER_DEBUG_PORT` | `31103`，Fino 本机调试端口，提供 `/readyz` 和 `/healthz` |
| `SKILLHUB_EXPORT_DIR` | 默认使用后端工作目录下的 `skillhub-data/exports` |

本地数据默认保存在 `backend/skillhub-data`。完整部署目录可在停止后端后复制 Docker 卷或本地数据目录。自定义 `db.dsn` 或 `SKILLHUB_SNAPSHOT_DIR` 后，复制时一并保存对应位置。版本快照以 ZIP 保存在快照目录。缺少快照的 GitHub 版本可按原 commit 重新拉取。

## 日常使用

「工作区」展示实际技能目录。选择工作区后，可以搜索、查看 Skill，通过「添加 Skill」从技能库勾选默认版本或新建 Skill。添加时会在需要时创建目标技能目录，遇到同名目录会停止并提示，不覆盖已有文件；技能库详情也可进入当前工作区添加。新建 Skill 的名称使用小写字母、数字和连字符，并填写用途。

工作区列表可将单个或选中的 Skill 保存到技能库；发现疑似重复时，可以比较并选择关联、跳过、独立保存或保存为已有条目的版本。已关联的 Skill 可查看状态和差异，将工作区内容保存为库中版本，或预览后应用默认版本及其他历史版本。从项目工作区保存或复用版本时会记录贡献项目，可在技能详情中查看；仅关联或应用版本不计入。保存默认不更改技能库默认版本；所有操作由用户发起，不自动同步。应用版本前会检查预览后的变化并保存恢复快照。删除工作区 Skill 会将原目录移至工作区根目录的 `.skillhub-trash/`，并保留技能库内容；可立即撤销，或在工作区回收站恢复、永久删除。每次删除保留独立记录与关联信息，恢复时不会覆盖同名目录。回收站不会自动清理；删除前会检查文件变化并保存快照，永久删除时也会清理对应快照。技能目录与回收站不在同一文件系统时无法删除。符号链接技能目录暂不支持更新和删除，包含 `.git` 的技能目录不能删除。

共享技能使用后端运行用户的 `~/.agents/skills`。首次在当前浏览器使用时，会发现 Codex、Claude Code、Cursor、GitHub Copilot、OpenCode、CodeBuddy、Junie 和 Pi 已存在的默认技能目录并添加到用户级工作区；以后可手动添加或移除，移除后不会自动重新添加。项目级工作区使用项目中的 `.agents/skills`。工作区列表保存在当前浏览器，移除工作区记录不会删除文件。扫描支持根目录和根目录下技能目录的符号链接；更深层及隐藏目录（包括 `.system`）不遍历。Skill 按目录修改时间从新到旧排列，时间相同时按目录路径排序；符号链接使用目标目录的修改时间。该时间可能随文件变动或迁移而变化，不等同于收录时间。扫描显示实际文件，不能证明 Agent 已加载。关联按后端实际目录持久化；桌面版使用本机用户目录，容器部署显示的是后端容器的目录。

回收站会标记清理未完成或原目录缺失的记录；前者可重试清理，也可复制后端快照路径并手动检查。快照是删除前的文件归档，可能不包含空目录或删除后的修改。若文件已恢复但关联或记录清理失败，页面会提示后续操作并刷新工作区。回收站占用磁盘空间，项目中的 `.skillhub-trash/` 可能被 Git 跟踪，可按需加入项目的 `.gitignore`。

目录、ZIP 和 GitHub 导入都可以在预览下方展开「整理信息（选填）」，在确认收录前填写短用途、分类、标签、来源名称、来源链接和备注。填写的信息应用到本批新增的 Skill。来源优先显示自定义名称，其次显示 GitHub 仓库或来源链接，均未提供时显示「未标注」。来源筛选按绑定的 GitHub 仓库或自定义来源归组；编辑展示名称不会改变绑定仓库和更新地址。详情页展示绑定仓库及当前查看版本已记录的来源。

- **技能筛选**。列表每次加载 30 项，显示符合当前搜索和筛选条件的总数。来源、分类和标签均支持搜索及多选，同一项内匹配任一选中值，不同项同时生效；搜索后的全选仅作用于搜索结果。
- **目录收录**。在「导入文件」中选择当前设备上包含 `SKILL.md` 的目录，可以预览并勾选要收录的 Skill。浏览器保留相对路径并打包上传，新增 Skill 的来源显示为「本机目录」。最多支持 10000 个文件，文件总大小和打包大小均不得超过 64 MiB。收录目录、ZIP 或工作区技能时，如果文件仍是 Git LFS 指针，需要先取得完整文件再重试。
- **在线发现**。在「发现」查看 skills.sh 的总榜、趋势榜和热门榜，或输入关键词搜索；在 GitHub 来源的技能旁点击「导入」，自动扫描仓库并匹配候选技能；已收录时可直接查看，未收录时确认并填写整理信息后收录。也可勾选多项或全选当前结果，按仓库扫描、确认候选目录并批量收录；失败的仓库或条目可以重试，停止时正在处理的请求可能已经完成，再次收录会检查已有条目。扫描遇到 `SKILL.md` 为 Git LFS 指针的目录时，会显示目录及处理提示，其他技能仍可收录。非 GitHub 来源可在原站查看，暂不支持直接收录。榜单通过解析公开页面获取并缓存五分钟，搜索通过 skills.sh 搜索接口获取，均需要网络。
- **GitHub 收录与更新**。粘贴仓库或 Skill 目录链接，预览实际 commit 后收录。后端运行期间按设置检查 Skill 的实际内容；仓库其他目录变化不会提示更新。设置中可选每小时、每天或每周检查，默认每天检查并提示，也可关闭或启用自动保存；每个 Skill 的版本页可覆盖策略、设置跟踪分支或标签并立即检查。列表的「有新版本」可打开固定 commit 的差异预览；已保存但未设为默认时显示「上游版本已保存」。自动保存不会更改默认版本或工作区。固定 commit 不参与定时检查；失败时保留上次结果并延迟重试，关闭服务期间不检查。
- **添加到工作区**。在技能库列表或详情中选择「添加到工作区」，选择用户级或项目工作区并确认目标目录后，添加该 Skill 的默认版本。也可以先添加项目，再继续添加 Skill。
- **版本和导出**。首次收录设为默认，后续保存可按需设为默认。在「版本」页点击版本号查看对应快照。列表的更多操作导出默认版本，详情的更多操作导出正在查看的版本；两处均可下载 ZIP 到当前设备，解压后得到一个以 Skill 命名的文件夹，也可选择或填写目录直接导出。目录由后端访问：本机部署时可导出到本机目录，容器部署时填写容器内的绝对路径。历史版本可删除，删除默认版本前先改选。
- **文件预览**。技能库和工作区详情支持预览不超过 1 MiB 的 PNG、JPEG、GIF 和 WebP 图片；其他二进制文件显示大小。
- **比对**。在 Skill 详情页的「版本」中点击「比对」。默认以当前 Skill 的默认版本为基准，可选择该 Skill 的其他版本、库里的另一个 Skill 或本地目录。
- **ZIP 导入和下载**。在首页点击「导入文件」，再选择「改用 ZIP 文件」。上传支持最多 64 MiB 的单个 ZIP，预览后可选择要导入的条目。扫描结果支持分批收录，每批最多 100 项。ZIP 上传暂存保留 24 小时，后续上传或确认导入时清理过期目录，过期后需要重新上传。上传、确认导入和附件下载的接口都在 skillhub 的 proto 中声明。
- **应用迁移备份**。在设置中选择「导出应用备份」或「恢复应用备份」，备份包含技能库、单项更新策略、GitHub 全局更新设置、工作区关联、当前浏览器的工作区列表和主题，最大 256 MiB。恢复时可分别选择是否替换浏览器设置和 GitHub 全局更新设置（后者默认不替换），技能库条目可预览并选择合并、独立导入或跳过；已有目录关联保留，跳过的技能不恢复关联。跨机器恢复时原路径可能失效，需重新选择目录并关联，浏览器访问授权需重新授予。备份不包含外部工作区文件、各项目的 Issues、运行日志或临时上传文件。
- **数据备份与恢复**。在技能库首页的「…」菜单中选择「导出技能库备份」或「导入备份」。备份 ZIP 包含整库的 Skill 元数据、标签、历史版本、默认版本选择和已保存的快照，最大 256 MiB。预览会提示同 ID、同来源、同名或有相同版本内容的条目，可选择合并到已有 Skill、独立导入或跳过。合并按内容摘要去重，校验保留副本，优先补齐默认版本和同 ID 版本的缺失或损坏快照，并保留主条目的默认版本、整理信息和更新策略。独立导入时恢复该条目的更新策略，跳过时不恢复。预览可展开查看将加入、补齐或跳过的版本。没有快照的版本仍保留记录；导出时如果发现已有快照损坏，会提示对应版本并停止导出，请先修复快照。跨机器恢复会保留原始本机来源路径。
- **安装命令**。详情页生成的命令会从当前 skillhub 地址下载 ZIP，在目标机器上需要 `curl` 和 `unzip`。直接调用安装命令 API 时，运行前设置 `SKILLHUB_URL` 为可访问的服务地址，例如 `http://127.0.0.1:8082`。
- **整理**。按名称、用途、来源、分类和标签查找。多选可批量修改分类和标签，或确认后删除所选 Skill 及其已保存版本。详情页的「… → 合并到其他 Skill」可预览版本变动，确认后保留选定主条目并移除当前重复条目。预览后条目或版本发生变化时需要重新预览。旧收录来源随主条目保留，并随整库备份恢复。

备份下载使用 `GET /skillhub/v1/library/backup`。交互式恢复先向 `POST /skillhub/v1/library/backup:preview` 的 multipart `file` 字段上传 ZIP，再向 `POST /skillhub/v1/library/backup:commit` 提交返回的 `uploadId` 和逐条选择。库内合并先调用 `POST /skillhub/v1/skills/{skill_id}:previewMerge`，再向 `POST /skillhub/v1/skills/{skill_id}:merge` 提交相同目标和预览返回的 `revision`。

批量删除接口为 `POST /skillhub/v1/skills:batchDelete`，请求体格式为 `{"skillIds":["01900000-0000-7000-8000-000000000001"]}`。每次提交 1–100 个 Skill ID，重复 ID 只处理一次，任一 ID 不存在时整批回滚。

## 开发与验证

修改契约后从项目根目录重新生成。

```bash
fino doctor --output=. --targets=api,service
fino build --output=. --targets=api,service
go -C go test ./...
go -C backend test ./...
npm --prefix frontend run build
```

前端继续使用仓库已有的 API 客户端。调整 HTTP 契约时，增加 `frontend` 生成目标并重新构建前端。

本地开发先从 `backend/.env.example` 创建 `backend/.env`。已有本地数据位于其他目录时，可在停服后迁入 `backend/skillhub-data`，也可通过 `db.dsn` 和 `SKILLHUB_SNAPSHOT_DIR` 继续使用原位置。执行 `npm --prefix frontend ci`，再分别运行 `go -C backend run ./cmd/skillhub-server` 与 `npm --prefix frontend run dev`。Vite 将业务 API 代理到本机后端，本机目录选择和 Git 使用当前用户的环境。

GitHub 收录完成日志包含进程启动以来的缓存命中、未命中、淘汰和收录阶段拉取尝试次数（`git_cache_hits_total`、`git_cache_misses_total`、`git_cache_evictions_total`、`git_import_fetches_total`）。这些是累计计数，不包含预览阶段的首次拉取；服务重启后归零。

## 后端分层

`cmd/skillhub-server` 负责配置、建表和依赖装配。Fino 生成的 HTTP 与 gRPC 路由进入 `app`，由 App 转换 Proto 入参、组装响应并映射业务错误。`domain/service` 管理收录、版本快照和元数据规则，通过 `domain/repo` 的仓储接口访问数据。`infra/repo` 负责 SQLite 查询、事务和游标分页。
