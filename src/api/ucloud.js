import { fetchBackend, readBackendPayload, responseErrorMessage } from './http.js'
import { STATIC_PREVIEW, PREVIEW_MESSAGE, backendUrl } from '../utils/runtime.js'
import { uploadWithProgress } from './upload.js'

export const TOKEN_KEY = 'mock-ucloud-blade-auth'
// 网页和 agent 的命令行工具都用它换新 token（见 ucloud-renewal.js）
export const REFRESH_TOKEN_KEY = 'mock-ucloud-refresh-token'
export const TOKEN_EXPIRES_KEY = 'mock-ucloud-token-expires-at'
export const DEFAULT_LOGIN_URL = '/api/login'
export const DEFAULT_DEBUG_URL = '/ucloud/ykt-basics/info'
export const BUSINESS_AUTH = 'Basic c3dvcmQ6c3dvcmRfc2VjcmV0'
export const TENANT_ID = '000000'
const OAUTH_AUTH = 'Basic cG9ydGFsOnBvcnRhbF9zZWNyZXQ='

const API_PATHS = {
  userInfo: '/ucloud/ykt-basics/info',
  oauthToken: '/ucloud/ykt-basics/oauth/token',
  courses: '/ucloud/ykt-site/site/list/student/current',
  assignments: '/ucloud/ykt-site/work/student/list',
  surveyTodo: '/ucloud/ykt-activity/survey/page/todo',
  surveyDetail: '/ucloud/ykt-activity/survey/detail',
  surveySubmit: '/ucloud/ykt-activity/survey/submit-answer',
  quizzes: '/ucloud/ykt-site/examination/list-stu',
  quizInfo: '/ucloud/ykt-site/examination/exam-info-stu',
  quizEnter: '/ucloud/ykt-site/answersheet/enter-paper',
  quizSaveAnswer: '/ucloud/ykt-site/answersheet/member-answers',
  quizUnsaved: '/ucloud/ykt-site/answersheet/query-no-submit',
  quizSubmit: '/ucloud/ykt-site/answersheet/submit-exam',
  quizResult: '/ucloud/ykt-site/answersheet/have-read-paper-stu',
  serverClock: '/ucloud/ykt-site/common/clock',
  assignmentDetail: '/ucloud/ykt-site/work/detail',
  assignmentSubmit: '/ucloud/ykt-site/work/submit',
  assignmentSubmitView: '/ucloud/ykt-site/work/submit-view',
  courseResources: '/ucloud/ykt-site/site-resource/tree/student',
  resourcesById: '/ucloud/blade-source/resource/list/byId',
  resourceUploadBiz: '/ucloud/blade-source/resource/upload/biz',
  resourcePreviewUrl: '/ucloud/blade-source/resource/preview-url',
}

export async function readResponse(response, options) {
  const { rawText, body } = await readBackendPayload(response, options)

  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    url: response.url,
    redirected: response.redirected,
    headers: Object.fromEntries(response.headers.entries()),
    rawText,
    body,
  }
}

export function businessHeaders(token, extra = {}) {
  return {
    Accept: 'application/json',
    'Blade-Auth': token,
    Authorization: BUSINESS_AUTH,
    'Tenant-Id': TENANT_ID,
    ...extra,
  }
}

export function assertUcloudOk(result, label) {
  if (!result.ok) {
    throw new Error(responseErrorMessage(result, result.body, label))
  }

  if (result.body?.success === false || (result.body?.code && result.body.code !== 200)) {
    throw new Error(responseErrorMessage(result, result.body, label))
  }
}

