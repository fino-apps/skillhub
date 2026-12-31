# 构建与验证

用于目标选择、生成、工具链、运行故障、发布与生成漂移排查。按改动选择下面的检查，不把全部流程当作每次任务的门禁。

## 命令与目标

在项目根目录运行，或显式指定项目路径。生成项目使用仓库配置/锁定版本的 `fino`；验证 Fino 源码时使用 `go run ./cmd/fino`，记录命令与版本。

```bash
fino doctor --output=. --targets=<targets>
fino build --output=. --targets=<targets>
```

两者必须显式指定 `--targets`；一次构建合并已有且受影响的目标，不为验证新增目标。

| 目标 | 何时选择 | 输出/依赖 |
|---|---|---|
| `api` | 刷新 Go 类型、契约文档或 IR | `go/`、`docs/`、`.fino/ir/`，其他产物按契约生成 |
| `service` | 受影响的 `backend/` | 自动准备 API/IR，再生成后端 |
| `client` | 受影响的 `go/*/client/` | 自动准备 API/IR，可独立运行，不依赖 `service` |
| `frontend` | 受影响的前端生成契约/模板 | 自动准备 API/IR，再生成前端 |
| `sidecar` | 受影响的 `backend/cmd/*-sidecar-server/` | 必须同时选择 `service` |

`service`、`client`、`frontend` 隐式生成 API/IR。例如已有后端、客户端和前端用 `--targets=service,client,frontend`，有 sidecar 再加 `sidecar`。

## 纯 Proto 数据类型项目

```bash
fino create --types --package=uncut --repo=github.com/acme/uncut
cd uncut
fino doctor --targets=api
fino build --targets=api
go test ./...
```

`--types` 初始化根目录的 `go.mod`，生成包仍位于 `go/<package>/`。如果项目已有 `go/go.mod`，构建优先使用该子模块。`service` 使用独立的 `go/` 模块布局。纯类型脚手架的协作 skills 可通过 `fino create skills` 按需安装。

## 生成与产物

1. 对 proto/生成器改动，先为所选目标运行 `doctor`，区分环境缺失与生成失败。
2. 构建所有受影响目标，检查生成签名、JSON 名称、FieldMask、分页链接、响应映射和用户代码保留情况，再适配项目代码。
3. 运行相关契约/传输或代表性项目测试；编译通过不能证明线协议、授权或生命周期正确。

API 构建按 Proto 源路径生成 Go 类型、Markdown 文档和 `.fino/ir/`。有 `service` 才调用 `protoc-gen-go-grpc`，有 HTTP 绑定才生成 OpenAPI 及配套 schema，有启用的 `(fino.model)` 才生成 `docs/er.md`。

`doctor` 编译 Proto 并检查所需插件。选择 `service` 时，还会校验已有 IR 清单和载荷哈希。后端生成直接消费本轮编译的 IR。

API 和 Go SDK 共用 `.fino/ir/api-outputs.json`。重建只清理已失效且内容仍匹配记录的文件。选择 `client` 时生成 SDK，其余构建保留仍有对应服务的 SDK。

模型 ER 图的展示选项与显式关系在 `.fino/er.yaml` 中维护。`fino create` 提供带注释的配置，`fino build` 读取配置生成 `docs/er.md`，缺少的配置项使用默认值。ER 关系只用于文档。

模型及消息生命周期检查见[契约](contracts.md)。

## Go 依赖

常规 Go 依赖由对应模块的 `go.mod` 和 Go 模块解析管理。`package.yaml` 的 `package.dependencies` 只记录用户自行维护的固定版本（`module@version`）。日常开发保留已有条目，只有用户明确要求修改这里的版本约束时才增删或更新。

Fino 将已有声明写入相关 Go 模块的 `require`，应用这些声明时保留已有 `replace`。后端构建会单独设置本地 API 模块的 `replace`。构建按需运行 `go mod tidy`。按用户要求修改版本约束后，重新生成受影响目标，再测试和编译。

## 服务配置

Server 和 sidecar 通过 `backend/infra/nacos.LoadServiceConfig` 加载配置。`NACOS_SERVER_ADDR` 留空时使用 `backend/configs/*.yaml`。有地址时启动阶段优先读取 Nacos，远端不可用或配置无效时回退到本地，发布后需要重启服务。

Nacos API 地址填写 `host:port`，SDK 的 gRPC 端口为 API 端口加 1000。默认 Group 为 `DEFAULT_GROUP`，Data ID 为 `<service>.yaml`，public 命名空间 ID 留空。发布时合并 `backend/configs/` 的顶层 YAML，保留环境变量占位符，凭据通过部署环境提供。远端配置成功加载后作为完整配置使用。

生成器更新带生成标记的 `server.go`，保留无标记的 `server.go`、`bootstrap.go` 。生成服务时，`backend/` 和 `deploy/compose/` 各自从同目录的 `.env.example` 初始化缺失的 `.env`，重建会保留已有文件。更新启动配置时合并对应改动并保留项目装配、环境配置和分页密钥。

## 最小验证

