Workspace 保存侧边栏工作区与项目目录配置。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 工作区标识（兼容 user-agents、auto-* 与 UUID） |
| `name` | `string` |  | 否 |  | 显示名称 |
| `scope` | `string` |  | 否 |  | user 或 project |
| `path` | `string` |  | 否 |  | 主技能目录 |
| `extraDirectoriesJson` | `string` |  | 否 | '[]' | 附加目录 JSON 字符串数组 |
| `projectRoot` | `string` |  | 否 | '' | 项目根目录（scope=project） |
| `icon` | `string` |  | 否 | '' | 图标标识 |
| `iconColor` | `string` |  | 否 | '' | 图标颜色 |
| `sortOrder` | `integer` | `Int32` | 否 |  | 侧边栏排序 |
| `createTime` | `string` | `Timestamp` | 否 |  | 创建时间 |
| `updateTime` | `string` | `Timestamp` | 否 |  | 更新时间 |
