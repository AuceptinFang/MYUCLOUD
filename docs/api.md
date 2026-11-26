# 接口与鉴权参考

[返回 README](../README.md)

## 鉴权

云平台的 `Blade-Auth` token 来自 UCloud OAuth 接口。真实流程是：

1. 向 BUPT CAS 登录页发起登录，拿到 CAS `ticket`
2. 用 `ticket` 调 UCloud OAuth token 接口
3. OAuth 返回的 `access_token` 就是后续业务接口使用的 `Blade-Auth`

固定配置：

```text
CAS service: https://ucloud.bupt.edu.cn
API host: https://apiucloud.bupt.edu.cn
OAuth client: portal:portal_secret
OAuth Authorization header: Basic cG9ydGFsOnBvcnRhbF9zZWNyZXQ=
Business Authorization header: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

## 本项目封装接口

本项目的 Hono 后端提供了一个登录封装接口，其他前端页面可以直接调用它，不需要自己处理 CAS cookie、隐藏字段和 ticket。

```http
POST /api/login
Content-Type: application/json

{
  "username": "学号",
  "password": "统一认证密码"
}
```

成功响应：

```json
{
  "success": true,
  "token": "<access_token>",
  "access_token": "<access_token>",
  "refresh_token": "<refresh_token>",
  "tokenResponse": {},
  "userInfo": {},
  "authHeaders": {
    "Blade-Auth": "<access_token>",
    "Authorization": "Basic c3dvcmQ6c3dvcmRfc2VjcmV0",
    "Tenant-Id": "000000"
  }
}
```

失败响应会包含 `stage`，用于判断卡在哪一步：

```json
{
  "success": false,
  "stage": "cas-login",
  "msg": "CAS login did not return ticket"
}
```

`stage` 可能值：

- `cas-login`：CAS 登录失败，通常是账号密码、验证码、风控或隐藏字段问题
- `oauth-token`：CAS 成功但 UCloud token 交换失败

## 原始远程接口

如果要在其他项目里自己实现，可以按下面的 HTTP 流程走。

### 1. 获取 CAS 登录页

```http
GET https://auth.bupt.edu.cn/authserver/login?service=https%3A%2F%2Fucloud.bupt.edu.cn
```

需要保存响应 cookie，并从 HTML 表单里提取：

```text
type
execution
_eventId
```

通常：

```text
type=username_password
_eventId=submit
```

但 `execution` 每次页面都会变，必须实时取。

### 2. 提交 CAS 登录

不要自动跟随跳转，因为要读取 `302 Location` 里的 `ticket`。

```http
POST https://auth.bupt.edu.cn/authserver/login?service=https%3A%2F%2Fucloud.bupt.edu.cn
Content-Type: application/x-www-form-urlencoded
Cookie: <上一步保存的 CAS cookie>

username=<学号>&password=<统一认证密码>&type=username_password&execution=<execution>&_eventId=submit&submit=LOGIN
```

成功时响应是 `302`，`Location` 类似：

```text
https://ucloud.bupt.edu.cn?ticket=ST-xxxxxx
```

取出 `ticket`，它是一次性的，换完 token 后不能复用。

### 3. 用 ticket 换 Blade-Auth

```http
POST https://apiucloud.bupt.edu.cn/ykt-basics/oauth/token
Authorization: Basic cG9ydGFsOnBvcnRhbF9zZWNyZXQ=
Tenant-Id: 000000
Content-Type: application/x-www-form-urlencoded

ticket=<CAS ticket>&grant_type=third
```

成功响应：

```json
{
  "access_token": "<Blade-Auth token>",
  "token_type": "bearer",
  "refresh_token": "<refresh_token>",
  "expires_in": 7199,
  "scope": "all",
  "tenant_id": "000000",
  "user_name": "学号",
  "real_name": "姓名",
  "currentRole": "JS005",
  "account": "学号"
}
```

其中 `access_token` 就是后续接口要用的 `Blade-Auth`。

### 4. 刷新 token

`access_token` 有效期约 2 小时。可以用 `refresh_token` 刷新：

```http
POST https://apiucloud.bupt.edu.cn/ykt-basics/oauth/token
Authorization: Basic cG9ydGFsOnBvcnRhbF9zZWNyZXQ=
Tenant-Id: 000000
Content-Type: application/x-www-form-urlencoded

