import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBackend } from '../server/app.js'
import { parseExams } from '../server/parsers/exams.js'
import { parseTimetable } from '../server/parsers/timetable.js'
import { JwglSessionStore } from '../server/storage/jwgl-sessions.js'
import {
  currentTimetableWeek, groupTimetableCourses, mergeTimetableWeek, timetableExams, timetableWeekOf, validateTimetableCache,
} from '../src/utils/timetable.js'

const html = readFileSync(new URL('./fixtures/timetable.html', import.meta.url), 'utf8')
const examsHtml = readFileSync(new URL('./fixtures/exams.html', import.meta.url), 'utf8')

test('课表解析保留地点和节次，合并重复连堂课', () => {
  const week = parseTimetable(html)
  assert.equal(week.courses.length, 1)
  assert.equal(week.courses[0].name, '测试课程 & 实验')
  assert.equal(week.courses[0].location, '测试楼-101')
  assert.deepEqual([week.courses[0].day, week.courses[0].start, week.courses[0].end], [1, 1, 2])
  assert.equal(week.days.length, 7)
  // “今天”按北京时间算，和设备时区无关
  assert.equal(currentTimetableWeek([week], new Date('2026-09-07T00:00:00+08:00')), 1)
  assert.equal(currentTimetableWeek([week], new Date('2026-09-13T23:59:00+08:00')), 1)
  assert.equal(currentTimetableWeek([week], new Date('2026-09-14T00:00:00+08:00')), undefined)
  assert.equal(currentTimetableWeek([week], new Date('2026-09-06T16:30:00Z')), 1)
})

test('接受空课表和第0周，拒绝登录页和不完整课表', () => {
  const empty = html.replace(/<div class="table-class[\s\S]*?<\/div>/g, '').replace("dqzc = '1'", "dqzc = '0'")
  assert.equal(parseTimetable(empty).week, 0)
  assert.deepEqual(parseTimetable(empty).courses, [])
  assert.throws(() => parseTimetable('<input id="userAccount">'))
  assert.throws(() => parseTimetable(html.replace('1[01-02]节', '未知格式')))
  const cache = { version: 1, username: 'student', savedAt: new Date().toISOString(), weeks: [parseTimetable(empty)] }
  assert.equal(validateTimetableCache(cache), true)
  assert.equal(validateTimetableCache({ ...cache, weeks: [{}] }), false)
  assert.equal(validateTimetableCache(null), false)
})

test('考试周课表里混进的考试条目跳过，不让整周解析失败', () => {
  const exam = '<div class="table-class div-context day4 xqcolor2"><h4>测试课程 &amp; 实验</h4> <ul><li>考试时间:第1周 5[01-02]节</li><li>2026-09-11 08:00-09:35 </li> </ul><li>考试地点:测试楼-101 </li> </ul></div>'
  const week = parseTimetable(html.replace('<script>', `${exam}<script>`))
  assert.equal(week.courses.length, 1)
  assert.equal(week.courses[0].day, 1)
})

test('考试安排按表头读出时间地点，教师自行安排的没有日期', () => {
  const [scheduled, arranged] = parseExams(examsHtml)
  assert.deepEqual(
    [scheduled.name, scheduled.date, scheduled.start, scheduled.end, scheduled.location, scheduled.campus, scheduled.seat],
    ['测试课程 & 实验', '2027-01-04', '16:10', '18:10', '测试楼-101', '测试校区', '12'],
  )
  assert.deepEqual([arranged.name, arranged.time, arranged.date, arranged.start], ['自定考试课', '由教师自行安排', '', ''])
  const empty = examsHtml.replace(/<\/tr>\s*<tr>[\s\S]*<\/tr>/, '</tr><tr><td colspan="21">未查询到数据</td></tr>')
  assert.deepEqual(parseExams(empty), [])
  assert.throws(() => parseExams('<input id="userAccount">'))
})

test('考试放到对应那天，占满时间覆盖到的节次', () => {
  const times = ['08:00～08:45', '08:50～09:35', '09:50～10:35', '10:40～11:25', '11:30～12:15', '13:00～13:45', '13:50～14:35',
    '14:45～15:30', '15:40～16:25', '16:35～17:20', '17:25～18:10', '18:30～19:15']
  const week = {
    week: 19, date: '2027-01-06', periods: times.map((time, index) => ({ number: index + 1, time })),
  }
  const exam = { date: '2027-01-04', start: '16:10', end: '18:10', location: '测试楼-101', campus: '' }
  const placed = timetableExams([
    { ...exam, name: '下午考试' },
    { ...exam, name: '上午考试', date: '2027-01-06', start: '10:40', end: '12:40' },
    { ...exam, name: '下周考试', date: '2027-01-11' },
    { ...exam, name: '自行安排', date: '', start: '', end: '' },
  ], week)
  assert.deepEqual(placed.map((item) => [item.name, item.day, item.start, item.end]), [['下午考试', 1, 9, 11], ['上午考试', 3, 4, 5]])
  assert.equal(placed[0].exam.start, '16:10')
  const first = mergeTimetableWeek(null, 'student', parseTimetable(html)).weeks
  assert.equal(timetableWeekOf(first, '2026-09-13'), 1)
  assert.equal(timetableWeekOf(first, '2027-01-04'), 18)
})

test('考试安排接口读教务考试页，会话失效时返回 401', async (t) => {
  t.mock.method(console, 'log', () => {})
  const requested = []
  let page = examsHtml
  t.mock.method(globalThis, 'fetch', async (url) => { requested.push(String(url)); return new Response(page) })
  const sessions = new Map([['active', { cookies: 'JSESSIONID=test', expiresAt: Date.now() + 60000 }]])
  const app = createBackend({ getSessionStore: () => sessions })
  const request = () => app.request('/api/jwgl/exams', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 'active' }),
  })
  const response = await request()
  assert.equal(response.status, 200)
  assert.equal((await response.json()).exams[0].location, '测试楼-101')
  assert.equal(requested[0], 'https://jwgl.bupt.edu.cn/jsxsd/xsks/xsksap_list')
  page = '<input id="userAccount">'
  assert.equal((await request()).status, 401)
  assert.equal(sessions.has('active'), false)
})

