# 项目协作指南

[README.md](README.md) 介绍如何运行项目、调用接口和重新生成。[Fino skill](skills/fino/SKILL.md) 记录生成目标、扩展点和验证约定。在这里维护本项目特有的协作要求。

## 文件归属

- API 和模型以 `proto/` 为准。包名、模块路径和显式依赖版本维护在 `package.yaml`，服务与基础设施选项维护在 `fino.yaml`。
- 修改生成结果时，先改对应的契约、配置或 Fino 模板，再重新生成。保留 `DO NOT EDIT` 文件和 `.fino/ir/` 的生成归属。
- 在项目扩展点实现业务规则。修改可合并的文件时保留生成标记，重建后确认手写代码仍在。新增自定义 RPC 后补齐业务实现。修改标准 CRUD 或自定义 RPC 时，核对请求字段在相关层的映射，并验证受影响的筛选、更新掩码等行为。
- `README.md`、`AGENTS.md` 和 `.fino/er.yaml` 由项目维护。契约或配置变化时同步检查 README、请求示例和其他受影响的项目文件。更新 README 截图与 GIF 时，遵循 [README 截图与 GIF 更新方案](skills/skillhub-frontend/references/readme-media.md)。

## 命名约定

- 项目名称统一使用全小写的 `skillhub`（包括代码标识、数据与日志路径、界面文案、提示词和文档），避免使用 `SkillHub`。
- `backend/internal/skillhub/app/mapper/` 存放 API↔领域纯转换：手写文件按领域命名为 `<domain>_mapper.go`（测试 `<domain>_mapper_test.go`），导出函数统一使用 `To<Target>` / `To<Target>s`。
- `backend/internal/skillhub/app/errors.go` 集中管理业务错误映射（测试 `errors_test.go`）。
- `backend/internal/skillhub/app/` 测试文件按职责命名：`<feature>_test.go`（同域小单测合并）、`<feature>_http_test.go`（HTTP 集成测试）、`test_helpers_test.go`（共享测试辅助）。
- `backend/internal/skillhub/infra/repo/` 遵循双轨约定：单表 CRUD 优先复用生成的 `*_repo_impl.go`；跨表事务与复杂 SQLite 查询收敛在 `library.go` 等 store 中，但须经 `infra/repo/mapper/` 转换（不直接强转结构体），且不泄漏 `gorm.ErrRecordNotFound` 或裸 `errors.New`。

## 生成与验证

- 根据改动选择已有且受影响的目标。在项目根目录运行 `fino build --output=. --targets=<targets>`，检查生成差异和项目扩展。修改环境或生成目标时，先用相同的 `--output`、`--targets` 运行 `fino doctor`。
- 按改动验证受影响行为。API 和后端分别在 `go/`、`backend/` 下运行 `go test ./...`。前端在 `frontend/` 下运行 `npm run build`，首次生成或干净检出时先执行 `npm ci`。启动装配或运行配置变化时，实际启动对应服务并验证受影响的调用。

## Go 代码排版与复查

凡新增、修改或移动手写 `.go` 文件（含混合文件的手写部分和测试），必须遵守以下基线规则，完整细则与正反例见 [Go 代码排版](skills/fino/references/go-style.md)：

- **Import 分组**：标准库单独一组，其他依赖（含项目包）合为一组，组内按路径排序；保留已有明确含义的分组注释，不为单个包或别名额外分组。
- **复合字面量**：多字段配置、输入、实体、View 和响应字面量逐字段换行并保留尾逗号；仅短单字段参数或空值可紧凑书写。
- **职责分段与紧凑**：按校验、准备、执行/状态更新、返回空行分段，不同约束的校验之间留空行；调用与紧随的 `if err != nil`、相关赋值保持相邻；短且单一职责的函数保持紧凑，不为最终 `return` 机械分段。
- **交付前强制复查**：实现完成后，先对触及的手写 Go 代码执行 `gofmt`（全手写文件用 `gofmt -w` 并以 `gofmt -l` 确认无输出；混合文件用 `gofmt -d` 仅应用本次改动范围），再重读 `git diff` 逐函数核对 import 分组、字面量换行和职责分段。验证后若再次修改 Go 代码，对变动部分重做复查，并在最终回复中明确说明已完成 Go 排版复查。
