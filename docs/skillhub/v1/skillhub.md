# Skillhub Service

服务：`skillhub.v1.SkillhubService`

## HTTP 约定

- 请求 Body、Query 参数和响应数据使用 JSON。
- 响应 `Content-Type` 为 `application/json; charset=utf-8`。
- Body、Query 参数和响应字段名使用 `lowerCamelCase`；Path 参数以 URI 模板中的名称为准。
- `FieldMask` 使用逗号分隔的 `lowerCamelCase` 字段路径，例如 `displayName,description`。
- `Timestamp` 字段使用带时区的 RFC3339 字符串，例如 `2026-08-12T10:30:00.000+08:00`。

## 错误响应

默认 HTTP 模式下，错误响应格式为：

```json
{
  "code": "100060400",
  "message": "bad request"
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `code` | string | fino 业务错误码 |
| `message` | string | 错误说明 |
| `details` | array | 可选的错误详情 |

HTTP 状态码与业务错误码分别表达传输状态和业务错误。

## List Project Recommendations

### 请求路径

```http
GET /skillhub/v1/project-recommendations
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `recommendations` | `Array<skillhub.v1.ProjectRecommendationSummaryView>` |  | 否 |  |  |


## Get Project Recommendation

### 请求路径

```http
GET /skillhub/v1/project-recommendations:detail
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `recommendationId` | `string` |  | 否 |  |  |
| `projectPath` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `recommendation` | `skillhub.v1.ProjectRecommendationView` |  | 否 |  |  |


## Dismiss Project Recommendation Item

### 请求路径

```http
POST /skillhub/v1/project-recommendations/{recommendation_id}:dismiss-item
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `recommendation_id` | `string` |  |  |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `kind` | `string` |  | 否 |  |  |
| `itemKey` | `string` |  | 否 |  |  |
| `dismissed` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

对象为空


## Delete Project Recommendation

### 请求路径

```http
DELETE /skillhub/v1/project-recommendations/{recommendation_id}
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `recommendation_id` | `string` |  |  |

### 返回值

#### 返回对象

对象为空


## Get Recommendation Runner Status

### 请求路径

```http
GET /skillhub/v1/project-recommendations:runner-status
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `availableAgents` | `Array<skillhub.v1.RecommendationAgentView>` |  | 否 |  |  |
| `mcpRunning` | `boolean` |  | 否 |  |  |
| `tasks` | `Array<skillhub.v1.RecommendationTaskView>` |  | 否 |  |  |
| `promptTemplate` | `string` |  | 否 |  |  |


## Start Project Recommendation

### 请求路径

```http
POST /skillhub/v1/project-recommendations:run
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `projectPath` | `string` |  | 是 |  | 最大长度为 1024 |
| `agent` | `string` |  | 否 |  | 最大长度为 32 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `projectPath` | `string` |  | 否 |  |  |
| `agent` | `string` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `recommendationId` | `string` |  | 否 |  |  |
| `error` | `string` |  | 否 |  |  |
| `startedAt` | `string` |  | 否 |  |  |
| `finishedAt` | `string` |  | 否 |  |  |


## Cancel Project Recommendation

### 请求路径

```http
POST /skillhub/v1/project-recommendations:cancel
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `projectPath` | `string` |  | 是 |  | 最大长度为 1024 |

### 返回值

#### 返回对象

对象为空


## Get Mcp Access

### 请求路径

```http
GET /skillhub/v1/mcp-access
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `metadataWriteEnabled` | `boolean` |  | 否 |  |  |


## Set Mcp Access

### 请求路径

```http
PUT /skillhub/v1/mcp-access
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `metadataWriteEnabled` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `metadataWriteEnabled` | `boolean` |  | 否 |  |  |


## Delete Mcp Sync Backup

### 请求路径

```http
POST /skillhub/v1/mcp-servers/{server_id}:delete-sync-backup
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `server_id` | `string` |  |  |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `operationId` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

对象为空


## Keep Mcp Sync Conflict

### 请求路径

```http
POST /skillhub/v1/mcp-servers/{server_id}:keep-sync-conflict
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `server_id` | `string` |  |  |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `operationId` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

对象为空


## List Mcp Sync History

### 请求路径

```http
GET /skillhub/v1/mcp-servers/{server_id}/sync-history
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `server_id` | `string` |  |  |

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `beforeOperationId` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `operations` | `Array<skillhub.v1.McpSyncHistoryView>` |  | 否 |  |  |
| `nextBeforeOperationId` | `string` |  | 否 |  |  |


## Restore Mcp Sync

### 请求路径

```http
POST /skillhub/v1/mcp-servers/{server_id}:restore-sync
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `server_id` | `string` |  |  |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `operationId` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `operationId` | `string` |  | 否 |  |  |


## Preview Mcp Sync

### 请求路径

```http
POST /skillhub/v1/mcp-servers/{server_id}:preview-sync
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `server_id` | `string` |  |  |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `clients` | `Array<string>` |  | 否 |  |  |
| `takeoverClients` | `Array<string>` |  | 否 |  |  |
| `remove` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `token` | `string` |  | 否 |  |  |
| `targets` | `Array<skillhub.v1.McpSyncPreviewView>` |  | 否 |  |  |


## Apply Mcp Sync

### 请求路径

```http
POST /skillhub/v1/mcp-servers/{server_id}:apply-sync
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `server_id` | `string` |  |  |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `token` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `results` | `Array<skillhub.v1.McpSyncResultView>` |  | 否 |  |  |


## Get Skillhub Mcp

### 请求路径

```http
GET /skillhub/v1/mcp-connection
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `configDirectory` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `port` | `integer` | `Int32` | 否 |  |  |
| `syncAvailable` | `boolean` |  | 否 |  |  |
| `running` | `boolean` |  | 否 |  |  |
| `token` | `string` |  | 否 |  |  |
| `error` | `string` |  | 否 |  |  |
| `supported` | `boolean` |  | 否 |  |  |
| `configStatus` | `string` |  | 否 |  |  |
| `connectedClients` | `Array<skillhub.v1.McpConnectedClientView>` |  | 否 |  |  |


## Set Skillhub Mcp

### 请求路径

```http
PUT /skillhub/v1/mcp-connection
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `port` | `integer` | `Int32` | 否 |  |  |
| `rotateToken` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `port` | `integer` | `Int32` | 否 |  |  |
| `syncAvailable` | `boolean` |  | 否 |  |  |
| `running` | `boolean` |  | 否 |  |  |
| `token` | `string` |  | 否 |  |  |
| `error` | `string` |  | 否 |  |  |
| `supported` | `boolean` |  | 否 |  |  |
| `configStatus` | `string` |  | 否 |  |  |
| `connectedClients` | `Array<skillhub.v1.McpConnectedClientView>` |  | 否 |  |  |


## Test Skillhub Mcp

### 请求路径

```http
POST /skillhub/v1/mcp-connection:test
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `tools` | `Array<skillhub.v1.McpToolView>` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |


## Preview Skillhub Mcp Config

### 请求路径

```http
POST /skillhub/v1/mcp-connection:preview-config
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `configDirectory` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `currentContent` | `string` |  | 否 |  |  |
| `nextContent` | `string` |  | 否 |  |  |
| `backupPath` | `string` |  | 否 |  |  |


## Apply Skillhub Mcp Config

### 请求路径

```http
POST /skillhub/v1/mcp-connection:apply-config
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `configDirectory` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `configStatus` | `string` |  | 否 |  |  |
| `backupPath` | `string` |  | 否 |  |  |


## Scan Mcp Clients

### 请求路径

```http
POST /skillhub/v1/mcp-clients:scan
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `sources` | `Array<skillhub.v1.McpScanSourceView>` |  | 否 |  |  |


## Import Mcp Candidate

### 请求路径

```http
POST /skillhub/v1/mcp-servers:import
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `token` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `server` | `skillhub.v1.McpServerView` |  | 否 |  |  |


## Test Mcp Server

### 请求路径

```http
POST /skillhub/v1/mcp-servers/{server_id}:test
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `server_id` | `string` |  |  |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `tools` | `Array<skillhub.v1.McpToolView>` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |


## List Mcp Servers

### 请求路径

```http
GET /skillhub/v1/mcp-servers
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `servers` | `Array<skillhub.v1.McpServerView>` |  | 否 |  |  |


## Save Mcp Server

### 请求路径

```http
POST /skillhub/v1/mcp-servers:save
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `serverId` | `string` |  | 否 |  |  |
| `server` | `skillhub.v1.McpServerInput` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `server` | `skillhub.v1.McpServerView` |  | 否 |  |  |


## Delete Mcp Server

### 请求路径

```http
DELETE /skillhub/v1/mcp-servers/{server_id}
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `server_id` | `string` |  |  |

### 返回值

#### 返回对象

对象为空


## Get App Info

### 请求路径

```http
GET /skillhub/v1/app/info
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `version` | `string` |  | 否 |  |  |
| `gitHash` | `string` |  | 否 |  |  |
| `buildTime` | `string` |  | 否 |  |  |
| `platform` | `string` |  | 否 |  |  |
| `arch` | `string` |  | 否 |  |  |
| `isDesktop` | `boolean` |  | 否 |  |  |
| `updateSupported` | `boolean` |  | 否 |  |  |
| `releasesUrl` | `string` |  | 否 |  |  |