grant_type=refresh_token&refresh_token=<refresh_token>
```

成功响应与上一步相同，可能带回新的 `refresh_token`，此后要改用新的。网页（[src/api/ucloud-renewal.js](../src/api/ucloud-renewal.js)）在到期前 15 分钟续期，请求遇到 401 时也会续期一次再重发；命令行工具见 [agent/client.js](../agent/client.js)。

## 调用云平台业务接口

`apiucloud.bupt.edu.cn` 上的业务接口通常需要携带：

```http
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

示例：

```http
GET https://apiucloud.bupt.edu.cn/ykt-basics/info
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

本项目里可以通过 Hono 代理请求：

```text
/ucloud/ykt-basics/info
```

对应远程：

```text
https://apiucloud.bupt.edu.cn/ykt-basics/info
```

### 已确认业务接口

本地开发时把远程 host 换成 `/ucloud`，由 Hono 后端代理到 `https://apiucloud.bupt.edu.cn`。

接口返回的时间（如 `assignmentEndTime`、`endTime`、`endAt`）都是不带时区的北京时间，格式为 `2026-11-15 00:00` 或 `2026-11-15 00:00:00`。前端用 `parseBeijingTime` 按 +08:00 解析，设备在其他时区时截止判断也不会偏移。

#### 用户信息

```http
GET /ucloud/ykt-basics/info
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/ykt-basics/info
```

#### 课程列表

```http
GET /ucloud/ykt-site/site/list/student/current?userId=<userId>&siteRoleCode=2&current=1&size=9999
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/ykt-site/site/list/student/current?userId=<userId>&siteRoleCode=2&current=1&size=9999
```

返回的课程数组在 `data.records`，课程 ID 通常取 `id`。

#### 作业列表

```http
POST /ucloud/ykt-site/work/student/list
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
Content-Type: application/json

{
  "current": 1,
  "size": 100,
  "siteId": "课程 ID，可选"
}
```

远程路径：

```text
POST https://apiucloud.bupt.edu.cn/ykt-site/work/student/list
```

返回的作业数组在 `data.records`。不传 `siteId` 返回全部作业；传 `siteId` 返回单个课程下的作业。

#### 作业详情

```http
GET /ucloud/ykt-site/work/detail?assignmentId=<assignmentId>
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/ykt-site/work/detail?assignmentId=<assignmentId>
```

`assignmentId` 使用作业列表返回项的 `id`。当前作业详情页使用这个接口加载详情，并把完整响应写入调试日志。

#### 资源元数据

```http
GET /ucloud/blade-source/resource/list/byId?resourceIds=<resourceId>
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/blade-source/resource/list/byId?resourceIds=<resourceId>
```

`resourceIds` 是资源/文件 ID，不是作业 ID。虽然路径名是 `byId`，但请求参数必须是复数 `resourceIds`；使用 `resourceId` 会返回 HTTP 400。返回的资源数组在 `data`，常见字段包括 `id`、`name`、`fileSize`、`fileSizeUnit`、`ext`、`storageId`、`link`、`mimeType`、`url`。

#### 资源预览链接

```http
GET /ucloud/blade-source/resource/preview-url?resourceId=<resourceId>
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/blade-source/resource/preview-url?resourceId=<resourceId>
```

返回预览所需参数：

```json
{
  "code": 200,
  "success": true,
  "data": {
    "previewUrl": "https://fileucloud.bupt.edu.cn/ucloud/document/<storageId>.<ext>?...",
    "onlinePreview": "https://ucloud.bupt.edu.cn/office/?ssl=1&n=1&bclr=000&furl="
  },
  "msg": "操作成功"
}
```

- `previewUrl` — 文件直链，带 `response-content-disposition=attachment` 参数，用于下载
- `onlinePreview` — Office 在线预览基础地址

