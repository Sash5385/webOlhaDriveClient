import {
  ref, get, set, update, push, onValue, remove, increment, onDisconnect, runTransaction, query, orderByKey, limitToLast, serverTimestamp
} from 'firebase/database'
import { db, auth } from './config'
import { restoreRangeUpdates } from '../utils/slotRules'
import { track } from '../utils/analytics'
import { guardAction, dbHas } from '../utils/actionGuard'
import { kyivMs, kyivToday } from '../utils/date'
import { isBlockedByLunchOn } from '../utils/lunch'

// Чи є зв'язок із базою. Без нього запис «висів» би без відповіді, а потім створився б сам.
// Після згортання телефона з'єднання відновлюється за мить — тому трохи чекаємо.
let _connected = false
onValue(ref(db, '.info/connected'), s => { _connected = s.val() === true })
export const NO_CONNECTION = 'Немає зв’язку з інтернетом. Перевірте мережу й спробуйте ще раз.'
export async function waitConnected(ms = 6000) {
  for (let t = 0; !_connected && t < ms; t += 200) await new Promise(r => setTimeout(r, 200))
  return _connected
}

// в”Ђв”Ђв”Ђ ACCESS CONTROL в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
// Заблокований адміном учень не бачить явного повідомлення про блок —
// замість цього розклад виглядає повністю зайнятим, а приєднання до черги
// мовчки нічого не записує. Прапорець виставляється в getUserProfile()
// (викликається завжди тільки для поточного залогіненого користувача).
let _blocked = false
function maskSlotsIfBlocked(slotsObj) {
  if (!_blocked || !slotsObj) return slotsObj
  const out = {}
  Object.entries(slotsObj).forEach(([k, s]) => { out[k] = { ...s, available: false } })
  return out
}

// Місце тримається для запрошеного з черги (hold ставить сервер, діють правила БД): іншим показуємо
// його зайнятим — можна стати в чергу. Власне запрошення, що скінчилось, прибираємо.
function maskHeldSlots(slotsObj) {
  if (!slotsObj) return slotsObj
  const uid = auth.currentUser?.uid, now = Date.now(), out = {}
  const invited = slot => !!uid && slotsObj[slot]?.offeredTo?.[uid]?.until > now
  Object.entries(slotsObj).forEach(([k, s]) => {
    let v = s
    if (s?.adminBlocked && s.available !== false) v = { ...v, available: false } // закрито інструктором — ніколи не вільне
    if (uid && s?.offeredTo?.[uid] && !invited(k)) v = { ...v, offeredTo: { ...v.offeredTo, [uid]: null } }
    if (s?.hold?.until > now && s.available !== false && !invited(s.hold.slot)) v = { ...v, available: false }
    out[k] = v
  })
  return out
}
const maskSlots = slotsObj => maskSlotsIfBlocked(maskHeldSlots(slotsObj))

// в”Ђв”Ђв”Ђ USERS в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
export async function getUserProfile(uid) {
  const snap = await get(ref(db, `users/${uid}`))
  if (!snap.exists()) { _blocked = false; return null }
  const data = snap.val()
  _blocked = !!data.blocked
  // Вузол users/{uid} може існувати лише через markFirstLoginIfNew (firstLoginAt),
  // без завершеної анкети — це НЕ реєстрація, інакше повторний вхід (особливо
  // Google в один клік) пропускає анкету з іменем/телефоном.
  if (!data.profile) return null
  // Number: у старих картках знижка й ціна могли зберегтись текстом
  return { ...data.profile, isVip: data.isVip || false, discount: Number(data.discount) || 0, customPrice: Number(data.customPrice) || null, hoursOffset: data.hoursOffset || 0, noIntervalLimit: data.noIntervalLimit === true,
    maneuverCounts: data.maneuverCounts || {}, maneuverSuccessCounts: data.maneuverSuccessCounts || {}, badges: data.badges || {} }
}

export async function saveUserProfile(uid, profile) {
  await set(ref(db, `users/${uid}/profile`), {
    ...profile,
    updatedAt: Date.now()
  })
}

export async function updateUserProfile(uid, patch) {
  await update(ref(db, `users/${uid}/profile`), patch)
}

// Позначає перший вхід ще НЕ зареєстрованої людини (профіль ще не заповнено).
// Якщо профіль вже є — це не новий відвідувач, нічого не пишемо.
export async function markFirstLoginIfNew(uid) {
  const profileSnap = await get(ref(db, `users/${uid}/profile`))
  if (profileSnap.exists()) return
  await runTransaction(ref(db, `users/${uid}/firstLoginAt`), current => current === null ? Date.now() : current)
}