## Check App Update

### 请求路径

```http
POST /skillhub/v1/app/check-update
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `currentVersion` | `string` |  | 否 |  |  |
| `latestVersion` | `string` |  | 否 |  |  |
| `hasUpdate` | `boolean` |  | 否 |  |  |
| `releaseUrl` | `string` |  | 否 |  |  |
| `downloadUrl` | `string` |  | 否 |  |  |
| `releaseNotes` | `string` |  | 否 |  |  |
| `publishedAt` | `string` |  | 否 |  |  |
| `checkedAt` | `string` |  | 否 |  |  |
| `mode` | `string` |  | 否 |  |  |


## Install App Update

### 请求路径

```http
POST /skillhub/v1/app/install-update
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `state` | `string` |  | 否 |  |  |
| `version` | `string` |  | 否 |  |  |
| `downloadedBytes` | `integer` | `Int64` | 否 |  |  |
| `totalBytes` | `integer` | `Int64` | 否 |  |  |
| `error` | `string` |  | 否 |  |  |
| `canRelaunch` | `boolean` |  | 否 |  |  |


## Get App Update Status

### 请求路径

```http
GET /skillhub/v1/app/update-status
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `state` | `string` |  | 否 |  |  |
| `version` | `string` |  | 否 |  |  |
| `downloadedBytes` | `integer` | `Int64` | 否 |  |  |
| `totalBytes` | `integer` | `Int64` | 否 |  |  |
| `error` | `string` |  | 否 |  |  |
| `canRelaunch` | `boolean` |  | 否 |  |  |


## Relaunch App

### 请求路径

```http
POST /skillhub/v1/app/relaunch
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

对象为空


## Get Git Hub Update Settings

### 请求路径

```http
GET /skillhub/v1/github-updates/settings
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `intervalHours` | `integer` | `Int32` | 否 |  |  |
| `autoSave` | `boolean` |  | 否 |  |  |
| `manualCheckState` | `string` |  | 否 |  | 全库手动检查状态：空值、queued、running、completed 或 failed。 |
| `manualCheckProgress` | `skillhub.v1.GitHubManualCheckProgress` |  | 否 |  | 扫描出本次检查范围后返回进度，计数以 Skill 为单位。 |
| `autoCheckProgress` | `skillhub.v1.GitHubAutoCheckProgress` |  | 否 |  |  |


## Set Git Hub Update Settings

### 请求路径

```http
PUT /skillhub/v1/github-updates/settings
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `intervalHours` | `integer` | `Int32` | 否 |  |  |
| `autoSave` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `intervalHours` | `integer` | `Int32` | 否 |  |  |
| `autoSave` | `boolean` |  | 否 |  |  |
| `manualCheckState` | `string` |  | 否 |  | 全库手动检查状态：空值、queued、running、completed 或 failed。 |
| `manualCheckProgress` | `skillhub.v1.GitHubManualCheckProgress` |  | 否 |  | 扫描出本次检查范围后返回进度，计数以 Skill 为单位。 |
| `autoCheckProgress` | `skillhub.v1.GitHubAutoCheckProgress` |  | 否 |  |  |


## Get Proxy Settings

### 请求路径

```http
GET /skillhub/v1/proxy/settings
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `mode` | `string` |  | 否 |  |  |
| `proxyUrl` | `string` |  | 否 |  |  |
| `noProxy` | `string` |  | 否 |  |  |
| `applyToSubprocesses` | `boolean` |  | 否 |  |  |
| `githubMirrorUrl` | `string` |  | 否 |  |  |


## Set Proxy Settings

### 请求路径

```http
PUT /skillhub/v1/proxy/settings
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `mode` | `string` |  | 是 |  | 最大长度为 16 |
| `proxyUrl` | `string` |  | 否 |  | 最大长度为 512 |
| `noProxy` | `string` |  | 否 |  | 最大长度为 1024 |
| `applyToSubprocesses` | `boolean` |  | 否 |  |  |
| `githubMirrorUrl` | `string` |  | 否 |  | 最大长度为 512 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `mode` | `string` |  | 否 |  |  |
| `proxyUrl` | `string` |  | 否 |  |  |
| `noProxy` | `string` |  | 否 |  |  |
| `applyToSubprocesses` | `boolean` |  | 否 |  |  |
| `githubMirrorUrl` | `string` |  | 否 |  |  |


## Test Proxy Connection

### 请求路径

```http
POST /skillhub/v1/proxy/test
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `mode` | `string` |  | 是 |  | 最大长度为 16 |
| `proxyUrl` | `string` |  | 否 |  | 最大长度为 512 |
| `noProxy` | `string` |  | 否 |  | 最大长度为 1024 |
| `target` | `string` |  | 否 |  | 最大长度为 32 |
| `githubMirrorUrl` | `string` |  | 否 |  | 最大长度为 512 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `ok` | `boolean` |  | 否 |  |  |
| `latencyMs` | `integer` | `Int64` | 否 |  |  |
| `target` | `string` |  | 否 |  |  |
| `error` | `string` |  | 否 |  |  |


## Get Skill Usage Settings

### 请求路径

```http
GET /skillhub/v1/usage/settings
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `clients` | `Array<string>` |  | 否 |  |  |
| `lookbackDays` | `integer` | `Int32` | 否 |  |  |
| `lastScannedAt` | `integer` | `Int64` | 否 |  |  |
| `lastScanError` | `string` |  | 否 |  |  |
| `totalEvents` | `integer` | `Int64` | 否 |  |  |
| `trackedFiles` | `integer` | `Int64` | 否 |  |  |
| `availableClients` | `Array<skillhub.v1.UsageClientOption>` |  | 否 |  |  |
| `exclusions` | `Array<skillhub.v1.UsageExclusion>` |  | 否 |  |  |


## Set Skill Usage Settings

### 请求路径

```http
PUT /skillhub/v1/usage/settings
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `clients` | `Array<string>` |  | 否 |  | 最大长度为 50 |
| `lookbackDays` | `integer` | `Int32` | 否 |  | 最小值为 1；最大值为 365 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `clients` | `Array<string>` |  | 否 |  |  |
| `lookbackDays` | `integer` | `Int32` | 否 |  |  |
| `lastScannedAt` | `integer` | `Int64` | 否 |  |  |
| `lastScanError` | `string` |  | 否 |  |  |
| `totalEvents` | `integer` | `Int64` | 否 |  |  |
| `trackedFiles` | `integer` | `Int64` | 否 |  |  |
| `availableClients` | `Array<skillhub.v1.UsageClientOption>` |  | 否 |  |  |
| `exclusions` | `Array<skillhub.v1.UsageExclusion>` |  | 否 |  |  |


## Scan Skill Usage

### 请求路径

```http
POST /skillhub/v1/usage/scan
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `force` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `settings` | `skillhub.v1.GetSkillUsageSettingsResponse` |  | 否 |  |  |
| `newEvents` | `integer` | `Int32` | 否 |  |  |
| `scannedFiles` | `integer` | `Int32` | 否 |  |  |


## Clear Skill Usage

### 请求路径

```http
POST /skillhub/v1/usage/clear
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `clients` | `Array<string>` |  | 否 |  |  |
| `lookbackDays` | `integer` | `Int32` | 否 |  |  |
| `lastScannedAt` | `integer` | `Int64` | 否 |  |  |
| `lastScanError` | `string` |  | 否 |  |  |
| `totalEvents` | `integer` | `Int64` | 否 |  |  |
| `trackedFiles` | `integer` | `Int64` | 否 |  |  |
| `availableClients` | `Array<skillhub.v1.UsageClientOption>` |  | 否 |  |  |
| `exclusions` | `Array<skillhub.v1.UsageExclusion>` |  | 否 |  |  |


## Delete Skill Usage Workspace

### 请求路径

```http
POST /skillhub/v1/usage/workspace:delete
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `workspacePath` | `string` |  | 否 |  | 最大长度为 2048 |
| `workspaceScope` | `string` |  | 否 |  | 最大长度为 16 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `deletedCount` | `integer` | `Int64` | 否 |  |  |


## Set Skill Usage Exclusion

### 请求路径

