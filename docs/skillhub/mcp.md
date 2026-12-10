## `skillhub.McpAccessSettings`

McpAccessSettings 保存本机 MCP 元数据写权限，默认关闭。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 固定设置标识 |
| `schemaVersion` | `integer` | `Int32` | 否 |  | 设置结构版本 |
| `metadataWriteEnabled` | `boolean` |  | 否 |  | 是否允许 MCP 修改技能元数据 |


## `skillhub.McpServer`

McpServer 保存用户管理的 MCP 服务定义。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 主键 |
| `name` | `string` |  | 否 |  | 服务名称 |
| `transport` | `string` |  | 否 |  | stdio 或 http |
| `command` | `string` |  | 否 |  | 本地启动命令 |
| `argsJson` | `string` |  | 否 |  | 启动参数的 JSON 字符串数组 |
| `url` | `string` |  | 否 |  | 远程服务 URL |
| `envJson` | `string` |  | 否 |  | 环境变量 JSON 对象，可能包含明文凭据 |
| `headersJson` | `string` |  | 否 |  | 请求头 JSON 对象，可能包含明文凭据 |
| `description` | `string` |  | 否 |  | 服务说明 |
| `createTime` | `string` | `Timestamp` | 否 |  | 创建时间 |
| `updateTime` | `string` | `Timestamp` | 否 |  | 更新时间 |


## `skillhub.McpSyncTarget`

McpSyncTarget 记录目标配置条目的归属与最后写入的摘要。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 主键 |
| `pathKey` | `string` |  | 否 |  | 规范化目标路径摘要 |
| `entryName` | `string` |  | 否 |  | 目标文件中的服务键 |
| `targetPath` | `string` |  | 否 |  | 规范化目标路径 |
| `serverId` | `string` |  | 否 |  | 管理该条目的服务 ID |
| `entryDigest` | `string` |  | 否 |  | 上次同步的条目摘要 |
| `createTime` | `string` | `Timestamp` | 否 |  | 创建时间 |
| `updateTime` | `string` | `Timestamp` | 否 |  | 更新时间 |


## `skillhub.McpSyncOperation`

McpSyncOperation 保存单文件同步的崩溃恢复信息，不包含配置明文。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 主键 |
| `pathKey` | `string` |  | 否 |  | 规范化目标路径摘要 |
| `targetPath` | `string` |  | 否 |  | 规范化目标路径 |
| `entryName` | `string` |  | 否 |  | 目标服务键 |
| `serverId` | `string` |  | 否 |  | 服务 ID |
| `entryDigest` | `string` |  | 否 |  | 待提交的服务条目摘要 |
| `beforeDigest` | `string` |  | 否 |  | 原文件摘要 |
| `afterDigest` | `string` |  | 否 |  | 预期文件摘要 |
| `backupPath` | `string` |  | 否 |  | 原文件备份路径 |
| `beforeExists` | `boolean` |  | 否 |  | 写入前文件是否存在 |
| `status` | `string` |  | 否 |  | prepared、complete、aborted 或 conflict |
| `previousEntryDigest` | `string` |  | 否 |  | 写入前已管理条目的摘要，空表示未管理 |
| `afterMissing` | `boolean` |  | 否 |  | 操作完成后目标文件不存在 |
| `baselineRecorded` | `boolean` |  | 否 |  | 已记录写入前归属状态，旧记录不可自动恢复 |
| `createTime` | `string` | `Timestamp` | 否 |  | 创建时间 |
| `updateTime` | `string` | `Timestamp` | 否 |  | 更新时间 |


## `skillhub.ProjectRecommendation`

ProjectRecommendation 保存外部 MCP 客户端提交的项目技能推荐草稿。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 主键 |
| `projectPath` | `string` |  | 否 |  | 规范化后的项目绝对路径 |
| `projectName` | `string` |  | 否 |  | 项目展示名 |
| `sourceClient` | `string` |  | 否 |  | 来源客户端 |
| `projectTagsJson` | `string` |  | 否 |  | 项目特征标签 JSON 数组 |
| `summary` | `string` |  | 否 |  | 项目推荐总结 |
| `localItemsJson` | `string` |  | 否 |  | 本地技能推荐项 JSON 数组 |
| `discoveryItemsJson` | `string` |  | 否 |  | 外部发现推荐项 JSON 数组 |
| `customProposalsJson` | `string` |  | 否 |  | 定制技能建议 JSON 数组 |
| `existingSkillsJson` | `string` |  | 否 | '' | 项目现有技能评估 JSON 数组 |
| `createTime` | `string` | `Timestamp` | 否 |  | 创建时间 |
| `updateTime` | `string` | `Timestamp` | 否 |  | 更新时间 |