// в”Ђв”Ђв”Ђ TIMESLOTS в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
export async function getSlotsForDate(date) {
  // date Сѓ С„РѕСЂРјР°С‚С– YYYY-MM-DD
  const snap = await get(ref(db, `timeslots/${date}`))
  return maskSlots(snap.exists() ? snap.val() : {})
}

function classifyDay(slotsObj, date, { isVip = true, isPrivate = true, cutoffHours = 0 } = {}) {
  if (!slotsObj) return null
  const now = Date.now(), dayMs = kyivMs(date), startMs = key => dayMs + Number(key.slice(4, 6)) * 3600000 + Number(key.slice(6, 8)) * 60000
  // Рахуємо всі реальні слоти — і :00 (годинні від адміна), і :30
  // (напр. слот, що звільнився після скасування запису на пів години).
  // Раніше :30 ігнорувались повністю — і день із вільними :30-слотами
  // не підсвічувався ні зеленим, ні оранжевим.
  const slots = Object.entries(slotsObj).filter(([key, s]) => {
    // personal — час зайнятий особистою подією адміна, а не уроком; такий
    // слот не має рахуватись і "підсвічувати" день учню як зайнятий.
    if (!s || s.adminBlocked || s.personal) return false
    return /^slot\d{4}$/.test(key) && startMs(key) > now // години, що минули, день не підсвічують
  })
  if (slots.length === 0) return null
  // Вільне — лише те, на що цей учень справді може записатись
  const free  = slots.filter(([key, s]) => s.available !== false && (isVip || !s.vipOnly) && (isPrivate || !s.privateOnly)
    && startMs(key) >= now + cutoffHours * 3600000).length
  const taken = slots.filter(([, s]) => s.available === false).length
  // Колір за станом зайнятості: якщо жодного зайнятого слота — день повністю
  // вільний (зелений), навіть якщо це лише один слот. Жовтий — коли частина
  // дня вже зайнята/заброньована. Червоний — коли вільних слотів не лишилось.
  if (taken === 0 && free > 0) return 'free'
  if (free  === 0) return 'full'
  return 'partial'
}