本项目预览视频时根据文件后缀、文件名或 MIME 类型识别视频，在页面内使用浏览器播放器打开，不交给 Office 预览服务。视频直链通过 `/file` 同源代理加载，保留原始路径和查询参数，支持浏览器分段请求；浏览器不支持的视频编码可使用播放器下方的下载入口。

拿到这两个字段后拼接 ucloud 预览页 URL：

```text
https://ucloud.bupt.edu.cn/uclass/course.html#/resourceLearn
  ?onlinePreview=<onlinePreview>
  &previewUrl=<previewUrl>
  &resourceId=<resourceId>
  &ext=<文件后缀>
```

四个参数值都需要 URL encode。这个页面支持 PDF 内嵌预览以及 Office 文档在线查看。

注意：参数名是单数 `resourceId`（不是 `resourceIds`），和资源元数据接口不一样。

#### 作业附件下载

作业详情接口 (`/ykt-site/work/detail`) 返回的 `data.assignmentResource` 只包含文件元数据摘要（`resourceId`、`resourceName`、`resourceType`），没有下载链接。完整流程分两步：

1. 用 `resourceId` 调资源元数据接口拿 `storageId` 和 `ext`
2. 用 `storageId` + `ext` 构造下载 URL

```http
GET /file/ucloud/document/<storageId>.<ext>
```

远程路径：

```text
GET https://fileucloud.bupt.edu.cn/ucloud/document/<storageId>.<ext>
```

这个域名是 S3 兼容存储，有两层限制：

- **CORS 白名单**：只允许 `Origin: https://ucloud.bupt.edu.cn`，本地 `localhost` 直接请求会被浏览器拦截
- **防盗链检查**：校验 `Origin` / `Referer`，同时拒绝携带 `Authorization` / `Blade-Auth` 等业务鉴权头（收到非 AWS4 签名会报 `InvalidRequest`）

文件请求通过 `server/routes/proxy.js` 中的 `/file` 路由转发。后端移除 `/file` 前缀，将来源头设为学校站点，并剥离 `Authorization`、`Blade-Auth` 和 `Tenant-Id`。

请求和响应体以流的形式转发，保留 `Range`、`Content-Range`、`206` 状态和原始查询参数。开发、预览和独立后端使用同一套代理逻辑。

#### 作业提交

当前作业详情页的提交按钮会请求这个接口。`assignmentId` 使用作业列表返回项的 `id`，`userId` 来自 `/ykt-basics/info` 返回的用户 `id`。

```http
POST /ucloud/ykt-site/work/submit
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
Content-Type: application/json

{
  "assignmentContent": "提交内容",
  "assignmentId": "<assignmentId>",
  "assignmentType": 0,
  "attachmentIds": ["<attachmentId>"],
  "commitId": "",
  "groupId": "",
  "userId": "<userId>"
}
```

远程路径：

```text
POST https://apiucloud.bupt.edu.cn/ykt-site/work/submit
```

`attachmentIds` 是附件上传后得到的资源/附件 ID 数组。当前页面会先上传本地选择的文件，再把上传返回的 ID 放进 `attachmentIds` 提交。

#### 作业提交状态

```http
GET /ucloud/ykt-site/work/submit-view?assignmentId=<assignmentId>
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/ykt-site/work/submit-view?assignmentId=<assignmentId>
```

打开作业详情时会请求这个接口，完整响应写入调试日志。实测 `OPTIONS` 只返回允许的方法和空 body；业务数据来自 `GET`。参数必须是 `assignmentId`，单独使用 `assignmentld` 会返回缺少参数。

已提交作业返回上一次提交结果，示例：

```json
{
  "code": 200,
  "success": true,
  "data": {
    "attachmentIds": ["<attachmentId>"],
    "assignmentId": "<assignmentId>",
    "assignmentContent": "",
    "assignmentComment": "",
    "score": -1,
    "evaluation": "",
    "groupScore": 0,
    "assignmentScore": 0,
    "status": 2,
    "isOvertimeCommit": 1,
    "assignmentStatus": 0,
    "evaluateRule": "",
    "evaluationAverageScore": 0,
    "evaluationInfos": []
  },
  "msg": "操作成功"
}
```

