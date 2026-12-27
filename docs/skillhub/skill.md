## `skillhub.Skill`

Skill 保存来源和整理信息。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 主键 |
| `name` | `string` |  | 否 |  | Skill 名称 |
| `description` | `string` |  | 否 |  | 用途说明 |
| `category` | `string` |  | 否 |  | 分类 |
| `notes` | `string` |  | 否 |  | 个人备注 |
| `repositoryUrl` | `string` |  | 否 |  | GitHub 来源地址 |
| `repositoryPath` | `string` |  | 否 |  | 仓库内 Skill 路径 |
| `localPath` | `string` |  | 否 | '' | 本机原始 Skill 目录；GitHub 来源留空 |
| `sourceKey` | `string` |  | 否 | '' | 收录来源标识 |
| `importKind` | `string` |  | 否 | '' | folder、directory_upload、github、zip 或 zip_url |
| `purpose` | `string` |  | 否 | '' | 用户整理的一行用途 |
| `upstreamName` | `string` |  | 否 | '' | 展示的上游名称 |
| `upstreamUrl` | `string` |  | 否 | '' | 展示的上游链接 |
| `defaultVersionId` | `string` |  | 否 | '' | 默认导出版本 |
| `contributionProjects` | `string` |  | 否 | '' | 贡献项目 JSON |
| `archiveUrl` | `string` |  | 否 | '' | 直链 ZIP 来源 HTTPS 地址 |
| `archiveEtag` | `string` |  | 否 | '' | 直链 ZIP 最近 ETag |
| `archiveLastModified` | `string` |  | 否 | '' | 直链 ZIP 最近 Last-Modified |
| `createTime` | `string` | `Timestamp` | 否 |  | 创建时间 |
| `updateTime` | `string` | `Timestamp` | 否 |  | 最后更新时间 |


## `skillhub.SkillTag`

SkillTag 保存 Skill 的标签，同一 Skill 的标签唯一。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 主键 |
| `skillId` | `string` |  | 否 |  | Skill ID |
| `tag` | `string` |  | 否 |  | 标签 |
| `createTime` | `string` | `Timestamp` | 否 |  | 创建时间 |
| `updateTime` | `string` | `Timestamp` | 否 |  | 最后更新时间 |


## `skillhub.SkillVersion`

SkillVersion 指向本机快照或 GitHub 的固定 commit。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 主键 |
| `skillId` | `string` |  | 否 |  | Skill ID |
| `name` | `string` |  | 否 |  | 该版本的 Skill 名称 |
| `notes` | `string` |  | 否 |  | 版本说明 |
| `sourceRef` | `string` |  | 否 |  | 用户选择的 Git 引用 |
| `commitSha` | `string` |  | 否 |  | 完整 commit SHA |
| `contentDigest` | `string` |  | 否 | '' | 本地版本的内容摘要 |
| `description` | `string` |  | 否 | '' | 该版本的原始用途 |
| `upstreamCommit` | `string` |  | 否 | '' | 归档声明的上游 commit |
| `upstreamRepository` | `string` |  | 否 | '' | 归档声明的上游仓库 |
| `upstreamPath` | `string` |  | 否 | '' | 归档声明的仓库内路径 |
| `createTime` | `string` | `Timestamp` | 否 |  | 创建时间 |
| `updateTime` | `string` | `Timestamp` | 否 |  | 最后更新时间 |


## `skillhub.SkillSourceAlias`

SkillSourceAlias 将合并前的来源指向保留的 Skill。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 主键 |
| `skillId` | `string` |  | 否 |  | 保留的 Skill ID |
| `sourceKey` | `string` |  | 否 |  | 原收录来源键 |


## `skillhub.WorkspaceLink`

WorkspaceLink 记录本机工作区目录与技能库的关联，应用备份保留原路径。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 目录标识 |
| `directory` | `string` |  | 否 |  | 解析后的本机目录 |
| `skillId` | `string` |  | 否 |  | 关联的技能 ID |
| `baseDigest` | `string` |  | 否 | '' | 双方最后确认一致的内容摘要 |


## `skillhub.GitHubUpdateSettings`

GitHubUpdateSettings 保存技能库共用的更新检查设置。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 固定设置标识 |
| `enabled` | `boolean` |  | 否 |  | 是否自动检查 |
| `intervalHours` | `integer` | `Int32` | 否 |  | 检查间隔小时数 |
| `autoSave` | `boolean` |  | 否 |  | 是否自动保存新版本 |


## `skillhub.GitHubUpdateEntry`

GitHubUpdateEntry 保存单项策略和可重建的最新检查结果。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | Skill ID |
| `policy` | `string` |  | 否 | '' | follow、off、notify 或 save |
| `sourceRef` | `string` |  | 否 | '' | 跟踪引用，空为默认分支 |
| `repositoryUrl` | `string` |  | 否 | '' | 检查时的仓库地址 |
| `repositoryPath` | `string` |  | 否 | '' | 检查时的 Skill 目录 |
| `checkedRef` | `string` |  | 否 | '' | 检查时的引用 |
| `commitSha` | `string` |  | 否 | '' | 最近成功检查的 commit |
| `contentDigest` | `string` |  | 否 | '' | 候选内容摘要 |
| `checkedAt` | `integer` | `Int64` | 否 |  | 最近成功检查的 Unix 秒 |
| `attemptedAt` | `integer` | `Int64` | 否 |  | 最近检查尝试的 Unix 秒 |
| `checkError` | `string` |  | 否 | '' | 最近检查错误 |
| `saveError` | `string` |  | 否 | '' | 最近自动保存错误 |
| `checkState` | `string` |  | 否 | '' | 结构化检查状态：ok、error 或 upstream_removed |


## `skillhub.ProxySettings`

ProxySettings 保存技能库全局网络代理设置。

| 字段 | 类型 | 格式 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|---|
| `id` | `string` |  | 否 |  | 固定设置标识 |
| `mode` | `string` |  | 否 | 'system' | system、manual 或 off |
| `proxyUrl` | `string` |  | 否 | '' | 手动代理地址 |
| `noProxy` | `string` |  | 否 | '' | 绕过代理的地址列表 |
| `applyToSubprocesses` | `boolean` |  | 否 |  | 是否同步应用到 MCP 和本地命令子进程 |
| `githubMirrorUrl` | `string` |  | 否 | '' | 可选的 GitHub HTTPS 镜像加速前缀 |