test('重叠课程合并展示且不丢失课程', () => {
  const courses = [{ day: 1, start: 1, end: 2 }, { day: 1, start: 2, end: 3 }, { day: 1, start: 4, end: 5 }]
  const groups = groupTimetableCourses(courses, 1)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].end, 3)
  assert.equal(groups[0].courses.length, 2)
})

test('服务端凭证可在重启后恢复，支持过期和撤销', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jwgl-session-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'sessions.local')
  const store = new JwglSessionStore(file)
  store.set('token', { username: 'student', cookies: 'route=test; JSESSIONID=test', expiresAt: Date.now() + 60000 })
  assert.equal(new JwglSessionStore(file).get('token').username, 'student')
  // Windows uses ACLs and does not implement POSIX permission bits.
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  store.set('expired', { username: 'student', cookies: '', expiresAt: 1 })
  assert.equal(store.get('expired'), undefined)
  store.delete('token')
  assert.equal(new JwglSessionStore(file).get('token'), undefined)
})

test('同一登录凭证访问课表和评教，恢复和退出遵循相同接口', { timeout: 10000 }, async (t) => {
  t.mock.method(console, 'log', () => {})
  let expired = false
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    calls.push({ url, options })
    if (String(url).includes('xsdPerson.jsp')) return new Response(html)
    if (String(url).includes('xspj_find.do')) return new Response(expired ? '<input id="userAccount">' : '<html>暂无评教批次</html>')
    if (String(url).endsWith('LoginToXk')) return new Response('ok', { headers: { 'Set-Cookie': 'JSESSIONID=updated; Path=/' } })
    return new Response('ok', { headers: { 'Set-Cookie': 'route=test; Path=/' } })
  })
  const sessions = new Map()
  const app = createBackend({ getSessionStore: () => sessions })
  const request = async (path, body) => {
    const response = await app.request(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: response.status, ...await response.json() }
  }
  assert.equal((await request('/api/jwgl/timetable', {})).status, 401)
  const login = await request('/api/jwgl/login', { username: 'student', password: 'test-password' })
  assert.equal(login.status, 200)
  assert.equal(login.username, 'student')
  assert.ok(login.expiresAt > Date.now())
  const session = { sessionId: login.sessionId }
  assert.equal((await request('/api/jwgl/timetable', { ...session, week: 1 })).timetable.courses.length, 1)
  assert.equal((await request('/api/jwgl/timetable', { ...session, week: -1 })).status, 400)
  assert.equal((await request('/api/jwgl/timetable', { ...session, week: 0 })).status, 502)
  assert.equal((await request('/api/jwgl/courses', session)).success, true)
  assert.equal((await request('/api/jwgl/session', session)).username, 'student')
  const remote = calls.find(({ url }) => String(url).includes('xsdPerson.jsp'))
  assert.match(remote.options.headers.Cookie, /route=test/)
  assert.match(remote.options.headers.Cookie, /JSESSIONID=updated/)
  expired = true
  assert.equal((await request('/api/jwgl/courses', session)).status, 401)
  assert.equal((await request('/api/jwgl/session', session)).status, 401)
  assert.equal((await request('/api/jwgl/logout', session)).success, true)
  assert.equal((await request('/api/jwgl/timetable', session)).status, 401)
})
