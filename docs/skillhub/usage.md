## `skillhub.SkillUsageSettings`

SkillUsageSettings 保存本地会话日志调用统计的采集开关与状态。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 固定设置标识 |
| `enabled` | `boolean` |  | 否 |  | 是否开启本地会话日志扫描 |
| `clientsJson` | `string` |  | 否 | '' | 启用的客户端平台列表 JSON |
| `lookbackDays` | `integer` | `Int32` | 否 | 30 | 扫描回溯天数 |
| `lastScannedAt` | `integer` | `Int64` | 否 |  | 最近一次扫描完成时间 Unix 秒 |
| `lastScanError` | `string` |  | 否 | '' | 最近一次扫描错误 |
| `exclusionsJson` | `string` |  | 否 | '' | 排除的工作区 JSON |


## `skillhub.SkillUsageCursor`

SkillUsageCursor 保存本地会话日志文件的增量读取游标。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 文件路径摘要主键 |
| `client` | `string` |  | 否 |  | 客户端平台标识 |
| `filePath` | `string` |  | 否 |  | 日志文件路径 |
| `fileMtime` | `integer` | `Int64` | 否 |  | 文件修改时间 Unix 纳秒 |
| `fileSize` | `integer` | `Int64` | 否 |  | 文件字节数 |
| `byteOffset` | `integer` | `Int64` | 否 |  | 已读取字节偏移 |
| `sessionId` | `string` |  | 否 | '' | 会话标识 |
| `activeProjectPath` | `string` |  | 否 | '' | 会话当前工作目录 |
| `activeModel` | `string` |  | 否 | '' | 会话当前模型 |
| `activeEffort` | `string` |  | 否 | '' | 会话当前推理强度 |
| `activeSource` | `string` |  | 否 | '' | 会话来源端 |


## `skillhub.SkillUsageEvent`

SkillUsageEvent 保存去重后的单次 Skill 调用事件。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 去重后的确定性事件主键 |
| `skillId` | `string` |  | 否 | '' | 关联 Skill ID，未入库为空 |
| `skillName` | `string` |  | 否 |  | Skill 名称 |
| `client` | `string` |  | 否 |  | 客户端平台标识（如 claude、codex、gemini、cursor 等） |
| `sessionId` | `string` |  | 否 |  | 会话标识 |
| `workspaceScope` | `string` |  | 否 | 'unknown' | project、user 或 unknown |
| `workspacePath` | `string` |  | 否 | '' | 归属的项目或用户工作区路径 |
| `workspaceLabel` | `string` |  | 否 | '' | 展示用的工作区名称 |
| `skillFilePath` | `string` |  | 否 | '' | 日志中读取到的原始文件路径 |
| `occurredAt` | `integer` | `Int64` | 否 |  | 调用发生时间 Unix 秒 |
| `projectPath` | `string` |  | 否 | '' | 调用发生的工作目录 |
| `dayKey` | `string` |  | 否 |  | 本地日期 YYYY-MM-DD |
| `model` | `string` |  | 否 | '' | 调用时的模型名称 |
| `effort` | `string` |  | 否 | '' | 推理强度 |
| `source` | `string` |  | 否 | '' | 调用来源端（如 Codex Desktop、vscode、cli） |
