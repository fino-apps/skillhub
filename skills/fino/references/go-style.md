# Go 代码排版

本节适用于项目手写 Go 代码，包括可合并文件中的手写部分，以及重构时新建或移动的同包辅助函数。默认按职责分段，优先参考项目规范、用户样例和手工调整。对照样例时保留 API、业务语义和生成归属。

## 排版规则

- **Import**：标准库单独一组，其他依赖（含项目包）通常合为一组，组内按路径排序并保留别名。已有明确含义的分组和注释（例如 app 的服务 API 分组）可以保留；不为每个库或别名额外分组，也不添加无实际用途的说明。
- **声明与构造**：函数、方法和构造函数使用常规多行函数体，顶层声明之间留一个空行。结构体中的命名字段逐行声明，嵌入类型与自有依赖字段可以分段；空标记结构体保留 `struct{}`。接口方法按实体或用例成组，不逐方法插空行。
- **复合字面量**：多字段配置、输入、实体、View 和构造结果逐字段换行，嵌套配置按层级展开并保留尾逗号。短的单字段参数和空值可以紧凑书写；RPC 回包按[后端实现](implementation-patterns.md#rpc-格式与日志)区分组装响应和直接返回 View。
- **职责分段**：按校验、准备、执行或状态更新、返回分段，循环和回调内同样适用。不同约束的校验分别留空行，即使都是相邻的 `if ... return`。
- **块内紧凑**：同一约束的连续检查、相关赋值、调用与错误检查保持相邻；不按语句类型机械插空行。
- **短函数**：短且单一职责的函数保持紧凑，例如 Count 的查询、错误检查和结果返回；函数体内部不额外插空行，也不为最终 return 单独分段。是否分段看职责和可读性，不设固定行数阈值。
- **换行尺度**：长调用优先在参数、复合字面量或回调边界换行；长条件按可读的逻辑组合断行。易读的函数签名和短表达式保持自然长度，不强制每个运算符单独占行。不要为了排版新增变量、拆分函数、增加接口或改变响应构造方式。
- **事务与回调**：循环和回调内沿用同样的职责分段。局部闭包定义与后续调用之间留一个空行；多条语句逐行写，不用分号压缩。闭包、defer 和构造函数的单行函数体按常规块展开，短委托仍保持原有职责，不增加无用层次。
- **测试**：按准备、执行和场景切换分段，同一次调用及其断言保持相邻。清晰的表驱动用例可紧凑排列，不机械展开每行数据。
- **避免机械调整**：搜索或脚本仅用于定位候选，结合完整函数体判断空行和换行；同一错误的特殊分支与通用检查、分页判断与游标更新等相关操作通常相邻。长 SQL、日志键值对和命令参数可按有意义的边界换行；不因行长强拆正则或易读的签名。保留表达式求值顺序、字符串内容和参数顺序。

## 常见正反例

```go
// Bad：标准库与第三方混排，或按包强行拆成多组
import (
	"context"
	"myproj/internal/book/domain/model"

	"strings"

	"github.com/example/pkg/logs"
)

// Good：标准库一组，其他依赖（含项目包）合为一组，组内按路径排序
import (
	"context"
	"strings"

	"github.com/example/pkg/logs"
	"myproj/internal/book/domain/model"
)
```

```go
// Bad：多字段字面量挤在一行；不同校验粘连；调用与错误检查被空行拆开
func (s *bookService) Create(ctx context.Context, in CreateInput) (*model.Book, error) {
	if in.Title == "" {
		return nil, ErrTitleRequired
	}
	if in.AuthorID == "" {
		return nil, ErrAuthorRequired
	}
	book := &model.Book{Title: in.Title, AuthorID: in.AuthorID, Status: model.StatusDraft}
	saved, err := s.repo.Create(ctx, book)

	if err != nil {
		return nil, err
	}
	return saved, nil
}

// Good：不同约束的校验留空行；多字段字面量逐字段换行；调用与错误检查相邻；按职责分段
func (s *bookService) Create(ctx context.Context, in CreateInput) (*model.Book, error) {
	if in.Title == "" {
		return nil, ErrTitleRequired
	}

	if in.AuthorID == "" {
		return nil, ErrAuthorRequired
	}

	book := &model.Book{
		Title:    in.Title,
		AuthorID: in.AuthorID,
		Status:   model.StatusDraft,
	}

	saved, err := s.repo.Create(ctx, book)
	if err != nil {
		return nil, err
	}

	return saved, nil
}
```

```go
// Bad：短且单一职责的函数机械插空行
func (s *bookService) Count(ctx context.Context, filter model.BookFilter) (int64, error) {
	total, err := s.repo.Count(ctx, filter)
	if err != nil {
		return 0, err
	}

	return total, nil
}

// Good：短且单一职责的函数保持紧凑
func (s *bookService) Count(ctx context.Context, filter model.BookFilter) (int64, error) {
	total, err := s.repo.Count(ctx, filter)
	if err != nil {
		return 0, err
	}
	return total, nil
}
```

## 交付前排版复查

1. 实现完成后，查看工作区 diff 和 `git status --short`，列出本次触及的手写 `.go` 文件。纳入未跟踪的新文件、测试和移动的辅助函数。结合文件头与合并标记确认归属，混合文件只整理本次触及的手写部分，保留用户已有修改。
2. 重新打开这些文件，逐个检查改动的声明和完整函数体。按上面的规则调整 import 分组、职责间空行和多字段字面量的展开。调用与紧随其后的错误检查保持相邻，短函数保持紧凑。RPC 对照[后端实现](implementation-patterns.md#rpc-格式与日志)和项目骨架。只做等价排版，保留行为、签名、注释及 `fino:req-fields` 等标记。
3. 按文件归属选择格式化方式，项目有指定工具时遵循项目约定。
   - 整个文件都可格式化时，运行 `gofmt -w`，再用 `gofmt -l` 确认无输出；如需整理 import，可配合 `goimports` 后按“标准库 + 其他依赖”两组规则复核。
   - 混合文件或含用户已有修改的文件，用 `gofmt -d` 预览，只应用本次范围内的格式差异，再用 `gofmt -d` 确认范围内没有剩余差异。

最后重读 diff 和新增文件，确认职责分段清晰、改动未越界。`gofmt` 不判断职责分段，也不负责建立标准库 import 分组，这两项必须在第 2 步检查。

用户明确要求全项目排版或复查时，先列出项目维护的 Go 文件及测试，排除固定生成产物、生成目录和上传或运行数据；无生成标记不等于文件可编辑，归属不明按[文件归属](../SKILL.md#文件归属)规则核对。混合文件只整理允许维护的部分。逐文件检查声明与完整函数体，记录已检查范围和未确认归属的文件；只有范围内逐文件检查完成后才报告全面完成。`gofmt`、搜索和抽查不能代替完整复查。日常改动仍按本节复查本次触及范围。