```http
POST /skillhub/v1/usage/exclusion
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `workspacePath` | `string` |  | 否 |  | 最大长度为 2048 |
| `workspaceScope` | `string` |  | 否 |  | 最大长度为 16 |
| `excluded` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `clients` | `Array<string>` |  | 否 |  |  |
| `lookbackDays` | `integer` | `Int32` | 否 |  |  |
| `lastScannedAt` | `integer` | `Int64` | 否 |  |  |
| `lastScanError` | `string` |  | 否 |  |  |
| `totalEvents` | `integer` | `Int64` | 否 |  |  |
| `trackedFiles` | `integer` | `Int64` | 否 |  |  |
| `availableClients` | `Array<skillhub.v1.UsageClientOption>` |  | 否 |  |  |
| `exclusions` | `Array<skillhub.v1.UsageExclusion>` |  | 否 |  |  |


## Get Skill Usage Stats

### 请求路径

```http
GET /skillhub/v1/usage/stats
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `days` | `integer` | `Int32` | 否 |  | 最小值为 1；最大值为 90 |
| `offset` | `integer` | `Int32` | 否 |  | 最小值为 0；最大值为 100 |
| `groupBy` | `string` |  | 否 |  | 最大长度为 16 |
| `workspacePath` | `string` |  | 否 |  | 最大长度为 2048 |
| `workspaceScope` | `string` |  | 否 |  | 最大长度为 16 |
| `dayKey` | `string` |  | 否 |  | 最大长度为 10 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `lastScannedAt` | `integer` | `Int64` | 否 |  |  |
| `lastScanError` | `string` |  | 否 |  |  |
| `rangeStart` | `string` |  | 否 |  |  |
| `rangeEnd` | `string` |  | 否 |  |  |
| `totalCalls` | `integer` | `Int64` | 否 |  |  |
| `groupBy` | `string` |  | 否 |  |  |
| `seriesLegend` | `Array<skillhub.v1.UsageBreakdownItem>` |  | 否 |  |  |
| `daily` | `Array<skillhub.v1.UsageDailyBucket>` |  | 否 |  |  |
| `ranking` | `Array<skillhub.v1.UsageSkillRankItem>` |  | 否 |  |  |
| `workspaces` | `Array<skillhub.v1.UsageWorkspaceOption>` |  | 否 |  |  |
| `hourly` | `Array<skillhub.v1.UsageDailyBucket>` |  | 否 |  |  |


## Get Git Hub Update

### 请求路径

```http
GET /skillhub/v1/skills/{skill_id}/github-update
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `update` | `skillhub.v1.GitHubUpdateView` |  | 否 |  |  |


## Set Git Hub Update

### 请求路径

```http
PUT /skillhub/v1/skills/{skill_id}/github-update
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `policy` | `string` |  | 否 |  | 最大长度为 16 |
| `sourceRef` | `string` |  | 否 |  | 最大长度为 200 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `update` | `skillhub.v1.GitHubUpdateView` |  | 否 |  |  |


## List Git Hub Updates

### 请求路径

```http
POST /skillhub/v1/github-updates:statuses
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillIds` | `Array<string>` |  | 否 |  | 最大长度为 100 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `updates` | `Array<skillhub.v1.GitHubUpdateView>` |  | 否 |  |  |


## Check Git Hub Updates

### 请求路径

```http
POST /skillhub/v1/github-updates:check
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  | 空表示全部 GitHub 来源；非空只检查指定 Skill。；最大长度为 36；UUID |
| `progressFilter` | `skillhub.v1.ListSkillsRequest` |  | 否 |  | 仅用于全库检查时统计待更新项的进度，忽略分页。 |

### 返回值

#### 返回对象

对象为空


## List Skills

### 请求路径

```http
GET /skillhub/v1/skills
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `keyword` | `string` |  | 否 |  | 最大长度为 240 |
| `sourceKeys` | `Array<string>` |  | 否 |  | 同一筛选项内匹配任一值；categories 和 tags 中的空字符串分别表示未分类和无标签。 |
| `categories` | `Array<string>` |  | 否 |  |  |
| `tags` | `Array<string>` |  | 否 |  |  |
| `hasUpdate` | `boolean` |  | 否 |  |  |
| `pageSize` | `integer` | `Int32` | 否 |  | 最小值为 1；最大值为 100 |
| `pageToken` | `string` |  | 否 |  | 最大长度为 512 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skills` | `Array<skillhub.v1.SkillView>` |  | 否 |  |  |
| `totalCount` | `integer` | `Int32` | 否 |  |  |
| `nextPageToken` | `string` |  | 否 |  |  |


## Get Skill

### 请求路径

```http
GET /skillhub/v1/skills/{skill_id}
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skill` | `skillhub.v1.SkillView` |  | 否 |  |  |


## Update Skill

### 请求路径

```http
PUT /skillhub/v1/skills/{skill_id}/metadata
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `category` | `string` |  | 否 |  | 最大长度为 128 |
| `tags` | `Array<string>` |  | 否 |  | 最大长度为 100 |
| `notes` | `string` |  | 否 |  | 最大长度为 4096 |
| `purpose` | `string` |  | 否 |  | 最大长度为 240 |
| `upstreamName` | `string` |  | 否 |  | 最大长度为 120 |
| `upstreamUrl` | `string` |  | 否 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skill` | `skillhub.v1.SkillView` |  | 否 |  |  |


## Sync Skill Name

### 请求路径

```http
POST /skillhub/v1/skills/{skill_id}:sync-name
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 是 |  | 最大长度为 128 |
| `renameWorkspaces` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skill` | `skillhub.v1.SkillView` |  | 否 |  |  |
| `linkedDirectories` | `Array<string>` |  | 否 |  |  |
| `renamedDirectories` | `Array<string>` |  | 否 |  |  |
| `skippedDirectories` | `Array<string>` |  | 否 |  |  |


## Bind Git Hub Source

### 请求路径

```http
PUT /skillhub/v1/skills/{skill_id}/github-source
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `repositoryUrl` | `string` |  | 否 |  | 必须是 GitHub HTTPS 仓库地址。 |
| `skillPath` | `string` |  | 否 |  | 空路径表示 Skill 位于仓库根目录。 |
| `ref` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skill` | `skillhub.v1.SkillView` |  | 否 |  |  |


## Delete Skill

### 请求路径

```http
DELETE /skillhub/v1/skills/{skill_id}
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

### 返回值

#### 返回对象

对象为空


## Batch Delete Skills

### 请求路径

```http
POST /skillhub/v1/skills:batchDelete
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillIds` | `Array<string>` |  | 是 |  | 最小长度为 1；最大长度为 100 |

### 返回值

#### 返回对象

对象为空


## List Versions

### 请求路径

```http
GET /skillhub/v1/skills/{skill_id}/versions
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `pageSize` | `integer` | `Int32` | 否 |  | 最小值为 1；最大值为 100 |
| `pageToken` | `string` |  | 否 |  | 最大长度为 512 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `versions` | `Array<skillhub.v1.VersionView>` |  | 否 |  |  |
| `nextPageToken` | `string` |  | 否 |  |  |


## Create Version

### 请求路径

```http
POST /skillhub/v1/skills/{skill_id}/versions
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `sourceRef` | `string` |  | 否 |  | 最大长度为 200 |
| `commitSha` | `string` |  | 否 |  | 最小长度为 40；最大长度为 40 |
| `notes` | `string` |  | 否 |  | 最大长度为 4096 |
| `expectedDigest` | `string` |  | 否 |  | 本地版本要匹配比对时的原目录摘要。；最小长度为 64；最大长度为 64 |
| `localPath` | `string` |  | 否 |  | 最大长度为 2048 |
| `makeDefault` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `version` | `skillhub.v1.VersionView` |  | 否 |  |  |


## Scan Project

### 请求路径

```http
POST /skillhub/v1/projects:scan
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `projectPath` | `string` |  | 是 |  | 最大长度为 2048 |
| `detectSkillDirectory` | `boolean` |  | 否 |  |  |
| `resolveDirectories` | `Array<string>` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skills` | `Array<skillhub.v1.SkillCandidate>` |  | 否 |  |  |
| `detectedDirectory` | `string` |  | 否 |  |  |
| `resolvedDirectories` | `Array<string>` |  | 否 |  |  |


## Manage Workspace Skill

### 请求路径

```http
POST /skillhub/v1/workspaces/skill:manage
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `action` | `string` |  | 是 |  | 最大长度为 16 |
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |
| `name` | `string` |  | 否 |  | 最大长度为 128 |
| `description` | `string` |  | 否 |  | 最大长度为 1024 |
| `skillId` | `string` |  | 否 |  | UUID |
| `versionId` | `string` |  | 否 |  | UUID |
| `path` | `string` |  | 否 |  | 最大长度为 2048 |
| `expectedDigest` | `string` |  | 否 |  | 最大长度为 64 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 否 |  |  |
| `warning` | `string` |  | 否 |  |  |


## List Workspace Trash

### 请求路径

```http
GET /skillhub/v1/workspaces/trash
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `items` | `Array<skillhub.v1.WorkspaceTrashItem>` |  | 否 |  |  |


## Get Workspace Skill

### 请求路径

```http
GET /skillhub/v1/workspaces/skill
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |
| `filePath` | `string` |  | 否 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  |  |
| `description` | `string` |  | 否 |  |  |
| `files` | `Array<string>` |  | 否 |  |  |
| `text` | `string` |  | 否 |  |  |
| `size` | `integer` | `Int32` | 否 |  |  |
| `binary` | `boolean` |  | 否 |  |  |
| `tooLarge` | `boolean` |  | 否 |  |  |
| `imageData` | `string` | `Bytes` | 否 |  |  |
| `imageType` | `string` |  | 否 |  |  |


## Preview Workspace Import

### 请求路径

```http
POST /skillhub/v1/workspaces/import:preview
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  |  |
| `digest` | `string` |  | 否 |  |  |
| `revision` | `string` |  | 否 |  |  |
| `candidates` | `Array<skillhub.v1.WorkspaceImportCandidate>` |  | 否 |  |  |