| 改动 | 验证 |
|---|---|
| Proto/API | 构建所有已有且受影响目标，检查 diff，验证变化的契约/传输行为 |
| 后端实现 | 完成 [Go 排版复查](go-style.md#交付前排版复查)后运行受影响包测试。跨包时在 `backend/` 执行 `go test ./...` |
| 启动装配、生成签名、依赖组合 | 后端测试，并在 `backend/` 执行 `go vet ./...`、`go build ./cmd/<service>-server` |
| Client 生成 | 构建 `client`，测试生成的 Go 模块或受影响消费者 |
| 前端实现 | 按项目脚本检查。标准脚手架在 `frontend/` 执行 `npm run build`，首次生成或干净检出时先执行 `npm ci` |
| 前端生成契约/模板 | 构建 `frontend` 及其他受影响目标，再做前端检查/构建 |
| 设置/工具链 | 对相关目标运行 `doctor` |

组合改动组合检查，复用现有测试/Make 目标，最后运行 `git diff --check`；报告实际结果及未验证边界。

## 发布前验证

仅在用户明确要求发布前准备、发版、提 PR 或全量检查时执行，日常开发不自动升级到此流程。

若项目包含 `.githooks/verify.sh`，优先直接运行 `./.githooks/verify.sh`（用户也可手动调用，或执行 `git config core.hooksPath .githooks` 在推送前自动运行；快速自检用 `./.githooks/verify.sh --fast`）。无此脚本时，按以下步骤执行：

1. **`backend/`**：若 `backend/Makefile` 含 `verify` 目标（如 `test-full`、`vet`、`lint`、`sec`、`vuln`），执行 `make -C backend verify`；否则执行 `go test ./...`、`go vet ./...`，按项目已有工具补跑 `golangci-lint`、`gosec`、`govulncheck`。
2. **`go/`**：若 `go/Makefile` 含 `verify` 目标则执行 `make -C go verify`；若不存在 `go/Makefile` 但存在 `backend/Makefile` 的 `verify` 目标，直接复用 `make -C go -f ../backend/Makefile verify`；否则执行 `go test ./...` 与 `go vet ./...`（项目已配置 lint 或漏洞扫描时一并执行）。
3. **按需检查**：涉及前端改动时在 `frontend/` 执行 `npm run build`；涉及契约或生成行为变化时补充[生成漂移](#生成漂移按需)与[已发布契约的兼容性](#已发布契约的兼容性)检查。
4. **收尾与报告**：执行 `git --no-pager diff --check`。若 `govulncheck` 或本地回环测试受网络/沙箱限制，如实列出未验证项和原因，不静默跳过；报告中逐项给出实际结果。

## 首个失败点

| 失败层 | 首要动作 |
|---|---|
| 前置条件 | 用 `doctor` 定位缺少的命令或无效项目文件 |
| Proto 编译 | 修复契约/import，再构建受影响目标 |
| IR/生成 | 刷新 API，检查清单、哈希、依赖或模板不一致 |
| 编译 | 先确认产物与契约一致，再调整必要的项目自有签名/调用方 |
| 运行时 | 沿 `transport -> middleware -> app -> domain -> repository/dependency` 追踪 |

后续阶段失败时可能留下部分产物，以首个失败命令为依据，不能用“文件存在”代替成功。运行时只启动受影响服务与必要依赖，验证健康检查或相关 RPC；清理遵循项目工作项协议。

Go 服务生成由 `build/gokit` 调用 `deploy/generator` 写入项目目录。`deploy/compose/compose.yaml` 和 `backend/build/` 下的构建文件在首次生成后由项目维护，不会被覆盖；其他部署资产按生成规则刷新。部署资产与版本发布产物 `.fino/release/` 分开管理。

发布变化要核对 `.fino/frontend`、`frontend/Dockerfile`、`.goreleaser.yaml` 与 `deploy/compose/compose.yaml` 的一致性；同时存在应用和基础设施 compose 时分别验证。

## 生成漂移（按需）

复用现有门禁和 Fino 命令；仅用户要求建设自动化时新增脚本或 CI，基础设施验证放集成目标。需要检查漂移时：

1. 将当前契约、配置、必需输入（含相关未提交/新增文件）复制到临时目录，排除 `.git`、缓存、凭据和运行数据。工具及依赖版本保持一致。
2. 执行 `fino build --output=<temporary-project> --targets=<owned-targets>`。
3. 比较明确的受管清单：IR、protobuf/文档/OpenAPI/schema、生成客户端、`frontend/generated/` 和其他 `DO NOT EDIT` 文件。比较预期与现有路径的并集，暴露新增、变更、过期文件。
4. 混合代码和项目自有文件只检查需协调的变化，不整体比较 `backend/` 或 `frontend/` 作为失败判据。报告首个不同路径及责任源，不明归属的过期文件先确认再删。

无清单时结合目标路径与文件头界定范围，并报告限制。建立默认生成基线也使用这种隔离方式，不能覆盖已演进项目。

## 已发布契约的兼容性

已发布契约变化必须检查兼容性，范围见[契约](contracts.md)。使用同一工具链，将 descriptor/IR 与指定 commit/tag 基线比较；缺少基线或比较器时检查源 diff，并明确未做自动兼容性验证。

破坏性变更（含事件 subject/durable consumer）需要版本或迁移决策；descriptor 检查不能替代授权、错误映射、数据库或消息代理的运行测试。
