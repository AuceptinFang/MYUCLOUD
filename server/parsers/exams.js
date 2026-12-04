import { text } from './timetable.js'

const COLUMNS = {
  name: '课程名称', code: '课程编号', teacher: '授课教师', time: '考试时间', campus: '考场所在校区',
  location: '考试地点', seat: '座位号', ticket: '准考证号', method: '考试方式', platform: '考试平台',
}

// 考试安排页（/jsxsd/xsks/xsksap_list）默认列出本学期的期末考试，按表头取列。
// 「由教师自行安排」的考试没有日期，date/start/end 留空，time 保留原文。
export function parseExams(html) {
  const table = html.match(/<table\b[^>]*id=["']dataList["'][^>]*>([\s\S]*?)<\/table>/i)?.[1]
  if (!table) throw new Error('未找到考试安排，请重新登录教务系统后重试')
  const [header = [], ...rows] = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((row) => [...row[1].matchAll(/<t([hd])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map((cell) => text(cell[2])))
  const index = Object.fromEntries(Object.entries(COLUMNS).map(([key, label]) => [key, header.indexOf(label)]))
  if (index.name < 0 || index.time < 0) throw new Error('考试安排页面缺少课程或考试时间，暂未更新考试安排')
  // 没有考试时只有一行「未查询到数据」，列数对不上表头
  return rows.filter((cells) => cells.length === header.length && cells[index.name]).map((cells) => {
    const field = (key) => (index[key] < 0 ? '' : cells[index[key]])
    const time = field('time').match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\s*[~～]\s*(?:\d{4}-\d{2}-\d{2} )?(\d{2}:\d{2})$/)
    return {
      name: field('name'), code: field('code'), teacher: field('teacher'), time: field('time'),
      date: time?.[1] || '', start: time?.[2] || '', end: time?.[3] || '',
      campus: field('campus'), location: field('location'), seat: field('seat'), ticket: field('ticket'),
      method: field('method'), platform: field('platform'),
    }
  })
}