## Commit Workspace Import

### 请求路径

```http
POST /skillhub/v1/workspaces/import:commit
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |
| `digest` | `string` |  | 是 |  | 最小长度为 64；最大长度为 64 |
| `revision` | `string` |  | 是 |  | 最小长度为 64；最大长度为 64 |
| `action` | `string` |  | 是 |  | new、version 或 skip。；最大长度为 16 |
| `targetSkillId` | `string` |  | 否 |  | UUID |
| `project` | `skillhub.v1.ContributionProject` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  |  |
| `versionId` | `string` |  | 否 |  |  |
| `created` | `boolean` |  | 否 |  |  |


## Get Workspace Link

### 请求路径

```http
GET /skillhub/v1/workspaces/link
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `linked` | `boolean` |  | 否 |  |  |
| `skillId` | `string` |  | 否 |  |  |
| `skillName` | `string` |  | 否 |  |  |
| `baseDigest` | `string` |  | 否 |  |  |
| `workspaceDigest` | `string` |  | 否 |  |  |
| `targetVersionId` | `string` |  | 否 |  |  |
| `targetDigest` | `string` |  | 否 |  |  |
| `state` | `string` |  | 否 |  |  |
| `problem` | `string` |  | 否 |  |  |


## List Workspace Statuses

### 请求路径

```http
POST /skillhub/v1/workspaces/statuses
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directories` | `Array<string>` |  | 是 |  | 最小长度为 1；最大长度为 200 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `statuses` | `Array<skillhub.v1.WorkspaceSkillStatus>` |  | 否 |  |  |


## Set Workspace Link

### 请求路径

```http
PUT /skillhub/v1/workspaces/link
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |
| `skillId` | `string` |  | 是 |  | UUID |
| `expectedDigest` | `string` |  | 是 |  | 最小长度为 64；最大长度为 64 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `linked` | `boolean` |  | 否 |  |  |
| `skillId` | `string` |  | 否 |  |  |
| `skillName` | `string` |  | 否 |  |  |
| `baseDigest` | `string` |  | 否 |  |  |
| `workspaceDigest` | `string` |  | 否 |  |  |
| `targetVersionId` | `string` |  | 否 |  |  |
| `targetDigest` | `string` |  | 否 |  |  |
| `state` | `string` |  | 否 |  |  |
| `problem` | `string` |  | 否 |  |  |


## Delete Workspace Link

### 请求路径

```http
POST /skillhub/v1/workspaces/link:delete
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

对象为空


## Save Workspace Version

### 请求路径

```http
POST /skillhub/v1/workspaces/link:save
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |
| `expectedDigest` | `string` |  | 是 |  | 最小长度为 64；最大长度为 64 |
| `skillId` | `string` |  | 是 |  | UUID |
| `makeDefault` | `boolean` |  | 否 |  |  |
| `project` | `skillhub.v1.ContributionProject` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `linked` | `boolean` |  | 否 |  |  |
| `skillId` | `string` |  | 否 |  |  |
| `skillName` | `string` |  | 否 |  |  |
| `baseDigest` | `string` |  | 否 |  |  |
| `workspaceDigest` | `string` |  | 否 |  |  |
| `targetVersionId` | `string` |  | 否 |  |  |
| `targetDigest` | `string` |  | 否 |  |  |
| `state` | `string` |  | 否 |  |  |
| `problem` | `string` |  | 否 |  |  |


## Apply Workspace Version

### 请求路径

```http
POST /skillhub/v1/workspaces/link:apply
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |
| `expectedDigest` | `string` |  | 是 |  | 最小长度为 64；最大长度为 64 |
| `skillId` | `string` |  | 是 |  | UUID |
| `versionId` | `string` |  | 是 |  | UUID |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `linked` | `boolean` |  | 否 |  |  |
| `skillId` | `string` |  | 否 |  |  |
| `skillName` | `string` |  | 否 |  |  |
| `baseDigest` | `string` |  | 否 |  |  |
| `workspaceDigest` | `string` |  | 否 |  |  |
| `targetVersionId` | `string` |  | 否 |  |  |
| `targetDigest` | `string` |  | 否 |  |  |
| `state` | `string` |  | 否 |  |  |
| `problem` | `string` |  | 否 |  |  |


## List Workspace Updates

### 请求路径

```http
GET /skillhub/v1/workspaces/updates
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `items` | `Array<skillhub.v1.WorkspaceUpdateItem>` |  | 否 |  |  |


## Restore Workspace Update

### 请求路径

```http
POST /skillhub/v1/workspaces/updates:restore
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 是 |  | 最大长度为 2048 |
| `id` | `string` |  | 是 |  | UUID |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `linked` | `boolean` |  | 否 |  |  |
| `skillId` | `string` |  | 否 |  |  |
| `skillName` | `string` |  | 否 |  |  |
| `baseDigest` | `string` |  | 否 |  |  |
| `workspaceDigest` | `string` |  | 否 |  |  |
| `targetVersionId` | `string` |  | 否 |  |  |
| `targetDigest` | `string` |  | 否 |  |  |
| `state` | `string` |  | 否 |  |  |
| `problem` | `string` |  | 否 |  |  |


## List User Workspaces

### 请求路径

```http
GET /skillhub/v1/workspaces/user
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `sharedOnly` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `workspaces` | `Array<skillhub.v1.UserWorkspace>` |  | 否 |  |  |


## List Workspaces

### 请求路径

```http
GET /skillhub/v1/workspaces
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `items` | `Array<skillhub.v1.WorkspaceView>` |  | 否 |  |  |


## Create Workspace

### 请求路径

```http
POST /skillhub/v1/workspaces
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `scope` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `extraDirectories` | `Array<string>` |  | 否 |  |  |
| `projectRoot` | `string` |  | 否 |  |  |
| `icon` | `string` |  | 否 |  |  |
| `iconColor` | `string` |  | 否 |  |  |
| `sortOrder` | `integer` | `Int32` | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `scope` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `extraDirectories` | `Array<string>` |  | 否 |  |  |
| `projectRoot` | `string` |  | 否 |  |  |
| `icon` | `string` |  | 否 |  |  |
| `iconColor` | `string` |  | 否 |  |  |
| `sortOrder` | `integer` | `Int32` | 否 |  |  |


## Update Workspace

### 请求路径

```http
PUT /skillhub/v1/workspaces/{id}
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `id` | `string` |  |  |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  |  |
| `scope` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `extraDirectories` | `Array<string>` |  | 否 |  |  |
| `projectRoot` | `string` |  | 否 |  |  |
| `icon` | `string` |  | 否 |  |  |
| `iconColor` | `string` |  | 否 |  |  |
| `sortOrder` | `integer` | `Int32` | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `scope` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `extraDirectories` | `Array<string>` |  | 否 |  |  |
| `projectRoot` | `string` |  | 否 |  |  |
| `icon` | `string` |  | 否 |  |  |
| `iconColor` | `string` |  | 否 |  |  |
| `sortOrder` | `integer` | `Int32` | 否 |  |  |


## Delete Workspace

### 请求路径

```http
DELETE /skillhub/v1/workspaces/{id}
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `id` | `string` |  |  |

### 返回值

#### 返回对象

对象为空


## Replace Workspaces

### 请求路径

```http
PUT /skillhub/v1/workspaces
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `items` | `Array<skillhub.v1.WorkspaceView>` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `items` | `Array<skillhub.v1.WorkspaceView>` |  | 否 |  |  |


## List Discovery

### 请求路径

```http
GET /skillhub/v1/discovery
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `board` | `string` |  | 否 |  | 最大长度为 16 |
| `refresh` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skills` | `Array<skillhub.v1.DiscoverySkill>` |  | 否 |  |  |


## Get Discovery Catalog

### 请求路径

```http
GET /skillhub/v1/discovery:catalog
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `kind` | `string` |  | 是 |  | 最大长度为 16 |
| `slug` | `string` |  | 否 |  | 最大长度为 100 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `title` | `string` |  | 否 |  |  |
| `description` | `string` |  | 否 |  |  |
| `items` | `Array<skillhub.v1.DiscoveryCatalogItem>` |  | 否 |  |  |


## Search Discovery

### 请求路径

```http
GET /skillhub/v1/discovery:search
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `query` | `string` |  | 是 |  | 最大长度为 200 |
| `refresh` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skills` | `Array<skillhub.v1.DiscoverySkill>` |  | 否 |  |  |


## Preview Import

### 请求路径

```http
POST /skillhub/v1/imports:preview
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `source` | `skillhub.v1.GitHubSource` |  | 是 |  |  |
| `scanCollection` | `boolean` |  | 否 |  | 扫描仓库的 skills/ 集合。 |
| `scanNested` | `boolean` |  | 否 |  | 即使目录自身是 Skill，也递归扫描其中的其他 Skill。 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `resolvedCommitSha` | `string` |  | 否 |  |  |
| `skills` | `Array<skillhub.v1.SkillCandidate>` |  | 否 |  |  |


## Find Git Hub Skill

### 请求路径

