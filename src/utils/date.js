const MONTHS_UA = [
  'Січень','Лютий','Березень','Квітень','Травень','Червень',
  'Липень','Серпень','Вересень','Жовтень','Листопад','Грудень'
]
const MONTHS_UA_SHORT = ['Січ','Лют','Бер','Кві','Тра','Чер','Лип','Сер','Вер','Жов','Лис','Гру']
const DAYS_UA = ['Нд','Пн','Вт','Ср','Чт','Пт','Сб']

export function formatDateYMD(date) {
  const d = new Date(date)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

export function parseYMD(ymd) {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function getMonthName(monthIndex) {
  return MONTHS_UA[monthIndex]
}

export function getMonthShort(monthIndex) {
  return MONTHS_UA_SHORT[monthIndex]
}

export function getDayName(dayIndex) {
  return DAYS_UA[dayIndex]
}

const MONTHS_UA_GEN = [
  'січня','лютого','березня','квітня','травня','червня',
  'липня','серпня','вересня','жовтня','листопада','грудня'
]

// «Сб, 12 грудня»
export function formatDateLabel(date) {
  const d = new Date(date)
  return `${DAYS_UA[d.getDay()]}, ${d.getDate()} ${MONTHS_UA_GEN[d.getMonth()]}`
}

export function getMonthGrid(year, month) {
  // Повертає масив днів для відображення в календарі.
  // Сітка завжди починається з понеділка.
  const first = new Date(year, month, 1)
  const last = new Date(year, month + 1, 0)
  const days = []

  // Скільки пустих клітинок перед першим (Пн=1, Нд=0 → треба зсунути)
  const startWeekday = (first.getDay() + 6) % 7  // 0=Пн
  for (let i = 0; i < startWeekday; i++) days.push(null)

  for (let d = 1; d <= last.getDate(); d++) {
    days.push(new Date(year, month, d))
  }
  return days
}

export function isSameDay(a, b) {
  if (!a || !b) return false
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate()
}

// Сьогоднішня дата за Києвом (РРРР-ММ-ДД) — незалежно від поясу телефона
export const kyivToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

export function isPast(date) {
  const today = new Date()
  today.setHours(0,0,0,0)
  const d = new Date(date)
  d.setHours(0,0,0,0)
  return d < today
}

// Момент (мс) «дата + година:хвилина» за київським часом — незалежно від поясу телефона.
// Учень за кордоном чи з неправильним поясом інакше бачив би час уроку зі зсувом.
const KYIV_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
function kyivOffsetMs(ms) {
  const p = Object.fromEntries(KYIV_FMT.formatToParts(new Date(ms)).map(x => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000
}
export function kyivMs(ymd, h = 0, m = 0) {
  const [y, mo, d] = ymd.split('-').map(Number)
  const wall = Date.UTC(y, mo - 1, d, h || 0, m || 0)
  const t = wall - kyivOffsetMs(wall)
  return wall - kyivOffsetMs(t) // друга ітерація — точність біля переходу на літній/зимовий час
}