未提交作业也会返回 `code: 200`，但 `data.assignmentId` 是 `-1`，`attachmentIds` 为空。

`submit-view.data.attachmentIds` 只是资源 ID。当前页面会继续调用 `/blade-source/resource/list/byId?resourceIds=<attachmentId>` 获取文件元数据，并把返回的附件放进作业详情附件列表；附件预览链接需要另接资源预览接口。

#### 附件上传

```http
POST /ucloud/blade-source/resource/upload/biz
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
Content-Type: multipart/form-data

file=<binary>
userId=<userId>
userld=<userId>
bizType=3
```

远程路径：

```text
POST https://apiucloud.bupt.edu.cn/blade-source/resource/upload/biz
```

返回示例：

```json
{
  "code": 200,
  "success": true,
  "data": "<attachmentId>",
  "msg": "操作成功"
}
```

`data` 就是提交作业时放入 `attachmentIds` 的 ID。当前实现会同时带 `userId` 和兼容字段 `userld`，用于对齐抓包里看到的字段名。

#### 课程资料树

```http
POST /ucloud/ykt-site/site-resource/tree/student?siteId=<courseId>&userId=<userId>
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
Content-Type: application/json

{}
```

远程路径：

```text
POST https://apiucloud.bupt.edu.cn/ykt-site/site-resource/tree/student?siteId=<courseId>&userId=<userId>
```

注意参数名是 `siteId` 和 `userId`。抓包里容易把 `I` 看成 `l`，写成 `siteld/userld` 会被后端当作缺少参数。

返回的资料树在 `data`。目录节点常见字段包括 `id`、`resourceName`、`resourceType`、`children`、`attachmentVOs`；附件文件信息在 `attachmentVOs[].resource`，常见字段包括 `name`、`ext`、`fileSize`、`fileSizeUnit`、`mimeType`、`url`。

外部链接附件的 `type` 为 `2`，`resource` 可以是空对象，标题和地址分别在 `siteResourceLink.title` 与 `siteResourceLink.link`。页面显示链接标题并在新标签页打开，不调用文件预览或下载接口。`recommendLearnTime` 为 `-1` 等非正数时不显示建议学习时长。

#### 待填问卷

```http
GET /ucloud/ykt-activity/survey/page/todo?level=1&current=1&size=9999&userId=<userId>
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/ykt-activity/survey/page/todo?level=1&current=1&size=9999&userId=<userId>
```

`level` 必填，`1` 是课堂级问卷，`2` 是平台级问卷，缺少时返回 400“缺少必要的请求参数: level”。不传 `siteId` 时返回本人所有课程待填的问卷，传 `siteId` 只返回单个课程的。

返回的问卷数组在 `data.records`，常用字段：`id`、`siteId`（课堂级为课程 ID）、`theme`（标题）、`description`、`startTime`、`endTime`（格式 `2026-11-15 00:00:00`）。只返回未填的问卷。

#### 问卷详情

```http
GET /ucloud/ykt-activity/survey/detail?id=<问卷 id>&current=1&size=999
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/ykt-activity/survey/detail?id=<问卷 id>&current=1&size=999
```

`data` 带问卷信息（`theme`、`description`、`style`：`1` 实名、`2` 匿名、`startTime`、`endTime`），题目分页放在 `data.questionPage.records`。官方页面每页 5 题，`size` 调大可以一次取完。

每道题常用字段：`id`、`type`（`1` 单选、`2` 多选、`3` 主观）、`sort`、`trunk`（题干，可能含 HTML）、`optionVOList`（选项，每项有 `id`、`opt`（选项字母）、`content`（已带 `A.` 前缀））。

#### 提交问卷

```http
POST /ucloud/ykt-activity/survey/submit-answer
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
Content-Type: application/json

[
  { "answer": "B", "type": 1, "questionId": "<题目 id>", "userId": "<userId>" },
  { "answer": "A,C,E", "type": 2, "questionId": "<题目 id>", "userId": "<userId>" },
  { "answer": "主观题文本", "type": 3, "questionId": "<题目 id>", "userId": "<userId>" }
]
```

远程路径：

```text
POST https://apiucloud.bupt.edu.cn/ykt-activity/survey/submit-answer
```