```http
POST /skillhub/v1/skills:findGitHubSource
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `repositoryUrl` | `string` |  | 是 |  | 最大长度为 2048 |
| `skillPath` | `string` |  | 否 |  | 最大长度为 1024 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  | 未找到时为空。 |


## Import Skill

### 请求路径

```http
POST /skillhub/v1/imports
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `repositoryUrl` | `string` |  | 否 |  | 本地收录时仓库字段留空，skill_paths 为本机绝对路径。；最大长度为 2048 |
| `sourceRef` | `string` |  | 否 |  | 最大长度为 200 |
| `commitSha` | `string` |  | 否 |  | 最小长度为 40；最大长度为 40 |
| `skillPaths` | `Array<string>` |  | 是 |  | 最大长度为 100 |
| `metadata` | `skillhub.v1.ImportMetadata` |  | 否 |  | 整理信息仅应用到本批新收录的 Skill。 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `addedCount` | `integer` | `Int32` | 否 |  |  |
| `existingCount` | `integer` | `Int32` | 否 |  |  |
| `failures` | `Array<skillhub.v1.ImportFailure>` |  | 否 |  |  |


## Set Default Version

### 请求路径

```http
PUT /skillhub/v1/skills/{skill_id}/versions/{version_id}/default
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |
| `version_id` | `string` |  | UUID |

### 返回值

#### 返回对象

对象为空


## Delete Version

### 请求路径

```http
DELETE /skillhub/v1/skills/{skill_id}/versions/{version_id}
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |
| `version_id` | `string` |  | UUID |

### 返回值

#### 返回对象

对象为空


## Get Version Content

### 请求路径

```http
GET /skillhub/v1/skills/{skill_id}/versions/{version_id}/content
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |
| `version_id` | `string` |  | UUID |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `description` | `string` |  | 否 |  |  |
| `files` | `Array<string>` |  | 否 |  |  |


## Get Version File

### 请求路径

```http
GET /skillhub/v1/skills/{skill_id}/versions/{version_id}/file
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |
| `version_id` | `string` |  | UUID |

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `path` | `string` |  | 是 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `text` | `string` |  | 否 |  |  |
| `size` | `integer` | `Int32` | 否 |  |  |
| `binary` | `boolean` |  | 否 |  |  |
| `tooLarge` | `boolean` |  | 否 |  |  |
| `imageData` | `string` | `Bytes` | 否 |  |  |
| `imageType` | `string` |  | 否 |  |  |


## Download Zip

### 请求路径

```http
GET /skillhub/v1/skills/{skill_id}/versions/{version_id}/archive
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |
| `version_id` | `string` |  | UUID |

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `includeRootDirectory` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `archive` | `google.api.HttpBody` |  | 否 |  |  |
| `filename` | `string` |  | 否 |  |  |


## Select Local Directory

### 请求路径

```http
POST /skillhub/v1/directories:select
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `path` | `string` |  | 否 |  |  |


## Export Version To Directory

### 请求路径

```http
POST /skillhub/v1/skills/{skill_id}/versions/{version_id}:export
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |
| `version_id` | `string` |  | UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 否 |  | 最大长度为 2048 |
| `chooseDirectory` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `path` | `string` |  | 否 |  |  |


## Repair Version

### 请求路径

```http
POST /skillhub/v1/skills/{skill_id}/versions/{version_id}:repair
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |
| `version_id` | `string` |  | UUID |

### 返回值

#### 返回对象

对象为空


## List Facets

### 请求路径

```http
GET /skillhub/v1/facets
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `categories` | `Array<string>` |  | 否 |  |  |
| `tags` | `Array<string>` |  | 否 |  |  |
| `sourceOptions` | `Array<skillhub.v1.SourceOption>` |  | 否 |  |  |


## Batch Update Skill Metadata

### 请求路径

```http
PATCH /skillhub/v1/skills:organize
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `changes` | `Array<skillhub.v1.SkillMetadataChange>` |  | 是 |  | 最大长度为 100 |

### 返回值

#### 返回对象

对象为空


## Upload Zip

### 请求路径

```http
POST /skillhub/v1/uploads
```

### 请求参数

#### Body 请求对象

| type | description |
|---|---|
| `string` |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `uploadId` | `string` |  | 否 |  |  |
| `skills` | `Array<skillhub.v1.SkillCandidate>` |  | 否 |  |  |


## Commit Upload

### 请求路径

```http
POST /skillhub/v1/uploads/{upload_id}:commit
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `upload_id` | `string` |  | UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillPaths` | `Array<string>` |  | 是 |  | 最大长度为 100 |
| `targetSkillId` | `string` |  | 否 |  | UUID |
| `makeDefault` | `boolean` |  | 否 |  |  |
| `directoryUpload` | `boolean` |  | 否 |  | 浏览器选择目录后打包上传时为 true。 |
| `metadata` | `skillhub.v1.ImportMetadata` |  | 否 |  | 整理信息仅应用到本批新收录的 Skill。 |
| `createSeparate` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `addedCount` | `integer` | `Int32` | 否 |  |  |
| `existingCount` | `integer` | `Int32` | 否 |  |  |
| `failures` | `Array<skillhub.v1.ImportFailure>` |  | 否 |  |  |


## Preview Archive Url

### 请求路径

```http
POST /skillhub/v1/imports/archive-url:preview
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `archiveUrl` | `string` |  | 是 |  | 最大长度为 2048 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `uploadId` | `string` |  | 否 |  |  |
| `skills` | `Array<skillhub.v1.SkillCandidate>` |  | 否 |  |  |
| `archiveUrl` | `string` |  | 否 |  |  |
| `etag` | `string` |  | 否 |  |  |
| `lastModified` | `string` |  | 否 |  |  |


## Commit Archive Url

### 请求路径

```http
POST /skillhub/v1/imports/archive-url:commit
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `uploadId` | `string` |  | 是 |  | UUID |
| `archiveUrl` | `string` |  | 是 |  | 最大长度为 2048 |
| `skillPaths` | `Array<string>` |  | 是 |  | 最大长度为 100 |
| `targetSkillId` | `string` |  | 否 |  | UUID |
| `makeDefault` | `boolean` |  | 否 |  |  |
| `createSeparate` | `boolean` |  | 否 |  |  |
| `etag` | `string` |  | 否 |  | 最大长度为 256 |
| `lastModified` | `string` |  | 否 |  | 最大长度为 128 |
| `metadata` | `skillhub.v1.ImportMetadata` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `addedCount` | `integer` | `Int32` | 否 |  |  |
| `existingCount` | `integer` | `Int32` | 否 |  |  |
| `failures` | `Array<skillhub.v1.ImportFailure>` |  | 否 |  |  |


## Check Archive Url Update

### 请求路径

```http
POST /skillhub/v1/skills/{skill_id}/archive-url:check
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | 最大长度为 36；UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `state` | `string` |  | 否 |  | current、available 或 error。 |
| `uploadId` | `string` |  | 否 |  |  |
| `skills` | `Array<skillhub.v1.SkillCandidate>` |  | 否 |  |  |
| `etag` | `string` |  | 否 |  |  |
| `lastModified` | `string` |  | 否 |  |  |
| `message` | `string` |  | 否 |  |  |


## Compare Skills

### 请求路径

```http
POST /skillhub/v1/skills:compare
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `left` | `skillhub.v1.SkillLocation` |  | 是 |  |  |
| `right` | `skillhub.v1.SkillLocation` |  | 是 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `files` | `Array<skillhub.v1.FileChangeView>` |  | 否 |  |  |
| `leftDigest` | `string` |  | 否 |  |  |
| `rightDigest` | `string` |  | 否 |  |  |
| `leftCommitSha` | `string` |  | 否 |  |  |
| `rightCommitSha` | `string` |  | 否 |  |  |


## Get Install Command

### 请求路径

```http
POST /skillhub/v1/install-commands:generate
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 是 |  | 最大长度为 36；UUID |
| `versionId` | `string` |  | 是 |  | 最大长度为 36；UUID |
| `global` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `command` | `string` |  | 否 |  |  |


## Export Library

### 请求路径

```http
GET /skillhub/v1/library/backup
```

### 请求参数

#### Query 参数

| 参数名 | 参数类型 | 格式类型 | 是否必须 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `includeWorkspaceLinks` | `boolean` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `archive` | `google.api.HttpBody` |  | 否 |  |  |
| `filename` | `string` |  | 否 |  |  |


## Preview Library Import

### 请求路径

```http
POST /skillhub/v1/library/backup:preview
```

### 请求参数

#### Body 请求对象

| type | description |
|---|---|
| `string` |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `uploadId` | `string` |  | 否 |  |  |
| `items` | `Array<skillhub.v1.BackupImportItem>` |  | 否 |  |  |
| `targets` | `Array<skillhub.v1.MergeSkillEntry>` |  | 否 |  |  |


## Preview Default Library Import

### 请求路径

```http
POST /skillhub/v1/library/default:preview
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `uploadId` | `string` |  | 否 |  |  |
| `items` | `Array<skillhub.v1.BackupImportItem>` |  | 否 |  |  |
| `targets` | `Array<skillhub.v1.MergeSkillEntry>` |  | 否 |  |  |