export async function loginWithCredentials({ loginUrl = DEFAULT_LOGIN_URL, username, password }) {
  const request = {
    url: loginUrl,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: {
      username,
      password,
    },
  }
  const response = await fetchBackend(loginUrl, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify(request.body),
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export function pickToken(body) {
  const candidates = [
    body?.token,
    body?.access_token,
    body?.accessToken,
    body?.data?.token,
    body?.data?.access_token,
    body?.data?.accessToken,
    body?.result?.token,
    body?.result?.access_token,
    body?.result?.accessToken,
    body?.tokenResponse?.body?.access_token,
    body?.tokenResponse?.body?.accessToken,
  ]

  return candidates.find((value) => typeof value === 'string' && value.length > 0) || ''
}

// 标准 OAuth refresh_token 授权，学校可能同时发回新的 refresh_token
export async function refreshBladeToken(refreshToken) {
  const response = await fetchBackend(API_PATHS.oauthToken, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: OAUTH_AUTH,
      'Tenant-Id': TENANT_ID,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  })

  return readResponse(response)
}

export function isTokenExpired(result) {
  return !!(result && (result.status === 401 || result.body?.code === 401))
}

export async function getUserInfo(token) {
  const request = {
    url: API_PATHS.userInfo,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export async function getStudentCourses(token, userId) {
  const params = new URLSearchParams({
    userId,
    siteRoleCode: '2',
    current: '1',
    size: '9999',
  })
  const request = {
    url: `${API_PATHS.courses}?${params}`,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export async function getAssignments(token, { current = 1, size = 100, siteId = '' } = {}) {
  const body = {
    current,
    size,
  }
  if (siteId) {
    body.siteId = siteId
  }

  const request = {
    url: API_PATHS.assignments,
    method: 'POST',
    headers: businessHeaders(token, { 'Content-Type': 'application/json' }),
    body,
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
    body: JSON.stringify(request.body),
  })

  return {
    request,
    result: await readResponse(response),
  }
}

// 待填问卷。level 必填：1 课堂级、2 平台级；不带 siteId 时返回本人所有课程的问卷
export async function getTodoSurveys(token, { userId, level }) {
  const params = new URLSearchParams({
    level: String(level),
    current: '1',
    size: '9999',
    userId,
  })
  const request = {
    url: `${API_PATHS.surveyTodo}?${params}`,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

// 问卷详情，题目在 data.questionPage.records；官方页面每页 5 题，这里一次取完
export async function getSurveyDetail(token, surveyId) {
  const params = new URLSearchParams({
    id: surveyId,
    current: '1',
    size: '999',
  })
  const request = {
    url: `${API_PATHS.surveyDetail}?${params}`,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

// 提交整份问卷的答案，格式见 buildSurveyAnswers；提交后不能修改
export async function submitSurveyAnswers(token, answers) {
  const request = {
    url: API_PATHS.surveySubmit,
    method: 'POST',
    headers: businessHeaders(token, { 'Content-Type': 'application/json' }),
    body: answers,
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
    body: JSON.stringify(request.body),
  })

  return {
    request,
    result: await readResponse(response),
  }
}

// 测验列表必须带 siteId，只能按课程逐个查；不带 statusSelf 时返回全部，记录里的 statusSelf 区分是否已提交
export async function getQuizzes(token, siteId) {
  const params = new URLSearchParams({
    current: '1',
    size: '9999',
    status: '-1',
    state: '-1',
    siteId,
  })
  const request = {
    url: `${API_PATHS.quizzes}?${params}`,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

async function quizCall(token, url, method = 'GET', body) {
  const request = {
    url,
    method,
    headers: businessHeaders(token, body ? { 'Content-Type': 'application/json' } : {}),
    ...(body ? { body } : {}),
  }
  const response = await fetchBackend(request.url, {
    method,
    headers: request.headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

  return {
    request,
    result: await readResponse(response),
  }
}

// 测验概要：时长（分钟）、是否允许重复作答、是否已提交、成绩；不会开始计时
export function getQuizInfo(token, quizId) {
  return quizCall(token, `${API_PATHS.quizInfo}?id=${encodeURIComponent(quizId)}`)
}

// 进入试卷，第一次进入时开始计时（data.startAt）；作答中再次进入不会重新计时，selfAnswer 是已保存的答案。
// 已提交且允许重复作答的测验，进入即开始新的一次作答。
export function enterQuizPaper(token, quizId) {
  return quizCall(token, `${API_PATHS.quizEnter}?examinationId=${encodeURIComponent(quizId)}`, 'POST')
}

// 每题单独保存，后一次覆盖前一次；参数名 questiontId 在官方接口里就多一个 t
export function saveQuizAnswer(token, quizId, questionId, values, resourceIds = []) {
  return quizCall(token, API_PATHS.quizSaveAnswer, 'POST', {
    examinationId: quizId,
    answerSheetList: [{ questiontId: questionId, values, resourceIds }],
  })
}

// 返回还没有保存过答案的题目 questionId 列表
export function getQuizUnsaved(token, quizId) {
  return quizCall(token, `${API_PATHS.quizUnsaved}?examinationId=${encodeURIComponent(quizId)}`)
}

// auto=true 表示时间到自动交卷
export function submitQuiz(token, quizId, auto = false) {
  const params = new URLSearchParams({ examinationId: quizId, auto: String(auto) })
  return quizCall(token, `${API_PATHS.quizSubmit}?${params}`, 'POST')
}

// 已提交测验的卷面：总分、每题得分和自己的答案；客观题交卷后立即评分
export function getQuizResult(token, quizId) {
  return quizCall(token, `${API_PATHS.quizResult}?examinationId=${encodeURIComponent(quizId)}`)
}

// 服务器时间（北京时间，data.data），倒计时以它为准
export function getServerClock(token) {
  return quizCall(token, API_PATHS.serverClock)
}

const UCLASS_URL = 'https://ucloud.bupt.edu.cn/uclass'

// 官方作答页地址，和官方首页待办的跳转一致：只在遇到不支持的题型或需要附件时使用
export function buildActivityUrl(item) {
  const id = encodeURIComponent(item?.activityId || '')
  if (!id) return ''
  if (item.kind === 'survey') return `${UCLASS_URL}/index.html#/student/survey/participateSurvey_fullpage?id=${id}`
  if (item.kind === 'quiz') return `${UCLASS_URL}/course.html#/answer?id=${id}`

  return ''
}

export async function getCourseResources(token, { siteId, userId }) {
  const params = new URLSearchParams({
    siteId,
    userId,
  })
  const request = {
    url: `${API_PATHS.courseResources}?${params}`,
    method: 'POST',
    headers: businessHeaders(token, { 'Content-Type': 'application/json' }),
    body: {},
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
    body: JSON.stringify(request.body),
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export async function getAssignmentDetail(token, assignmentId) {
  const params = new URLSearchParams({
    assignmentId,
  })
  const request = {
    url: `${API_PATHS.assignmentDetail}?${params}`,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export async function getResourcesById(token, resourceId) {
  const params = new URLSearchParams({
    resourceIds: resourceId,
  })
  const request = {
    url: `${API_PATHS.resourcesById}?${params}`,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export async function submitAssignment(token, payload) {
  const request = {
    url: API_PATHS.assignmentSubmit,
    method: 'POST',
    headers: businessHeaders(token, { 'Content-Type': 'application/json' }),
    body: payload,
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
    body: JSON.stringify(request.body),
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export async function getAssignmentSubmitView(token, assignmentId) {
  const params = new URLSearchParams({
    assignmentId,
  })
  const request = {
    url: `${API_PATHS.assignmentSubmitView}?${params}`,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export async function uploadBusinessResource(token, { file, userId, bizType = 3, onProgress, signal }) {
  if (STATIC_PREVIEW) throw new Error(PREVIEW_MESSAGE)
  const formData = new FormData()
  formData.append('file', file)
  formData.append('userId', String(userId))
  formData.append('userld', String(userId))
  formData.append('bizType', String(bizType))

  const request = {
    url: API_PATHS.resourceUploadBiz,
    method: 'POST',
    headers: businessHeaders(token),
    body: {
      file: {
        name: file.name,
        size: file.size,
        type: file.type,
        lastModified: file.lastModified,
      },
      userId: String(userId),
      userld: String(userId),
      bizType: String(bizType),
    },
  }
  const response = await uploadWithProgress(request.url, {
    headers: request.headers,
    body: formData,
    onProgress,
    signal,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export function pickPreviewData(body) {
  const data = body?.data ?? body
  if (!data || typeof data !== 'object') return { previewUrl: '', onlinePreview: '' }

  return {
    previewUrl: typeof data.previewUrl === 'string' ? data.previewUrl : '',
    onlinePreview: typeof data.onlinePreview === 'string' ? data.onlinePreview : '',
  }
}

export function isVideoResource({ previewUrl = '', ext = '', mimeType = '', name = '' } = {}) {
  if (/^video\//i.test(mimeType)) return true

  const videoExtension = /\.(mp4|m4v|webm|ogv|ogg|mov|avi|mkv|wmv|flv|mpeg|mpg|3gp)$/i
  return videoExtension.test(`.${String(ext).replace(/^\./, '')}`)
    || videoExtension.test(name)
    || videoExtension.test(previewUrl.split(/[?#]/, 1)[0])
}

// 保留路径和查询参数，由配置的后端代理设置来源头。
export function buildFileUrl(url = '') {
  return backendUrl(url.replace(/^https?:\/\/fileucloud\.bupt\.edu\.cn(?=\/)/i, '/file'))
}

// 把后端返回的 onlinePreview / previewUrl 拼成本站可直开的预览地址。
// onlinePreview 形如 https://ucloud.bupt.edu.cn/office/?ssl=1&n=1&bclr=000&furl=
// 经后端 /office 代理转发，绕开 course.html 的强制登录与跨域。
export function buildPreviewUrl({ previewUrl, onlinePreview } = {}) {
  if (!previewUrl) return ''

  const base = (
    onlinePreview || 'https://ucloud.bupt.edu.cn/office/?ssl=1&n=1&bclr=000&furl='
  ).replace('https://ucloud.bupt.edu.cn', '')

  return backendUrl(`${base}${encodeURIComponent(previewUrl)}`)
}

export async function getResourcePreviewUrl(token, resourceId) {
  const params = new URLSearchParams({ resourceId })
  const request = {
    url: `${API_PATHS.resourcePreviewUrl}?${params}`,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response),
  }
}

export async function sendDebugRequest(token, url) {
  const request = {
    url,
    method: 'GET',
    headers: businessHeaders(token),
  }
  const response = await fetchBackend(request.url, {
    method: request.method,
    headers: request.headers,
  })

  return {
    request,
    result: await readResponse(response, { allowText: true }),
  }
}