整份问卷一次提交，每题一条：单选填选项字母，多选用逗号拼接选项字母，主观题填文本（官方页面限 200 字）。官方页面要求全部作答后才能提交，提交后不能修改；失败时返回 `code: 400` 和 `msg`。格式取自官方作答页的代码，2026-10-30 已在本应用里用真实问卷提交成功。

#### 测验列表

```http
GET /ucloud/ykt-site/examination/list-stu?current=1&size=9999&status=-1&state=-1&siteId=<courseId>
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/ykt-site/examination/list-stu?current=1&size=9999&status=-1&state=-1&siteId=<courseId>
```

`siteId` 必填，缺少时返回 400，所以只能按课程逐个查。`statusSelf` 可省略，省略时返回该课程全部测验，常见取值有 `未提交`、`已评分`。

返回的测验数组在 `data.records`，常用字段：`id`、`title`、`startAt`、`endAt`、`statusSelf`、`score`（未评分为 `-1`）。记录里的 `siteId` 是 `-1`，课程要以查询时传的 `siteId` 为准。本项目不带 `statusSelf`，拉取全部测验：未提交的列入待办（已经结束的按 `endAt` 过滤掉），已提交的算已完成，打开后查看卷面。

#### 聚合待办（未使用）

```http
GET /ucloud/ykt-site/site/student/undone?userId=<userId>
Blade-Auth: <access_token>
Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0
Tenant-Id: 000000
```

远程路径：

```text
GET https://apiucloud.bupt.edu.cn/ykt-site/site/student/undone?userId=<userId>
```

官方首页的待办列表用的就是这个接口。返回 `data.siteNum`、`data.undoneNum` 和 `data.undoneList`，每条含 `activityId`、`activityName`、`type`（`2` 问卷、`3` 作业、`4` 测验）、`endTime`、`assignmentType`、`evaluationStatus`、`isOpenEvaluation`。

实测记录里没有课程信息：`siteId` 一律是 `-1`，`siteName` 只有问卷带课程名，作业为空字符串。作业已经由作业列表覆盖，问卷和测验分别用待填问卷、测验列表两个接口能拿到课程，所以本项目没有使用它。

#### 测验作答

接口取自官方答题页（`course.html#/answer`）的代码，2026-11-10 用可重复作答的真实测验（单选、多选、判断）走通了进入、逐题保存、交卷和查看成绩：

| 步骤 | 接口 | 说明 |
| --- | --- | --- |
| 测验概要 | `GET /ykt-site/examination/exam-info-stu?id=<测验 id>` | `duration`（分钟）、`isAllowRepet`、`submit`、`score`、`startAt`、`endAt`；不会开始计时 |
| 服务器时间 | `GET /ykt-site/common/clock` | `data.data` 为北京时间（如 `2026-11-10T16:26:30.112`），实测比本机快 5–7 秒且多次请求间有几秒抖动 |
| 进入试卷 | `POST /ykt-site/answersheet/enter-paper?examinationId=<测验 id>` | 返回 `examTime`（分钟）、`startAt`、`endAt` 和 `paperParts[].paperTrees[]`；题目在 `questionCombinationDTO`，`selfAnswer` 是已保存的答案，`rightAnswer` 一律为 `-1` |
| 保存单题 | `POST /ykt-site/answersheet/member-answers` | `{ examinationId, answerSheetList: [{ questiontId, values, resourceIds }] }`，每题单独保存，后一次覆盖前一次 |
| 检查漏答 | `GET /ykt-site/answersheet/query-no-submit?examinationId=<测验 id>` | 返回未保存答案的 `questionId` 列表 |
| 交卷 | `POST /ykt-site/answersheet/submit-exam?examinationId=<测验 id>&auto=false` | 超时自动交卷时 `auto=true`；客观题交卷后立即评分 |
| 查看卷面 | `GET /ykt-site/answersheet/have-read-paper-stu?examinationId=<测验 id>` | 结构同进入试卷，另有 `score`、`totalPoints` 和每题 `score` |