## Commit Library Import

### 请求路径

```http
POST /skillhub/v1/library/backup:commit
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `uploadId` | `string` |  | 是 |  | UUID |
| `choices` | `Array<skillhub.v1.BackupImportChoice>` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `addedCount` | `integer` | `Int32` | 否 |  |  |
| `mergedCount` | `integer` | `Int32` | 否 |  |  |
| `skippedCount` | `integer` | `Int32` | 否 |  |  |
| `versions` | `skillhub.v1.VersionMergeSummary` |  | 否 |  |  |


## Preview Skill Merge

### 请求路径

```http
POST /skillhub/v1/skills/{skill_id}:previewMerge
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `targetSkillId` | `string` |  | 是 |  | UUID |
| `backupUploadId` | `string` |  | 否 |  | 指定暂存备份时，skill_id 为备份中的条目。；UUID |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `addedVersions` | `integer` | `Int32` | 否 |  |  |
| `restoredSnapshots` | `integer` | `Int32` | 否 |  |  |
| `skippedVersions` | `integer` | `Int32` | 否 |  |  |
| `revision` | `string` |  | 否 |  |  |
| `changes` | `Array<skillhub.v1.VersionMergeChange>` |  | 否 |  |  |


## Merge Skill

### 请求路径

```http
POST /skillhub/v1/skills/{skill_id}:merge
```

### 请求参数

#### Path 参数

| 参数名 | 参数类型 | 格式类型 | 说明 |
|---|---|---|---|
| `skill_id` | `string` |  | UUID |

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `targetSkillId` | `string` |  | 是 |  | UUID |
| `revision` | `string` |  | 是 |  | 最小长度为 64；最大长度为 64 |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `addedVersions` | `integer` | `Int32` | 否 |  |  |
| `restoredSnapshots` | `integer` | `Int32` | 否 |  |  |
| `skippedVersions` | `integer` | `Int32` | 否 |  |  |
| `revision` | `string` |  | 否 |  |  |
| `changes` | `Array<skillhub.v1.VersionMergeChange>` |  | 否 |  |  |


## Get Global Instructions

### 请求路径

```http
GET /skillhub/v1/global-instructions
```

### 请求参数

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `content` | `string` |  | 否 |  |  |
| `updatedAt` | `string` |  | 否 |  |  |
| `revision` | `string` |  | 否 |  |  |
| `sourcePath` | `string` |  | 否 |  |  |
| `targets` | `Array<skillhub.v1.GlobalInstructionTarget>` |  | 否 |  |  |


## Save Global Instructions

### 请求路径

```http
PUT /skillhub/v1/global-instructions
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `content` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `content` | `string` |  | 否 |  |  |
| `updatedAt` | `string` |  | 否 |  |  |
| `revision` | `string` |  | 否 |  |  |
| `sourcePath` | `string` |  | 否 |  |  |
| `targets` | `Array<skillhub.v1.GlobalInstructionTarget>` |  | 否 |  |  |


## Preview Global Instructions Sync

### 请求路径

```http
POST /skillhub/v1/global-instructions:preview-sync
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `clients` | `Array<string>` |  | 否 |  |  |
| `mode` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `diffs` | `Array<skillhub.v1.GlobalInstructionDiff>` |  | 否 |  |  |


## Apply Global Instructions Sync

### 请求路径

```http
POST /skillhub/v1/global-instructions:apply-sync
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `clients` | `Array<string>` |  | 否 |  |  |
| `mode` | `string` |  | 否 |  |  |
| `expectedRevision` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `targets` | `Array<skillhub.v1.GlobalInstructionTarget>` |  | 否 |  |  |


## Restore Global Instructions Sync

### 请求路径

```http
POST /skillhub/v1/global-instructions:restore-sync
```

### 请求参数

#### Body 请求对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `backupPath` | `string` |  | 否 |  |  |

### 返回值

#### 返回对象

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `detected` | `boolean` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `contentHash` | `string` |  | 否 |  |  |
| `backupPath` | `string` |  | 否 |  |  |
| `note` | `string` |  | 否 |  |  |
| `error` | `string` |  | 否 |  |  |
| `currentContent` | `string` |  | 否 |  |  |


## 数据模型

### `skillhub.v1.ProjectRecommendationSummaryView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `projectPath` | `string` |  | 否 |  |  |
| `projectName` | `string` |  | 否 |  |  |
| `sourceClient` | `string` |  | 否 |  |  |
| `projectTags` | `Array<string>` |  | 否 |  |  |
| `summary` | `string` |  | 否 |  |  |
| `pendingLocalCount` | `integer` | `Int32` | 否 |  |  |
| `pendingDiscoveryCount` | `integer` | `Int32` | 否 |  |  |
| `pendingCustomCount` | `integer` | `Int32` | 否 |  |  |
| `createTime` | `string` |  | 否 |  |  |
| `updateTime` | `string` |  | 否 |  |  |
| `pendingCleanupCount` | `integer` | `Int32` | 否 |  |  |

### `skillhub.v1.ProjectRecommendationView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `projectPath` | `string` |  | 否 |  |  |
| `projectName` | `string` |  | 否 |  |  |
| `sourceClient` | `string` |  | 否 |  |  |
| `projectTags` | `Array<string>` |  | 否 |  |  |
| `summary` | `string` |  | 否 |  |  |
| `localSkills` | `Array<skillhub.v1.LocalSkillRecommendationView>` |  | 否 |  |  |
| `discoverySkills` | `Array<skillhub.v1.DiscoverySkillRecommendationView>` |  | 否 |  |  |
| `customProposals` | `Array<skillhub.v1.CustomSkillProposalView>` |  | 否 |  |  |
| `createTime` | `string` |  | 否 |  |  |
| `updateTime` | `string` |  | 否 |  |  |
| `existingSkills` | `Array<skillhub.v1.ExistingSkillAssessmentView>` |  | 否 |  |  |

### `skillhub.v1.LocalSkillRecommendationView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  |  |
| `priority` | `string` |  | 否 |  |  |
| `reason` | `string` |  | 否 |  |  |
| `dismissed` | `boolean` |  | 否 |  |  |
| `missing` | `boolean` |  | 否 |  |  |
| `skill` | `skillhub.v1.SkillView` |  | 否 |  |  |

### `skillhub.v1.SkillView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `description` | `string` |  | 否 |  |  |
| `category` | `string` |  | 否 |  |  |
| `tags` | `Array<string>` |  | 否 |  |  |
| `notes` | `string` |  | 否 |  |  |
| `repositoryUrl` | `string` |  | 否 |  |  |
| `repositoryPath` | `string` |  | 否 |  |  |
| `localPath` | `string` |  | 否 |  |  |
| `importKind` | `string` |  | 否 |  |  |
| `purpose` | `string` |  | 否 |  |  |
| `upstreamName` | `string` |  | 否 |  |  |
| `upstreamUrl` | `string` |  | 否 |  |  |
| `defaultVersion` | `skillhub.v1.VersionView` |  | 否 |  |  |
| `contributionProjects` | `Array<skillhub.v1.ContributionProject>` |  | 否 |  |  |
| `revision` | `string` |  | 否 |  |  |
| `archiveUrl` | `string` |  | 否 |  |  |
| `archiveEtag` | `string` |  | 否 |  |  |
| `archiveLastModified` | `string` |  | 否 |  |  |
| `createTime` | `string` | `Timestamp` | 否 |  |  |
| `updateTime` | `string` | `Timestamp` | 否 |  |  |

### `skillhub.v1.VersionView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `skillId` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `notes` | `string` |  | 否 |  |  |
| `sourceRef` | `string` |  | 否 |  |  |
| `commitSha` | `string` |  | 否 |  |  |
| `contentDigest` | `string` |  | 否 |  |  |
| `available` | `boolean` |  | 否 |  |  |
| `upstreamCommit` | `string` |  | 否 |  |  |
| `upstreamRepository` | `string` |  | 否 |  |  |
| `upstreamPath` | `string` |  | 否 |  |  |
| `createTime` | `string` | `Timestamp` | 否 |  |  |

### `skillhub.v1.ContributionProject`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  | 最大长度为 128 |
| `path` | `string` |  | 否 |  | 最大长度为 2048 |

### `skillhub.v1.DiscoverySkillRecommendationView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `provider` | `string` |  | 否 |  |  |
| `externalId` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `source` | `string` |  | 否 |  |  |
| `reason` | `string` |  | 否 |  |  |
| `dismissed` | `boolean` |  | 否 |  |  |

### `skillhub.v1.CustomSkillProposalView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `suggestedName` | `string` |  | 否 |  |  |
| `purpose` | `string` |  | 否 |  |  |
| `keyRules` | `Array<string>` |  | 否 |  |  |
| `reason` | `string` |  | 否 |  |  |
| `dismissed` | `boolean` |  | 否 |  |  |

### `skillhub.v1.ExistingSkillAssessmentView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  |  |
| `directory` | `string` |  | 否 |  |  |
| `verdict` | `string` |  | 否 |  |  |
| `reason` | `string` |  | 否 |  |  |
| `replacementSkillId` | `string` |  | 否 |  |  |
| `replacementName` | `string` |  | 否 |  |  |
| `dismissed` | `boolean` |  | 否 |  |  |

