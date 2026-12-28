// Облік відвідувань для адмінки («глазок» у Журналі): хто й коли заходив — учні й гості, хто грав у 3D-маршрути.
// Без імен, IP і відбитків: випадковий id пристрою (localStorage) + тип пристрою. Учні привʼязуються до свого uid.
// Читати visits може лише адмін (database.rules.json); старіші за 90 днів прибирає сервер.
import { auth } from '../firebase/config'

const KEY = 'od_visit'
const SESSION_GAP = 30 * 60 * 1000 // пауза понад 30 хв — новий захід
const WRITE_GAP = 60 * 1000 // частіше за раз на хвилину не пишемо

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null } catch { return null } }
const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)) } catch { /* приватний режим */ } }
const newId = () => 'v' + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => (b % 36).toString(36)).join('') + Date.now().toString(36)

export function deviceLabel(ua = navigator.userAgent) {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Інше'
  const br = /EdgA?\/|Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ''
  let pwa = false
  try { pwa = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true } catch { /* старий браузер */ }
  return [os, br, pwa ? 'застосунок' : ''].filter(Boolean).join(' · ')
}

// Боти й сервіси перевірки сайтів — не відвідувачі
const isBot = () => /bot|crawl|spider|slurp|lighthouse|headlesschrome|facebookexternalhit|preview/i.test(navigator.userAgent || '')

let lastWrite = 0
// Пишемо через сервер (/api/visit → recordVisit): він ставить свій час, перевіряє учня за токеном і обмежує спам.
// tr шлемо лише разом зі спробою тренажера
async function write(v, withTr) {
  lastWrite = Date.now()
  const body = { id: v.id, first: v.first, n: v.n, dev: deviceLabel().slice(0, 40) }
  if (withTr && v.tr) body.tr = { n: v.tr.n, ok: v.tr.ok, r: v.tr.r }
  try {
    const tok = auth.currentUser ? await auth.currentUser.getIdToken() : null
    await fetch('/api/visit', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) })
  } catch { /* без мережі — запишемо наступного разу */ }
}

function current(now) {
  const v = load()
  return v && typeof v.id === 'string' && /^v[a-z0-9]{12,24}$/.test(v.id) ? v : { id: newId(), first: now, last: 0, n: 0 }
}

// Захід у застосунок (відкрили, повернулись у вкладку). uid — якщо учень увійшов
export function touchVisit(uid) {
  if (isBot()) return
  const now = Date.now(), v = current(now)
  const fresh = now - (v.last || 0) > SESSION_GAP
  if (fresh) v.n = (v.n || 0) + 1
  const uidChanged = uid && v.uid !== uid
  if (uid) v.uid = uid // після виходу uid лишається: пристрій той самий
  v.last = now
  save(v)
  if (fresh || uidChanged || now - lastWrite > WRITE_GAP) write(v)
}

// Спроба в 3D-тренажері (і для гостей — у них результати більше ніде не зберігаються)
export function trainerVisit(run) {
  if (isBot()) return
  const now = Date.now(), v = current(now)
  const tr = v.tr || { n: 0, ok: 0 }
  v.tr = { n: tr.n + 1, ok: tr.ok + (run.passed ? 1 : 0), last: now, r: run.route }
  if (!v.n) v.n = 1
  v.last = now
  save(v)
  write(v, true)
}