计时：第一次进入时 `startAt` 记为当前时间，作答中再次进入不会重新计时。已提交且允许重复作答的测验，进入即开始新的一次作答，`selfAnswer` 带上一次的答案。官方页面的剩余时间取 `startAt + examTime` 与 `endAt` 中较早者减去服务器时间。

`values` 的格式按题型 `questionType`：

| 题型 | `values` | 验证情况 |
| --- | --- | --- |
| `1` 单选、`2`/`3` 多选、`5` 判断 | 选中选项的 `id` 数组（判断题也有"正确/错误"两个选项） | 已验证 |
| `4` 填空 | 每空一段文本，按 `questionOptionsList`（为空时按 `questionAnswersList`）的条数 | 仅取自官方代码 |
| `6` 主观 | `[文本]`，附件先以 `bizType: 8` 上传，id 放进 `resourceIds` | 仅取自官方代码；本应用不支持附件 |

组合题的小题在 `paperTreeChilds`，每个小题单独保存，题干用大题的。官方页面不保存空答案。注意参数名是 `questiontId`，官方代码里就多一个 `t`。`values` 必须是数组，传字符串会返回 400。

#### 官方作答页面

问卷和测验都在应用内作答，官方地址只在遇到不支持的题型或需要上传附件时使用。地址与官方首页待办的跳转一致：

| 类型 | 地址 |
| --- | --- |
| 问卷 | `https://ucloud.bupt.edu.cn/uclass/index.html#/student/survey/participateSurvey_fullpage?id=<问卷 id>` |
| 测验 | `https://ucloud.bupt.edu.cn/uclass/course.html#/answer?id=<测验 id>` |

## curl 示例

下面示例只展示流程。不要把真实密码写进脚本仓库。

```bash
LOGIN_URL='https://auth.bupt.edu.cn/authserver/login?service=https%3A%2F%2Fucloud.bupt.edu.cn'
COOKIE=/tmp/ucloud-cas-cookie.txt
HTML=/tmp/ucloud-cas-login.html
HEADERS=/tmp/ucloud-cas-post.headers

USER='你的学号'
PASS='你的统一认证密码'

curl -sS -c "$COOKIE" -b "$COOKIE" "$LOGIN_URL" -o "$HTML"

EXECUTION=$(sed -n 's/.*name="execution" value="\([^"]*\)".*/\1/p' "$HTML" | head -n1)
TYPE=$(sed -n 's/.*name="type" value="\([^"]*\)".*/\1/p' "$HTML" | head -n1)
EVENT_ID=$(sed -n 's/.*name="_eventId" value="\([^"]*\)".*/\1/p' "$HTML" | head -n1)

curl -sS \
  -b "$COOKIE" \
  -c "$COOKIE" \
  -D "$HEADERS" \
  -o /tmp/ucloud-cas-post.html \
  -X POST "$LOGIN_URL" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "username=$USER" \
  --data-urlencode "password=$PASS" \
  --data-urlencode "type=${TYPE:-username_password}" \
  --data-urlencode "execution=$EXECUTION" \
  --data-urlencode "_eventId=${EVENT_ID:-submit}" \
  --data-urlencode "submit=LOGIN"

LOCATION=$(sed -n 's/^Location: //p' "$HEADERS" | tr -d '\r')
TICKET=$(printf '%s\n' "$LOCATION" | sed -n 's/.*[?&]ticket=\([^&]*\).*/\1/p')

curl -sS 'https://apiucloud.bupt.edu.cn/ykt-basics/oauth/token' \
  -X POST \
  -H 'Authorization: Basic cG9ydGFsOnBvcnRhbF9zZWNyZXQ=' \
  -H 'Tenant-Id: 000000' \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "ticket=$TICKET" \
  --data-urlencode 'grant_type=third'
```

拿到 `access_token` 后调用接口：

```bash
BLADE_AUTH='<access_token>'

curl -sS 'https://apiucloud.bupt.edu.cn/ykt-basics/info' \
  -H "Blade-Auth: $BLADE_AUTH" \
  -H 'Authorization: Basic c3dvcmQ6c3dvcmRfc2VjcmV0' \
  -H 'Tenant-Id: 000000'
```