### `skillhub.v1.RecommendationAgentView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `binaryPath` | `string` |  | 否 |  |  |

### `skillhub.v1.RecommendationTaskView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `projectPath` | `string` |  | 否 |  |  |
| `agent` | `string` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `recommendationId` | `string` |  | 否 |  |  |
| `error` | `string` |  | 否 |  |  |
| `startedAt` | `string` |  | 否 |  |  |
| `finishedAt` | `string` |  | 否 |  |  |

### `skillhub.v1.McpSyncHistoryView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `operationId` | `string` |  | 否 |  |  |
| `createTime` | `string` |  | 否 |  |  |
| `backupAvailable` | `boolean` |  | 否 |  |  |
| `restoreAvailable` | `boolean` |  | 否 |  |  |

### `skillhub.v1.McpSyncPreviewView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `changedFields` | `Array<string>` |  | 否 |  |  |
| `backupDirectory` | `string` |  | 否 |  |  |

### `skillhub.v1.McpSyncResultView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `operationId` | `string` |  | 否 |  |  |

### `skillhub.v1.McpConnectedClientView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  |  |
| `version` | `string` |  | 否 |  |  |
| `activeCount` | `integer` | `Int32` | 否 |  |  |
| `lastSeenAt` | `string` |  | 否 |  |  |

### `skillhub.v1.McpToolView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  |  |
| `description` | `string` |  | 否 |  |  |

### `skillhub.v1.McpScanSourceView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `candidates` | `Array<skillhub.v1.McpImportCandidateView>` |  | 否 |  |  |

### `skillhub.v1.McpImportCandidateView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `token` | `string` |  | 否 |  |  |
| `client` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `transport` | `string` |  | 否 |  |  |
| `command` | `string` |  | 否 |  |  |
| `url` | `string` |  | 否 |  |  |
| `argCount` | `integer` | `Int32` | 否 |  |  |
| `envNames` | `Array<string>` |  | 否 |  |  |
| `headerNames` | `Array<string>` |  | 否 |  |  |
| `unsupported` | `Array<string>` |  | 否 |  |  |

### `skillhub.v1.McpServerView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `transport` | `string` |  | 否 |  |  |
| `command` | `string` |  | 否 |  |  |
| `args` | `Array<string>` |  | 否 |  |  |
| `url` | `string` |  | 否 |  |  |
| `envNames` | `Array<string>` |  | 否 |  |  |
| `headerNames` | `Array<string>` |  | 否 |  |  |
| `description` | `string` |  | 否 |  |  |

### `skillhub.v1.McpServerInput`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  |  |
| `transport` | `string` |  | 否 |  |  |
| `command` | `string` |  | 否 |  |  |
| `args` | `Array<string>` |  | 否 |  |  |
| `url` | `string` |  | 否 |  |  |
| `env` | `Array<skillhub.v1.McpVariableInput>` |  | 否 |  |  |
| `headers` | `Array<skillhub.v1.McpVariableInput>` |  | 否 |  |  |
| `description` | `string` |  | 否 |  |  |

### `skillhub.v1.McpVariableInput`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `name` | `string` |  | 否 |  |  |
| `value` | `string` |  | 否 |  |  |

### `skillhub.v1.GitHubManualCheckProgress`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `total` | `integer` | `Int32` | 否 |  |  |
| `checked` | `integer` | `Int32` | 否 |  |  |
| `available` | `integer` | `Int32` | 否 |  |  |
| `failed` | `integer` | `Int32` | 否 |  |  |
| `pendingTotal` | `integer` | `Int32` | 否 |  | 本轮开始时匹配「有更新」筛选的数量及其中已复查的数量。 |
| `pendingChecked` | `integer` | `Int32` | 否 |  |  |

### `skillhub.v1.GitHubAutoCheckProgress`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `total` | `integer` | `Int32` | 否 |  | 仅统计本轮到期的 Skill，空闲时为零。 |
| `checked` | `integer` | `Int32` | 否 |  |  |
| `revision` | `integer` | `Uint32` | 否 |  | 每轮非空检查结束时递增，供轮询客户端识别两次请求之间结束的任务。 |
| `pendingTotal` | `integer` | `Int32` | 否 |  | 本轮到期且在开始时属于「有更新」的 Skill，以及其中已复查的数量。 |
| `pendingChecked` | `integer` | `Int32` | 否 |  |  |

### `skillhub.v1.UsageClientOption`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `supported` | `boolean` |  | 否 |  |  |

### `skillhub.v1.UsageExclusion`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `workspacePath` | `string` |  | 否 |  |  |
| `workspaceScope` | `string` |  | 否 |  |  |

### `skillhub.v1.GetSkillUsageSettingsResponse`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `enabled` | `boolean` |  | 否 |  |  |
| `clients` | `Array<string>` |  | 否 |  |  |
| `lookbackDays` | `integer` | `Int32` | 否 |  |  |
| `lastScannedAt` | `integer` | `Int64` | 否 |  |  |
| `lastScanError` | `string` |  | 否 |  |  |
| `totalEvents` | `integer` | `Int64` | 否 |  |  |
| `trackedFiles` | `integer` | `Int64` | 否 |  |  |
| `availableClients` | `Array<skillhub.v1.UsageClientOption>` |  | 否 |  |  |
| `exclusions` | `Array<skillhub.v1.UsageExclusion>` |  | 否 |  |  |

### `skillhub.v1.UsageBreakdownItem`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `key` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `calls` | `integer` | `Int64` | 否 |  |  |
| `percentage` | `number` | `Double` | 否 |  |  |

### `skillhub.v1.UsageDailyBucket`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `dayKey` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `totalCalls` | `integer` | `Int64` | 否 |  |  |
| `segments` | `Array<skillhub.v1.UsageDaySegment>` |  | 否 |  |  |

### `skillhub.v1.UsageDaySegment`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `key` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `calls` | `integer` | `Int64` | 否 |  |  |

### `skillhub.v1.UsageSkillRankItem`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  |  |
| `skillName` | `string` |  | 否 |  |  |
| `calls` | `integer` | `Int64` | 否 |  |  |
| `percentage` | `number` | `Double` | 否 |  |  |
| `lastUsedAt` | `integer` | `Int64` | 否 |  |  |
| `byClient` | `Array<skillhub.v1.UsageBreakdownItem>` |  | 否 |  |  |
| `byProject` | `Array<skillhub.v1.UsageBreakdownItem>` |  | 否 |  |  |
| `byModel` | `Array<skillhub.v1.UsageBreakdownItem>` |  | 否 |  |  |
| `skillFilePath` | `string` |  | 否 |  |  |

### `skillhub.v1.UsageWorkspaceOption`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `workspacePath` | `string` |  | 否 |  |  |
| `workspaceScope` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `calls` | `integer` | `Int64` | 否 |  |  |

### `skillhub.v1.GitHubUpdateView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  |  |
| `policy` | `string` |  | 否 |  |  |
| `sourceRef` | `string` |  | 否 |  |  |
| `state` | `string` |  | 否 |  |  |
| `commitSha` | `string` |  | 否 |  |  |
| `matchingVersionId` | `string` |  | 否 |  |  |
| `checkedAt` | `integer` | `Int64` | 否 |  |  |
| `attemptedAt` | `integer` | `Int64` | 否 |  |  |
| `checkError` | `string` |  | 否 |  |  |
| `saveError` | `string` |  | 否 |  |  |
| `checking` | `boolean` |  | 否 |  |  |
| `checkState` | `string` |  | 否 |  |  |

### `skillhub.v1.ListSkillsRequest`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `keyword` | `string` |  | 否 |  | 最大长度为 240 |
| `sourceKeys` | `Array<string>` |  | 否 |  | 同一筛选项内匹配任一值；categories 和 tags 中的空字符串分别表示未分类和无标签。 |
| `categories` | `Array<string>` |  | 否 |  |  |
| `tags` | `Array<string>` |  | 否 |  |  |
| `hasUpdate` | `boolean` |  | 否 |  |  |
| `pageSize` | `integer` | `Int32` | 否 |  | 最小值为 1；最大值为 100 |
| `pageToken` | `string` |  | 否 |  | 最大长度为 512 |

### `skillhub.v1.SkillCandidate`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `path` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `description` | `string` |  | 否 |  |  |
| `problem` | `string` |  | 否 |  | 非空表示该目录需要处理后才能收录。 |
| `treeId` | `string` |  | 否 |  | Git 预览时的目录对象标识，可用于判断同一版本的目录内容是否一致。 |
| `contentDigest` | `string` |  | 否 |  |  |
| `disabled` | `boolean` |  | 否 |  | 是否在对应助手配置中被禁用（如 Codex config.toml [[skills.config]] enabled = false）。 |
| `disabledReason` | `string` |  | 否 |  |  |
| `readOnly` | `boolean` |  | 否 |  | 是否为只读发现的技能（如 Antigravity 插件目录中的技能）。 |
| `source` | `string` |  | 否 |  | 技能来源标记（如插件名）。 |
| `securityFindings` | `Array<skillhub.v1.SecurityFinding>` |  | 否 |  | 轻量静态安全风险提示（非阻断）。 |

