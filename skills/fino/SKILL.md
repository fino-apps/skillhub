---
name: fino
description: 实现、调试和维护 Fino 生成的项目，涵盖 Proto 数据类型与服务契约、生成代码归属、后端与前端实现、构建验证及发布。不用于非 Fino 项目的通用开发。
---

# Fino

让 proto、生成产物和项目实现保持一致：修改责任源，保留用户扩展点，验证受影响的行为。

## 工作方式

1. 先读项目 `AGENTS.md` 和工作区 diff。运行方式和接口示例查 `README.md`。根据 `proto/`、Go 模块布局、`package.yaml` 和已有的 `fino.yaml` 判断项目类型，再选择目标。
2. 按下表读取相关参考，定位责任源后修改。审查先收集证据；只改实现时不重新生成。
3. 契约或生成行为变化时刷新已有且受影响的目标，检查 diff 并适配项目代码。本次新增、修改或移动了手写 Go 代码时，完成实现和生成适配后，执行一轮独立的 [Go 排版复查](references/go-style.md#交付前排版复查)，再按[最小验证](references/build-and-verify.md#最小验证)检查受影响范围。验证后若修了 Go 代码，对再次变动的部分重做排版复查。仅在用户明确要求发布前准备、发版、提 PR 或全量检查时，才执行[发布前验证](references/build-and-verify.md#发布前验证)。
4. 报告改动、验证结果和未验证边界。失败时先定位首个失败层，在授权范围内修复。

| 范围 | 参考 |
|---|---|
| Proto、模型、API、HTTP 绑定、消息 | [契约](references/contracts.md) |
| RPC、领域、仓储、映射、认证、错误处理、下游调用 | [后端实现](references/implementation-patterns.md) |
| Go 代码排版规则、正反例与交付前排版复查 | [Go 代码排版](references/go-style.md) |
| 页面、路由、状态、API 集成 | [前端实现](references/frontend-implementation.md) |
| 生成、Go 依赖、工具链、启动、发布前验证、漂移与兼容性验证 | [构建与验证](references/build-and-verify.md) |

只读本次涉及的参考。需要布局设计时使用可用的 `frontend-design`；浏览器自动化仅在用户明确要求时使用 `playwright`；安全审查按需使用匹配的 skill。

## 文件归属

| 责任源 | 内容 |
|---|---|
| `proto/` | 数据类型、服务契约、模型和生成选项 |
| `package.yaml` | 包身份。`package.dependencies` 的版本约束由用户维护，按明确要求更新 |
| 各 Go 模块的 `go.mod` | 常规 [Go 依赖](references/build-and-verify.md#go-依赖) |
| `fino.yaml` | 服务和基础设施 |
| Fino 生成器/模板、共享运行时 | 生成代码、协议绑定、布局、脚手架及通用运行行为 |
| 项目代码 | 用例、领域规则、适配器、迁移、运行配置和 UI |

- 不手改 `DO NOT EDIT` 文件或 `.fino/ir/`，也不通过删除标记改变归属。
- 脚手架首次创建后交给项目维护的文件可直接修改，例如 `backend/cmd/<service>-server/bootstrap.go`。`app/app.go` 的 RPC 方法体可扩展，保留生成签名、合并标记和已有用户逻辑。其他路径的编辑方式见[后端实现](references/implementation-patterns.md)和[前端实现](references/frontend-implementation.md)。
- 项目维护自己的 `README.md`、`AGENTS.md` 和请求示例。运行或调用方式变化时同步 README 和请求示例，项目特有的代码归属和验证要求记录在 `AGENTS.md`。
- 归属不明时先查项目 `AGENTS.md`、文件头和合并标记。仍无法确认时，用项目所用 Fino 版本在临时副本中按相同契约、配置和目标重建并比较。重建前后内容一致时，文件可能是被保留，也可能是生成内容相同。证据不足时，将归属留待确认。
- 通用修复提交给 Fino 生成器或共享运行时，不在项目中用临时变通掩盖生成缺陷；业务策略、服务名、端口及事故记录留项目。

## 约定与工作项

遵守归属、分层、协议、安全和兼容性边界；格式及日志默认值服从项目规范。可选约定按项目选择，不照搬示例改写已有 API、字段编号或技术栈。说明以中文为主，代码符号、路径、配置键和协议名称保持原样。

后端高频红线：`app/app.go` 中的 RPC 直接适配请求并调用领域用例，不新增仅透传 `ctx` 和原始请求的同包转发；API↔领域纯转换统一放 `app/mapper/<domain>_mapper.go`（导出 `To<Target>` / `To<Target>s`），不在 `app/app.go` 或 `app/*.go` 堆积映射 helper；`domain/service`、`domain/model`、`domain/repo` 不打日志；预期业务错误用 domain sentinel + `errcode.New/Wrap`，不返回裸 `fmt.Errorf` 丢失类别，也不向外泄漏 `gorm.ErrRecordNotFound`。

工作项遵循 `.fino/issues/README.md` 和 `ISSUE-*.md`；旧项目仍用 `.fino/bugs/` 时沿用原协议，不擅自迁移。复现、修复及验证证据写回原工作项；无法复现说明条件，必要验证未通过不标 `resolved`，延期使用 `backlog` 或项目约定状态。只启动必要服务，只清理本次启动且未被其他任务使用的资源；工作项本身不要求新增模型或 RPC。