// who = { isVip, isPrivate, cutoffHours } — дні, де вільні лише недоступні цьому учню місця, не показуємо як вільні
export function subscribeMonthAvailability(year, month, callback, who = {}) {
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`
  const r = ref(db, 'timeslots')
  const handler = onValue(r, snap => {
    const all = snap.val() || {}
    const result = {}
    Object.entries(all).forEach(([date, slotsObj]) => {
      if (date.startsWith(prefix)) result[date] = classifyDay(maskSlots(slotsObj), date, who)
    })
    callback(result)
  })
  return () => handler()
}

// Найближчі вільні слоти (для тизера на лендингу) — одноразова вибірка
// перших `limit` вільних слотів, починаючи з поточного моменту.
// Лише те, на що справді можна записатись: ті самі межі, що й у розкладі кабінету
// (мінімум годин до уроку, обід, на скільки днів відкрито календар).
export async function getUpcomingFreeSlots(limit = 6) {
  const [snap, setSnap] = await Promise.all([get(ref(db, 'timeslots')), get(ref(db, 'admin_settings'))])
  if (!snap.exists()) return []
  const all = snap.val()
  const settings = setSnap.val() || {}
  const todayYMD = kyivToday()
  const minStart = Date.now() + (Number(settings.bookCutoffHours) || 0) * 3600000
  const lastYMD = new Date(Date.parse(todayYMD) + (settings.calendarOpenDays ?? 30) * 86400000).toISOString().slice(0, 10)

  const result = []
  for (const date of Object.keys(all).filter(d => d >= todayYMD && d <= lastYMD).sort()) {
    const slotsObj = maskHeldSlots(all[date])
    if (!slotsObj) continue
    const times = Object.entries(slotsObj)
      .filter(([key, s]) => /^slot\d{4}$/.test(key) && s && s.available !== false && !s.adminBlocked && !s.vipOnly && !s.privateOnly && !s.personal)
      .filter(([key, s]) => kyivMs(date, Number(key.slice(4, 6)), Number(key.slice(6, 8))) > minStart
        && (s.lunchOverride || !isBlockedByLunchOn(settings, date, `${key.slice(4, 6)}:${key.slice(6, 8)}`)))
      .map(([key]) => `${key.slice(4, 6)}:${key.slice(6, 8)}`)
      .sort()
    for (const time of times) {
      result.push({ date, time })
      if (result.length >= limit) return result
    }
  }
  return result
}

export function subscribeSlotsForDate(date, callback) {
  const r = ref(db, `timeslots/${date}`)
  let timer = null
  const emit = raw => {
    clearTimeout(timer)
    callback(maskSlots(raw))
    // Коли чийсь резерв спливе — показати місце вільним без оновлення сторінки
    const now = Date.now()
    const ends = Object.values(raw).flatMap(s => [s?.hold?.until, ...Object.values(s?.offeredTo || {}).map(o => o?.until)]).filter(u => u > now)
    if (ends.length) timer = setTimeout(() => emit(raw), Math.min(Math.min(...ends) - now + 500, 864e5))
  }
  const handler = onValue(r, snap => emit(snap.exists() ? snap.val() : {}))
  return () => { clearTimeout(timer); handler() }
}

// в”Ђв”Ђв”Ђ BOOKINGS в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
export async function getMyBookings(uid) {
  const snap = await get(ref(db, `bookings/${uid}`))
  if (!snap.exists()) return []
  const data = snap.val()
  return Object.entries(data).map(([id, b]) => ({ id, ...b }))
}

export function subscribeMyBookings(uid, phone, callback) {
  const r1 = ref(db, `bookings/${uid}`)
  const sanitizedPhone = (phone || '').replace(/\D/g, '')
  const r2 = sanitizedPhone ? ref(db, `bookings_by_phone/${sanitizedPhone}`) : null

  let list1 = []
  let list2 = []

  const merge = () => {
    const seen = new Set()
    const merged = []
    for (const b of [...list1, ...list2]) {
      if (!seen.has(b.id)) { seen.add(b.id); merged.push(b) }
    }
    callback(merged)
  }

  const h1 = onValue(r1, snap => {
    list1 = snap.exists() ? Object.entries(snap.val()).map(([id, b]) => ({ id, ...b })) : []
    merge()
  })

  if (r2) {
    const h2 = onValue(r2, snap => {
      list2 = snap.exists() ? Object.entries(snap.val()).map(([id, b]) => ({ id, ...b })) : []
      merge()
    }, () => {}) // правила БД: читати можна лише bookings_by_phone власного номера — без помилки в консоль
    return () => { h1(); h2() }
  }

  return () => h1()
}

export async function createBooking(uid, booking) {
  if (_blocked) throw new Error('Не вдалося виконати запис, спробуйте пізніше')
  const r = push(ref(db, `bookings/${uid}`))
  const clean = Object.fromEntries(Object.entries(booking).filter(([,v]) => v !== undefined))
  await guardAction('запис на урок', set(r, {
    ...clean,
    id: r.key,
    status: 'pending',
    createdAt: Date.now()
  }), dbHas(`bookings/${uid}/${r.key}/status`, v => v === 'pending' || v === 'confirmed'))
  track('booking_created', { service: clean.serviceType || '', value: Number(clean.price) || 0, currency: 'UAH' })
  return r.key
}

export async function confirmAttendance(uid, bookingId) {
  await guardAction('підтвердження присутності', update(ref(db, `bookings/${uid}/${bookingId}`), { studentConfirmed: true }),
    dbHas(`bookings/${uid}/${bookingId}/studentConfirmed`, v => v === true))
}

export async function saveStudentNote(uid, bookingId, note) {
  await update(ref(db, `bookings/${uid}/${bookingId}`), { studentNote: note || null })
}

// Свіжий стан запису з бази (перед перенесенням: інструктор міг його вже скасувати чи посунути)
export async function getBooking(uid, bookingId) {
  return (await get(ref(db, `bookings/${uid}/${bookingId}`))).val()
}

export function cancelBooking(uid, bookingId, opts = {}) {
  return guardAction(opts.isReschedule ? 'перенос (скасування старого)' : 'скасування запису', cancelBookingRaw(uid, bookingId, opts),
    dbHas(`bookings/${uid}/${bookingId}/status`, v => v == null || v === 'cancelled'))
}
async function cancelBookingRaw(uid, bookingId, { isReschedule = false } = {}) {
  const snap = await get(ref(db, `bookings/${uid}/${bookingId}`))
  const booking = snap.val()
  if (!booking) return

  // Один атомарний update — щоб розрив з'єднання між "позначити скасованим"
  // і "звільнити слоти" не міг лишити тільки перший запис (слот застряг би зайнятим).
  const updates = {
    [`bookings/${uid}/${bookingId}/status`]: 'cancelled',
    [`bookings/${uid}/${bookingId}/cancelledAt`]: Date.now(),
    [`bookings/${uid}/${bookingId}/cancelledBy`]: isReschedule ? 'reschedule' : 'student',
  }

  // Відновити вільні слоти: лише ті, що існують у сітці дня.
  // phantom-вузли (створені тільки під запис) видаляємо, щоб не спавнились
  // випадкові вільні слоти поза розкладом.
  if (booking.date && booking.time) {
    const daySnap = await get(ref(db, `timeslots/${booking.date}`))
    const day = daySnap.val() || {}
    const [h, m] = booking.time.split(':').map(Number)
    const startMin = h * 60 + m
    const durMin = (booking.durationHours || 1) * 60
    // Єдині правила (utils/slotRules.js): phantom видаляємо, справжні слоти повертаємо,
    // відсутні не створюємо; усі документи всередині часу запису (крок може бути й 10 хв)
    Object.assign(updates, restoreRangeUpdates(day, `timeslots/${booking.date}/`, startMin, durMin))
  }
  try {
    await update(ref(db, '/'), updates)
  } catch (e) {
    // Слоти без власника (записи, створені до оновлення правил БД) учень звільнити не може —
    // правила відхиляють весь атомарний update. Тоді скасовуємо лише сам запис, а слоти
    // звільняє Cloud Function onBookingChanged (скасування учнем / перенесення).
    if (e?.code !== 'PERMISSION_DENIED' && !/permission_denied/i.test(String(e?.message))) throw e
    await update(ref(db, '/'), {
      [`bookings/${uid}/${bookingId}/status`]: 'cancelled',
      [`bookings/${uid}/${bookingId}/cancelledAt`]: updates[`bookings/${uid}/${bookingId}/cancelledAt`],
      [`bookings/${uid}/${bookingId}/cancelledBy`]: isReschedule ? 'reschedule' : 'student',
    })
  }
  track(isReschedule ? 'booking_rescheduled' : 'booking_cancelled', { service: booking.serviceType || '' })
}

// в”Ђв”Ђв”Ђ QUEUE (Р»РёСЃС‚ РѕС‡С–РєСѓРІР°РЅРЅСЏ) в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
export async function joinQueue(uid, date, time, studentType, durationHours = 1, name = '', phone = '') {
  if (_blocked) throw new Error('Не вдалося приєднатись до черги, спробуйте пізніше')
  const slotKey = `${date}_${time}`
  // Паралельно пишемо userQueue/{uid}/{slotKey} — легкий індекс, за яким
  // subscribeUserQueue() дізнається, в яких чергах бере участь цей uid,
  // без повного читання дерева queue (там ПІБ/телефони всіх інших).
  await guardAction('черга', update(ref(db, '/'), {
    [`queue/${slotKey}/entries/${uid}`]: {
      uid,
      studentType,
      durationHours,
      name,
      phone,
      addedAt: serverTimestamp(), // черга рахується за часом сервера, а не годинником телефона
      status: 'waiting'
    },
    [`userQueue/${uid}/${slotKey}`]: true,
  }), dbHas(`queue/${slotKey}/entries/${uid}/uid`, v => v === uid))
}

export async function claimReservedSlot(date, time, uid) {
  const slotKey = `${date}_${time}`
  const slotId = `slot${time.replace(':', '')}`
  const updates = {}
  updates[`queue/${slotKey}/entries/${uid}/status`] = 'booked'
  updates[`timeslots/${date}/${slotId}/offeredTo/${uid}`] = null
  updates[`timeslots/${date}/${slotId}/reservedFor`] = null
  updates[`timeslots/${date}/${slotId}/reservedUntil`] = null
  updates[`users/${uid}/queueOffers/${slotKey}`] = null // інакше банер «Підтвердити» лишався і створював другий урок
  await update(ref(db, '/'), updates)
}

// Учень записався або переніс урок на цей час — усі його пропозиції з черги всередині цього часу використано
export async function closeOffersInRange(uid, date, time, durationHours = 1) {
  const toMin = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0) }
  const from = toMin(time), to = from + durationHours * 60
  const offers = (await get(ref(db, `users/${uid}/queueOffers`))).val() || {}
  for (const slotKey of Object.keys(offers)) {
    const [d, t] = slotKey.split('_')
    if (d === date && toMin(t) >= from && toMin(t) < to) await claimReservedSlot(d, t, uid)
  }
}

export async function leaveQueue(uid, date, time) {
  const slotKey = `${date}_${time}`
  await guardAction('вихід з черги', update(ref(db, '/'), {
    [`queue/${slotKey}/entries/${uid}`]: null,
    [`userQueue/${uid}/${slotKey}`]: null,
    [`users/${uid}/queueOffers/${slotKey}`]: null, // інакше банер запрошення лишався й вів у помилку
  }), dbHas(`queue/${slotKey}/entries/${uid}`, v => v == null))
}

// Публічний агрегат черги БЕЗ ПІБ/телефонів: queue_counts/{date}/{time} = { n, at: [addedAt очікуючих] }.
// Його веде Cloud Function (syncQueueCount); чужі записи queue/*/entries правила БД учню не віддають.
export function subscribeQueueCounts(date, callback) {
  const r = ref(db, `queue_counts/${date}`)
  const handler = onValue(r, snap => callback(snap.val() || {}), () => callback({}))
  return () => handler()
}

// Власний запис учня в черзі на конкретний слот (читати дозволено лише свій uid).
export function subscribeMyQueueEntry(uid, date, time, callback) {
  const r = ref(db, `queue/${date}_${time}/entries/${uid}`)
  const handler = onValue(r, snap => callback(snap.val() || null), () => callback(null))
  return () => handler()
}

// в”Ђв”Ђв”Ђ HELPERS в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
// ─── REVIEWS ─────────────────────────────────────────────────────
// Booking позначається reviewed:true одразу після відправки відгуку,
// щоб один і той самий урок не пропонувалось оцінити повторно.
export async function submitReview(uid, booking, { rating, text, studentName }) {
  const r = push(ref(db, `reviews/${uid}`))
  await update(ref(db, '/'), {
    [`reviews/${uid}/${r.key}`]: {
      studentName,
      bookingId: booking.id,
      rating,
      text: text || '',
      createdAt: Date.now(),
      status: 'approved',
    },
    [`bookings/${uid}/${booking.id}/reviewed`]: true,
  })
  return r.key
}

// Публічні відгуки для лендінгу — читаються без авторизації (.read: true).
export function subscribeApprovedReviews(callback) {
  const r = ref(db, 'reviews')
  const handler = onValue(r, snap => {
    if (!snap.exists()) return callback([])
    const list = []
    snap.forEach(userSnap => {
      userSnap.forEach(reviewSnap => {
        const v = reviewSnap.val()
        if (v.status !== 'hidden') list.push({ id: reviewSnap.key, ...v })
      })
    })
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    callback(list)
  })
  return () => handler()
}

// Урок вважається таким, що відбувся, лише після його фактичного закінчення
// (дата+час старту+тривалість), а не одразу з початку дня — інакше урок,
// запланований на сьогодні пізніше, зараховувався б у "завершені" години
// відразу після півночі.
export function isBookingPast(b) {
  const [hh, mm] = (b.time || '00:00').split(':').map(Number)
  const durationHours = b.durationHours || (b.durMin ? b.durMin / 60 : 1)
  const endMs = kyivMs(b.date, hh, mm) + durationHours * 3600000
  return endMs < Date.now()
}

export function getConfirmedSchoolHours(bookings) {
  return bookings
    .filter(b => b.serviceType === 'school' && (b.status === 'confirmed' || b.status === 'completed') && isBookingPast(b))
    .reduce((sum, b) => sum + (b.durationHours || (b.durMin ? b.durMin / 60 : 1)), 0)
}

export function getCompletedHours(bookings) {
  return bookings
    .filter(b => b.status === 'confirmed' && isBookingPast(b))
    .reduce((sum, b) => sum + (b.durationHours || (b.durMin ? b.durMin / 60 : 1)), 0)
}

// ─── TIMESLOTS ───────────────────────────────────────────────────
// Атомарно займає слот через транзакцію. Повертає true якщо вдалось зайняти,
// false якщо слот уже зайнятий іншим учнем (анти-подвійне-бронювання).
export async function claimSlot(date, startTime) {
  if (_blocked) return false
  const uid = auth.currentUser?.uid
  if (!uid) return false
  const slotId = `slot${startTime.replace(':', '')}`
  const slotRef = ref(db, `timeslots/${date}/${slotId}`)
  const result = await runTransaction(slotRef, current => {
    if (current && current.available === false) {
      return undefined // abort transaction
    }
    // Документа не було (current === null) — він існує лише під цей запис: phantom,
    // щоб скасування видалило його, а не лишило окремим вільним слотом.
    return { ...(current || {}), ...(current ? {} : { phantom: true }), available: false, time: startTime, bookingStart: true, bookedBy: uid }
  })
  return result.committed
}

// Відкат claimSlot — коли злиття двох годинних слотів в один запис не вдалося
// завершити (другий слот перехопили), повертаємо перший назад у вільні.
export async function unclaimSlot(date, startTime) {
  const slotId = `slot${startTime.replace(':', '')}`
  await update(ref(db, `timeslots/${date}/${slotId}`), { available: true, bookingStart: null, bookedBy: null })
}

export async function markSlotsUnavailable(date, startTime, durationHours, intervalMin = 30) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Не вдалося виконати запис, спробуйте пізніше')
  const daySnap = await get(ref(db, `timeslots/${date}`))
  const day = daySnap.val() || {}
  const [h, m] = startTime.split(':').map(Number)
  const startMin = h * 60 + m
  const endMin = startMin + durationHours * 60
  const updates = {}
  for (let min = startMin; min < endMin; min += intervalMin) {
    const slotH = String(Math.floor(min / 60)).padStart(2, '0')
    const slotM = String(min % 60).padStart(2, '0')
    const slotId = `slot${slotH}${slotM}`
    // Вузол, якого нема в сітці дня, створюється лише під запис — phantom:
    // при скасуванні він видалиться, а не стане вільним слотом.
    if (!day[slotId]) updates[`timeslots/${date}/${slotId}/phantom`] = true
    updates[`timeslots/${date}/${slotId}/available`] = false
    updates[`timeslots/${date}/${slotId}/time`] = `${slotH}:${slotM}`
    // Явний прапорець реального старту бронювання — адмінка/клієнт показують
    // лише його, а не кожен проміжний блок (важливо, коли записи йдуть впритул).
    updates[`timeslots/${date}/${slotId}/bookingStart`] = min === startMin
    // Власник слота — правила БД дозволяють звільняти/змінювати зайнятий слот лише йому
    updates[`timeslots/${date}/${slotId}/bookedBy`] = uid
  }
  await update(ref(db, '/'), updates)
}

// Відкат markSlotsUnavailable — якщо запис не створився, повертаємо день як був:
// phantom-позиції видаляються, справжні слоти знову вільні (utils/slotRules.js).
export async function releaseSlotRange(date, startTime, durationHours) {
  const daySnap = await get(ref(db, `timeslots/${date}`))
  const [h, m] = startTime.split(':').map(Number)
  const upd = restoreRangeUpdates(daySnap.val() || {}, `timeslots/${date}/`, h * 60 + m, durationHours * 60)
  if (Object.keys(upd).length) await update(ref(db, '/'), upd)
}

// ─── VIEWING (live presence on slot) ─────────────────────────────
export async function setViewingSlot(date, time, uid) {
  const slotId = `slot${time.replace(':', '')}`
  const r = ref(db, `timeslots/${date}/${slotId}/viewing/${uid}`)
  await set(r, Date.now())
  onDisconnect(r).remove()
}

export async function clearViewingSlot(date, time, uid) {
  const slotId = `slot${time.replace(':', '')}`
  await remove(ref(db, `timeslots/${date}/${slotId}/viewing/${uid}`))
}

// ─── QUEUE OFFERS ────────────────────────────────────────────────
export function subscribeQueueOffers(uid, callback) {
  const r = ref(db, `users/${uid}/queueOffers`)
  const handler = onValue(r, snap => callback(snap.val() || {}))
  return () => handler()
}

export async function clearQueueOffer(uid, slotKey) {
  await remove(ref(db, `users/${uid}/queueOffers/${slotKey}`))
}

export async function claimQueueOffer(uid, slotKey, offer, profile) {
  const entrySnap = await get(ref(db, `queue/${slotKey}/entries/${uid}`))
  const entry = entrySnap.val()
  if (!entry) throw new Error('Queue entry not found')
  // Якщо запрошення прийшло від скасування конкретного уроку, offer.durationHours
  // несе його реальну тривалість — саме на неї треба бронювати, а не на власний
  // вибір учня при вступі в чергу (інакше 2-годинний урок звільниться, а
  // забронюється лише 1 год).
  const durationHours = offer.durationHours || entry.durationHours || 1
  // Пропозицію вже використано (запис із розкладу або з іншої вкладки) — другого уроку не створюємо
  const mine = (await get(ref(db, `bookings/${uid}`))).val() || {}
  const toMin = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0) }
  const from = toMin(offer.time), to = from + durationHours * 60
  if (entry.status === 'booked' || Object.values(mine).some(b => b?.date === offer.date && b.status !== 'cancelled'
    && toMin(b.time) < to && toMin(b.time) + (b.durationHours || 1) * 60 > from)) {
    await clearQueueOffer(uid, slotKey).catch(() => {})
    throw new Error('ви вже записані на цей час')
  }
  // Спершу займаємо час (правила БД не дають зайняти чужий) і лише потім створюємо запис:
  // запрошених може бути кілька, місце отримує перший.
  try {
    await markSlotsUnavailable(offer.date, offer.time, durationHours, 30)
  } catch (e) {
    throw /permission/i.test(`${e?.code} ${e?.message}`) ? new Error('це місце щойно зайняли') : e
  }
  try {
    await createBooking(uid, {
      date: offer.date,
      time: offer.time,
      serviceType: entry.studentType,
      durationHours,
      studentName: entry.name || profile?.name || '',
      phone: entry.phone || profile?.phone || '',
    })
  } catch (e) {
    await releaseSlotRange(offer.date, offer.time, durationHours).catch(() => {})
    throw e
  }
  await claimReservedSlot(offer.date, offer.time, uid)
  await clearQueueOffer(uid, slotKey)
}

// Замість повного читання дерева queue (там ПІБ/телефони всіх користувачів
// у всіх чергах — заборонено правилами RTDB) слухаємо легкий індекс
// userQueue/{uid} (список slotKey) і для кожного — власний запис у
// queue/{slotKey}/entries/{uid} (дозволено правилами).
export function subscribeUserQueue(uid, callback) {
  const indexRef = ref(db, `userQueue/${uid}`)
  const entryUnsubs = {}
  const entryData = {}

  const emit = () => {
    const slots = Object.values(entryData)
    slots.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date)
      return a.time.localeCompare(b.time)
    })
    callback(slots)
  }

  const indexHandler = onValue(indexRef, snap => {
    const slotKeys = Object.keys(snap.val() || {})
    Object.keys(entryUnsubs).forEach(slotKey => {
      if (slotKeys.includes(slotKey)) return
      entryUnsubs[slotKey]()
      delete entryUnsubs[slotKey]
      delete entryData[slotKey]
    })
    slotKeys.forEach(slotKey => {
      if (entryUnsubs[slotKey]) return
      const entryRef = ref(db, `queue/${slotKey}/entries/${uid}`)
      const entryHandler = onValue(entryRef, entrySnap => {
        const entry = entrySnap.val()
        if (!entry) {
          delete entryData[slotKey]
          emit()
          return
        }
        const parts = slotKey.split('_')
        const date = parts[0]
        const time = parts.slice(1).join('_')
        entryData[slotKey] = { slotKey, date, time, ...entry }
        emit()
      })
      entryUnsubs[slotKey] = () => entryHandler()
    })
    emit()
  })

  return () => {
    indexHandler()
    Object.values(entryUnsubs).forEach(unsub => unsub())
  }
}

export async function declineQueueOffer(uid, slotKey, date, time) {
  const slotId = `slot${time.replace(':', '')}`
  await update(ref(db, '/'), {
    [`queue/${slotKey}/entries/${uid}`]: null,
    [`userQueue/${uid}/${slotKey}`]: null,
    [`timeslots/${date}/${slotId}/offeredTo/${uid}`]: null,
    [`users/${uid}/queueOffers/${slotKey}`]: null,
  })
}

// ─── ADMIN SETTINGS ──────────────────────────────────────────────
export async function getAdminSettings() {
  const snap = await get(ref(db, 'admin_settings'))
  return snap.exists() ? snap.val() : {
    lunchEnabled: false, lunchStart: 12, lunchEnd: 13, workStart: 9, workEnd: 18, interval: 30,
    studentCanCancel: true, studentCanReschedule: true, minChangeHours: 24,
  }
}

export async function getAdminServices() {
  const snap = await get(ref(db, 'admin_data/services'))
  if (!snap.exists()) return []
  const val = snap.val()
  const arr = Array.isArray(val) ? val : Object.values(val)
  return arr.filter(s => s && s.active && !s.archived)
}

// ─── CHAT ────────────────────────────────────────────────────────
export function subscribeStudentChat(uid, callback) {
  const r = ref(db, `chats/${uid}`)
  // «Очистити чат» у учня лише ховає історію в себе (chatMeta/{uid}/studentClearedAt) —
  // видаляти повідомлення інструктора правила БД не дозволяють
  const rc = ref(db, `chatMeta/${uid}/studentClearedAt`)
  let data = {}
  let clearedAt = 0
  const emit = () => {
    const msgs = Object.entries(data)
      .map(([id, m]) => ({ ...m, id }))
      .filter(m => (m.ts || 0) > clearedAt)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0))
    callback(msgs)
  }
  const handler = onValue(r, snap => { data = snap.val() || {}; emit() })
  const hc = onValue(rc, snap => { clearedAt = Number(snap.val()) || 0; emit() }, () => {})
  return () => { handler(); hc() }
}

export async function sendStudentMessage(uid, text) {
  const time = new Date().toLocaleTimeString('uk', { hour: '2-digit', minute: '2-digit' })
  await push(ref(db, `chats/${uid}`), {
    from: 'student',
    text,
    time,
    ts: Date.now(),
  })
  await update(ref(db, `chatMeta/${uid}`), {
    unreadForAdmin: increment(1),
    lastMsg: text,
    lastTs: Date.now(),
  })
}

export async function markDirectChatRead(uid) {
  await set(ref(db, `chatMeta/${uid}/unreadForStudent`), 0)
}

export async function clearStudentChat(uid) {
  await update(ref(db, `chatMeta/${uid}`), { studentClearedAt: Date.now(), unreadForStudent: 0 })
}

export function subscribeDirectUnread(uid, callback) {
  const r = ref(db, `chatMeta/${uid}/unreadForStudent`)
  const handler = onValue(r, snap => callback(snap.val() || 0))
  return () => handler()
}

// ─── GENERAL CHAT ─────────────────────────────────────────────────
export function subscribeGeneralChat(callback) {
  // Лише останні 200 повідомлень (ключі push — за часом)
  const r = query(ref(db, 'chats/general'), orderByKey(), limitToLast(200))
  const handler = onValue(r, snap => {
    const data = snap.val() || {}
    const msgs = Object.entries(data)
      .map(([id, m]) => ({ ...m, id }))
      .sort((a, b) => (a.ts || 0) - (b.ts || 0))
    callback(msgs)
  })
  return () => handler()
}

export async function sendGeneralMessage(uid, name, text) {
  // заблокований учень у загальний чат не пише (правила БД теж відхилять) — помилка без пояснень, як і для запису
  if (_blocked) throw new Error('send_failed')
  const time = new Date().toLocaleTimeString('uk', { hour: '2-digit', minute: '2-digit' })
  await push(ref(db, 'chats/general'), {
    uid,
    name,
    from: 'student',
    text,
    time,
    ts: Date.now(),
  })
}

// ─── NOTIFICATIONS ────────────────────────────────────────────────
export function subscribeNotifications(uid, callback) {
  // Лише останні 100 (ключі push — за часом): старі сповіщення не вантажимо при кожному відкритті
  const r = query(ref(db, `notifications/${uid}`), orderByKey(), limitToLast(100))
  const handler = onValue(r, snap => {
    const data = snap.val() || {}
    const items = Object.entries(data)
      .map(([id, n]) => ({ ...n, id }))
      .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    callback(items)
  })
  return () => handler()
}

export function clearNotification(uid, notifId) {
  return remove(ref(db, `notifications/${uid}/${notifId}`))
}

export function clearAllNotifications(uid) {
  return remove(ref(db, `notifications/${uid}`))
}

// ─── РЕДАГУВАННЯ ПОВІДОМЛЕНЬ (до 24 год; відмітка editedAt) ───────
export async function editStudentMessage(uid, id, text) {
  await update(ref(db, `chats/${uid}/${id}`), { text, editedAt: Date.now() })
}

export async function editGeneralMessage(id, text) {
  await update(ref(db, `chats/general/${id}`), { text, editedAt: Date.now() })
}

// ─── ПІДПИСКА НА КАЛЕНДАР (.ics) ───
// Секретне посилання створює функція calendarLink (/api/calendar-link); reset — відкликати старе й видати нове.
// token — посилання вже видано; fetchedAt — коли календар телефону востаннє забирав уроки (пише функція)
export async function getCalendarState(uid) {
  try {
    const [t, f] = await Promise.all([get(ref(db, `users/${uid}/calToken`)), get(ref(db, `users/${uid}/calFetchedAt`))])
    return { token: t.exists() ? t.val() : null, fetchedAt: f.exists() ? f.val() : null }
  } catch { return { token: null, fetchedAt: null } }
}

export async function requestCalendarToken(reset = false) {
  const u = auth.currentUser
  if (!u) throw new Error('no-auth')
  const r = await guardAction('посилання на календар', fetch('/api/calendar-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
    body: JSON.stringify({ reset }),
  }))
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.token) throw new Error('calendar-link')
  return j.token
}