### `skillhub.v1.SecurityFinding`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `rule` | `string` |  | 否 |  |  |
| `severity` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `line` | `integer` | `Int32` | 否 |  |  |
| `summary` | `string` |  | 否 |  |  |
| `excerpt` | `string` |  | 否 |  |  |

### `skillhub.v1.WorkspaceTrashItem`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `path` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `originalPath` | `string` |  | 否 |  |  |
| `deletedAt` | `string` |  | 否 |  |  |
| `state` | `string` |  | 否 |  |  |
| `snapshotPath` | `string` |  | 否 |  |  |
| `symlink` | `boolean` |  | 否 |  |  |
| `linkTarget` | `string` |  | 否 |  |  |

### `skillhub.v1.WorkspaceImportCandidate`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `source` | `string` |  | 否 |  |  |
| `sameSource` | `boolean` |  | 否 |  |  |
| `sameName` | `boolean` |  | 否 |  |  |
| `matchingVersionId` | `string` |  | 否 |  |  |
| `snapshotAvailable` | `boolean` |  | 否 |  |  |
| `defaultVersionId` | `string` |  | 否 |  |  |

### `skillhub.v1.WorkspaceSkillStatus`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `directory` | `string` |  | 否 |  |  |
| `linked` | `boolean` |  | 否 |  |  |
| `skillId` | `string` |  | 否 |  |  |
| `skillName` | `string` |  | 否 |  |  |
| `workspaceDigest` | `string` |  | 否 |  |  |
| `targetVersionId` | `string` |  | 否 |  |  |
| `state` | `string` |  | 否 |  |  |
| `problem` | `string` |  | 否 |  |  |
| `libraryMatch` | `string` |  | 否 |  | 未关联时在技能库中的只读匹配状态：exact / name / ""。 |
| `librarySkillId` | `string` |  | 否 |  |  |
| `librarySkillName` | `string` |  | 否 |  |  |
| `githubUpdate` | `skillhub.v1.GitHubUpdateView` |  | 否 |  | 已关联 GitHub 来源技能的更新状态（若存在）。 |
| `error` | `string` |  | 否 |  |  |

### `skillhub.v1.WorkspaceUpdateItem`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `directory` | `string` |  | 否 |  |  |
| `updatedAt` | `string` |  | 否 |  |  |
| `restored` | `boolean` |  | 否 |  |  |

### `skillhub.v1.UserWorkspace`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `skills` | `Array<skillhub.v1.SkillCandidate>` |  | 否 |  |  |
| `missing` | `boolean` |  | 否 |  |  |
| `error` | `string` |  | 否 |  |  |

### `skillhub.v1.WorkspaceView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `scope` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `extraDirectories` | `Array<string>` |  | 否 |  |  |
| `projectRoot` | `string` |  | 否 |  |  |
| `icon` | `string` |  | 否 |  |  |
| `iconColor` | `string` |  | 否 |  |  |
| `sortOrder` | `integer` | `Int32` | 否 |  |  |

### `skillhub.v1.DiscoverySkill`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `source` | `string` |  | 否 |  |  |
| `installs` | `integer` | `Int64` | 否 |  |  |

### `skillhub.v1.DiscoveryCatalogItem`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `title` | `string` |  | 否 |  |  |
| `description` | `string` |  | 否 |  |  |
| `detail` | `string` |  | 否 |  |  |
| `count` | `string` |  | 否 |  |  |

### `skillhub.v1.GitHubSource`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `repositoryUrl` | `string` |  | 否 |  | 必须是 GitHub HTTPS 仓库地址。 |
| `skillPath` | `string` |  | 否 |  | 空路径表示 Skill 位于仓库根目录。 |
| `ref` | `string` |  | 否 |  |  |

### `skillhub.v1.ImportMetadata`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `category` | `string` |  | 否 |  | 最大长度为 128 |
| `tags` | `Array<string>` |  | 否 |  | 最大长度为 100 |
| `purpose` | `string` |  | 否 |  | 最大长度为 240 |
| `notes` | `string` |  | 否 |  | 最大长度为 4096 |
| `upstreamUrl` | `string` |  | 否 |  | 最大长度为 2048 |
| `upstreamName` | `string` |  | 否 |  | 最大长度为 120 |

### `skillhub.v1.ImportFailure`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `path` | `string` |  | 否 |  |  |
| `message` | `string` |  | 否 |  |  |

### `google.api.HttpBody`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `contentType` | `string` |  | 否 |  |  |
| `data` | `string` | `Bytes` | 否 |  |  |
| `extensions` | `Array<google.protobuf.Any>` |  | 否 |  |  |

### `google.protobuf.Any`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `typeUrl` | `string` |  | 否 |  |  |
| `value` | `string` | `Bytes` | 否 |  |  |

### `skillhub.v1.SourceOption`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `key` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |

### `skillhub.v1.SkillMetadataChange`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  |  |
| `purpose` | `string` |  | 否 |  |  |
| `category` | `string` |  | 否 |  |  |
| `addTags` | `Array<string>` |  | 否 |  |  |
| `removeTags` | `Array<string>` |  | 否 |  |  |
| `revision` | `string` |  | 否 |  |  |

### `skillhub.v1.SkillLocation`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `currentSkillId` | `string` |  | 否 |  |  |
| `versionId` | `string` |  | 否 |  |  |
| `localPath` | `string` |  | 否 |  |  |
| `github` | `skillhub.v1.GitHubSource` |  | 否 |  |  |

### `skillhub.v1.FileChangeView`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `path` | `string` |  | 否 |  |  |
| `kind` | `skillhub.v1.FileChangeKind` |  | 否 |  |  |
| `binary` | `boolean` |  | 否 |  |  |
| `leftText` | `string` |  | 否 |  |  |
| `rightText` | `string` |  | 否 |  |  |
| `detail` | `string` |  | 否 |  |  |

### `skillhub.v1.BackupImportItem`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skill` | `skillhub.v1.MergeSkillEntry` |  | 否 |  |  |
| `candidates` | `Array<skillhub.v1.BackupMergeCandidate>` |  | 否 |  |  |
| `exactTargetId` | `string` |  | 否 |  |  |

### `skillhub.v1.MergeSkillEntry`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  |  |
| `name` | `string` |  | 否 |  |  |
| `source` | `string` |  | 否 |  |  |
| `versionCount` | `integer` | `Int32` | 否 |  |  |
| `defaultVersion` | `string` |  | 否 |  |  |

### `skillhub.v1.BackupMergeCandidate`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `targetSkillId` | `string` |  | 否 |  |  |
| `summary` | `skillhub.v1.VersionMergeSummary` |  | 否 |  |  |

### `skillhub.v1.VersionMergeSummary`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `addedVersions` | `integer` | `Int32` | 否 |  |  |
| `restoredSnapshots` | `integer` | `Int32` | 否 |  |  |
| `skippedVersions` | `integer` | `Int32` | 否 |  |  |
| `revision` | `string` |  | 否 |  |  |
| `changes` | `Array<skillhub.v1.VersionMergeChange>` |  | 否 |  |  |

### `skillhub.v1.VersionMergeChange`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `versionId` | `string` |  | 否 |  |  |
| `commitSha` | `string` |  | 否 |  |  |
| `contentDigest` | `string` |  | 否 |  |  |
| `notes` | `string` |  | 否 |  |  |
| `source` | `string` |  | 否 |  |  |
| `action` | `string` |  | 否 |  |  |
| `restoredVersionIds` | `Array<string>` |  | 否 |  |  |

### `skillhub.v1.BackupImportChoice`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `skillId` | `string` |  | 否 |  |  |
| `action` | `string` |  | 否 |  | add、merge 或 skip。未指定的条目按新增处理。 |
| `targetSkillId` | `string` |  | 否 |  |  |

### `skillhub.v1.GlobalInstructionTarget`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `detected` | `boolean` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `contentHash` | `string` |  | 否 |  |  |
| `backupPath` | `string` |  | 否 |  |  |
| `note` | `string` |  | 否 |  |  |
| `error` | `string` |  | 否 |  |  |
| `currentContent` | `string` |  | 否 |  |  |

### `skillhub.v1.GlobalInstructionDiff`

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `client` | `string` |  | 否 |  |  |
| `label` | `string` |  | 否 |  |  |
| `path` | `string` |  | 否 |  |  |
| `status` | `string` |  | 否 |  |  |
| `currentContent` | `string` |  | 否 |  |  |
| `nextContent` | `string` |  | 否 |  |  |
| `backupPath` | `string` |  | 否 |  |  |
| `warning` | `string` |  | 否 |  |  |


## 枚举

<a id="skillhub-v1-filechangekind"></a>

### `skillhub.v1.FileChangeKind`

| 枚举值 | 数值 | 说明 |
|---|---:|---|
| `FILE_CHANGE_KIND_UNSPECIFIED` | 0 |  |
| `FILE_CHANGE_KIND_ADDED` | 1 |  |
| `FILE_CHANGE_KIND_MODIFIED` | 2 |  |
| `FILE_CHANGE_KIND_DELETED` | 3 |  |
