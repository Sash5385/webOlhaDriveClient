// E2E учня (Chromium iPhone + емулятор RTDB, Auth мокається): запис, скасування, перенесення, черга.
// Запускається з run.cjs всередині `firebase emulators:exec`.
const { spawn } = require('child_process')
const path = require('path')
const L = require('./lib.cjs')

const PORT = 4174
const URL = `http://localhost:${PORT}`
const fail = []
const check = (ok, msg) => { console.log((ok ? '  ✓ ' : '  ✗ ') + msg); if (!ok) fail.push(msg) }
const noise = /TUNNEL|reCAPTCHA|Failed to load resource|ServiceWorker|google/i

async function waitFor(url, ms = 20000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { try { if ((await fetch(url)).ok) return } catch { /* ще не піднявся */ } await new Promise(r => setTimeout(r, 300)) }
  throw new Error('preview не піднявся')
}

// withBanner=false — банер «Встановіть застосунок» вимкнено (не заважає кліках у списку записів)
async function newPage(browser, errs, { withBanner = false, tz } = {}) {
  const p = await browser.newPage({ ...L.devices['iPhone 15 Pro Max'], ...(tz && { timezoneId: tz }) })
  await L.mockAuth(p)
  if (!withBanner) await p.addInitScript(() => localStorage.setItem('pwa_install_offered', '1'))
  p.on('pageerror', e => { if (!noise.test(e.message)) errs.push('pageerror: ' + e.message) })
  p.on('console', m => { if (m.type() === 'error' && !noise.test(m.text())) errs.push('console: ' + m.text().slice(0, 200)) })
  return p
}
async function login(p) {
  await p.goto(URL + '/auth')
  await p.getByText('✉️ Email').click()
  await p.locator('input[type=email]').fill(L.EMAIL)
  await p.locator('input[type=password]').fill('secret1')
  await p.getByText('Увійти →').click()
  await p.waitForURL(/cabinet/, { timeout: 15000 })
}
// Гортає календар вперед, поки не зʼявиться день (якщо «+2/+3 дні» вже в наступному місяці)
// Чекати завершення CSS-анімацій (виїзд шторок/банера) замість фіксованих пауз
async function settle(p) {
  await p.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity), null, { timeout: 5000 }).catch(() => {})
}
async function pickDay(p, testid) {
  // спершу дочекатися календаря, інакше на повільному рендері гортаємо зайве
  await p.locator(`[data-testid^="${testid.replace(/\d{4}-\d{2}-\d{2}$/, '')}"]`).first().waitFor({ timeout: 10000 })
  for (let i = 0; i < 2 && !(await p.getByTestId(testid).count()); i++) await p.locator('.cal-nav-btn').last().click()
  await p.getByTestId(testid).click()
}
const openBookings = async p => { await p.locator('.botnav-btn', { hasText: 'Записи' }).click(); await p.waitForSelector('.booking-card', { timeout: 10000 }) }
const consoleClean = errs => check(errs.length === 0, 'немає помилок у консолі' + (errs.length ? ': ' + errs.join(' | ') : ''))
// Плюс автоперевірка дій (utils/actionGuard.js): дочекатися її перевірок і переконатися, що звичайні сценарії
// не дають ні «мертвих кліків», ні «Виникла помилка»
async function noErrors(errs, p) {
  consoleClean(errs)
  if (!p) return
  await p.waitForFunction(() => !window.__actionGuardPending, null, { timeout: 15000 }).catch(() => {})
  const log = await p.evaluate(() => window.__actionGuardLog || []).catch(() => [])
  check(log.length === 0, 'автоперевірка дій: без тривог' + (log.length ? ': ' + log.map(x => `${x.kind} ${x.text}`).join(' | ') : ''))
}

const scenarios = {
  async 'відвідування: гість, 3D-тренажер і вхід — один пристрій, шле на сервер'(browser) {
    // withBanner: службовий скрипт тесту пише localStorage і в чужому кадрі входу Firebase — там це помилка доступу
    await L.seed(); const errs = [], p = await newPage(browser, errs, { withBanner: true }), sent = []
    await p.route('**/api/visit', (r) => { sent.push({ b: JSON.parse(r.request().postData() || '{}'), auth: !!r.request().headers().authorization }); r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }) })
    await p.goto(URL + '/'); await p.waitForTimeout(2500)
    check(sent.length === 1 && /^v[a-z0-9]{12,24}$/.test(sent[0].b.id) && sent[0].b.n === 1 && !sent[0].auth && /iPhone/.test(sent[0].b.dev) && !sent[0].b.tr, `гість: ${JSON.stringify(sent)}`)
    await p.goto(URL + '/trainer'); check(await p.waitForURL(/\/3d$/, { timeout: 8000 }).then(() => true, () => false), 'старе /trainer веде на /3d'); await p.frameLocator('iframe[title="3D-тренажер маршрутів"]').locator('body').waitFor({ timeout: 15000 })
    await p.frames().find(f => f.url().includes('/trainer/')).evaluate(() => parent.postMessage({ type: 'route-trainer-result', v: 1, route: 4, mode: 'exam', passed: true, time: 200, faults: [] }, location.origin))
    await p.waitForTimeout(1500); const t = sent.find((x) => x.b.tr)
    check(t && t.b.id === sent[0].b.id && t.b.tr.n === 1 && t.b.tr.ok === 1 && t.b.tr.r === 4, `3D гостя: ${JSON.stringify(t)}`)
    check(!(await L.read(`users/${L.UID}/trainerRuns`)), 'спроба гостя не пишеться в чужий акаунт')
    check(!(await L.read('visits')), 'напряму в базу клієнт не пише')
    const before = sent.length
    await login(p); await p.waitForTimeout(2000); const after = sent.slice(before)
    check(after.length >= 1 && after.every((x) => x.b.id === sent[0].b.id) && after.some((x) => x.auth), 'після входу — той самий пристрій, з токеном учня')
    await noErrors(errs, p); await p.close()
  },
  async 'правила БД діють'() {
    const day = await L.seed(); await L.seedTakenByOther(day, '14:00')
    await L.put('bookings/other-student/x1', { id: 'x1', date: day, time: '14:00', status: 'pending' })
    check(await L.readAsStudent(`bookings/${L.UID}`) === 200, 'учень читає власні записи')
    check(await L.readAsStudent('bookings/other-student') === 401, 'чужі записи учню недоступні')
    check(await L.readAsStudent('users') === 401, 'список усіх користувачів недоступний')
  },
  async 'запис на урок'(browser) {
    const day = await L.seed(); const errs = []
    const p = await newPage(browser, errs, { withBanner: true })
    await login(p)
    check(/cabinet/.test(p.url()), 'після входу відкрито кабінет')
    await pickDay(p, `day-${day}`)
    await p.getByTestId('slot-10:00').click()
    await p.getByText('Встановіть застосунок').waitFor({ timeout: 8000 }) // банер з'являється із затримкою
    await settle(p)
    // Регрес: банер не повинен перекривати кнопку запису
    const covered = await p.evaluate(() => {
      const btn = document.querySelector('[data-testid=book-confirm]'); const r = btn.getBoundingClientRect()
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return !(top === btn || btn.contains(top))
    })
    check(!covered, 'кнопку «Записатись» не перекриває банер/навбар')
    await p.getByTestId('book-confirm').click({ timeout: 5000 })
    await p.waitForSelector('[data-testid=success-close]', { timeout: 10000 })
    check(await p.getByTestId('cal-hint').isVisible(), 'після запису — підказка «Додати уроки в календар»')
    const list = Object.values((await L.read(`bookings/${L.UID}`)) || {})
    check(list.length === 1, 'у базі створено рівно 1 запис')
    const b = list[0] || {}
    check(b.date === day && b.time === '10:00', `запис на ${day} 10:00`)
    check(b.status === 'pending' && b.price === 600, 'статус pending, ціна 600')
    check(b.studentName === 'Тест Учень', 'імʼя учня з профілю')
    const slot = await L.read(`timeslots/${day}/slot1000`)
    check(slot && slot.available === false && slot.bookedBy === L.UID, 'слот 10:00 зайнято цим учнем')
    check((await L.read(`timeslots/${day}/slot1100`)).available === true, 'сусідній слот 11:00 лишився вільним')
    await noErrors(errs, p); await p.close()
  },

  async 'посилання на VIP або вже зайнятий час не дає записатись'(browser) {
    const day = await L.seed(); const errs = []
    await L.put(`timeslots/${day}/slot1500`, { time: '15:00', available: true, vipOnly: true })
    const p = await newPage(browser, errs)
    await login(p)
    for (const [time, ok] of [['15:00', false], ['16:45', false], ['10:00', true]]) {
      await p.goto(URL + `/cabinet?date=${day}&time=${time}`); await p.waitForTimeout(2500)
      check((await p.getByTestId('book-confirm').count() > 0) === ok, `${time}: ${ok ? 'час із посилання обрано' : 'кнопки запису немає'}`)
    }
    await noErrors(errs, p); await p.close()
  },
  async 'перенесення: лише в межах горизонту запису'(browser) {
    const day = await L.seed(); const id = await L.seedBooking(day, '10:00'); const errs = []
    await L.put('admin_settings/calendarOpenDays', 3); await L.put('admin_settings/schoolCalendarOpenDays', 3)
    const p = await newPage(browser, errs)
    await login(p); await openBookings(p)
    await p.getByTestId(`booking-${id}`).getByTestId('reschedule-btn').click()
    const far = L.dayPlus(5)
    await p.locator('[data-testid^="rs-day-"]').first().waitFor()
    if (!(await p.getByTestId(`rs-day-${far}`).count())) await p.locator('.cal-nav-btn').last().click()
    // Горизонт приходить із бази вже після відкриття вікна — чекаємо на нього, а не на стандартні 30 днів
    for (let i = 0; i < 25 && !(await p.getByTestId(`rs-day-${far}`).isDisabled()); i++) await p.waitForTimeout(200)
    check(await p.getByTestId(`rs-day-${far}`).isDisabled(), 'день за горизонтом недоступний')
    await noErrors(errs, p); await p.close()
  },
  async 'телефон в іншому поясі: час уроку — київський'(browser) {
    // Урок через 20 год за Києвом: при minChangeHours=24 скасувати вже не можна.
    // У Нью-Йорку (−7 год) за поясом телефона вийшло б 27 год — кнопка помилково активна.
    await L.seed(); await L.put('admin_settings/minChangeHours', 24)
    const t = new Date(Date.now() + 20 * 3600e3)
    const date = t.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' }), time = t.toLocaleTimeString('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit' }) + ':00'
    const id = await L.seedBooking(date, time, 'bk-tz'); const errs = []
    const p = await newPage(browser, errs, { tz: 'America/New_York' })
    await login(p); await openBookings(p)
    check(await p.getByTestId(`booking-${id}`).getByTestId('cancel-btn').isDisabled(), 'кнопка «Скасувати» неактивна (до уроку < 24 год за Києвом)')
    await noErrors(errs, p); await p.close()
  },

  async 'скасування запису'(browser) {
    const day = await L.seed(); const id = await L.seedBooking(day, '10:00'); const errs = []
    const p = await newPage(browser, errs)
    await login(p); await openBookings(p)
    const card = p.getByTestId(`booking-${id}`)
    await card.getByTestId('cancel-btn').click()          // перший клік — запит підтвердження
    check((await L.read(`bookings/${L.UID}/${id}/status`)) === 'pending', 'до підтвердження запис не скасовано')
    await card.getByTestId('cancel-yes').click()
    const b = (await L.waitDb(`bookings/${L.UID}/${id}`, v => v && v.status === 'cancelled')) || {}
    check(b.status === 'cancelled' && b.cancelledBy === 'student', 'статус cancelled, cancelledBy=student')
    const slot = await L.read(`timeslots/${day}/slot1000`)
    check(slot && slot.available === true && !slot.bookedBy, 'слот 10:00 знову вільний')
    await noErrors(errs, p); await p.close()
  },

  async 'підтвердження присутності'(browser) {
    await L.seed()
    const near = await L.seedBooking(L.dayPlus(1), '10:00', 'bk-near') // до уроку < 48 год — кнопка є
    const far = await L.seedBooking(L.dayPlus(3), '10:00', 'bk-far')   // > 48 год — кнопки ще немає
    const errs = []
    const p = await newPage(browser, errs)
    await login(p); await openBookings(p)
    check(await p.getByTestId(`confirm-${far}`).count() === 0, 'на урок через >48 год кнопки підтвердження ще немає')
    await p.getByTestId(`confirm-${near}`).click()
    check((await L.waitDb(`bookings/${L.UID}/${near}/studentConfirmed`, v => v === true)) === true, 'у базі studentConfirmed=true')
    await p.getByTestId(`booking-${near}`).getByText('Ви підтвердили присутність').waitFor({ timeout: 5000 })
    check(await p.getByTestId(`confirm-${near}`).count() === 0, 'кнопка зникла, на картці «Ви підтвердили присутність»')
    check((await L.read(`bookings/${L.UID}/${near}/status`)) === 'pending', 'статус запису не змінився')
    await noErrors(errs, p); await p.close()
  },

  async 'скасований інструктором майбутній урок видно; чат гасить лічильник; вихід знімає пуш'(browser) {
    const day = await L.seed(); const id = await L.seedBooking(day, '10:00'); const errs = []
    await L.put(`bookings/${L.UID}/${id}/status`, 'cancelled'); await L.put(`bookings/${L.UID}/${id}/cancelledBy`, 'admin')
    const p = await newPage(browser, errs)
    await login(p); await openBookings(p)
    check(await p.getByTestId(`booking-${id}`).isVisible(), 'картка скасованого уроку на місці')
    await p.locator('.botnav-btn', { hasText: 'Чат' }).click(); await p.waitForTimeout(1200)
    await L.put(`chatMeta/${L.UID}/unreadForStudent`, 2) // повідомлення прийшло у вже відкритий чат
    check((await L.waitDb(`chatMeta/${L.UID}/unreadForStudent`, v => v === 0)) === 0, 'лічильник чату погас')
    const dev = await p.evaluate(() => { let i = localStorage.getItem('id4_device_id'); if (!i) { i = 'dtest'; localStorage.setItem('id4_device_id', i) } return i })
    await L.put(`studentTokens/${L.UID}/${dev}`, 'tok'); await L.put(`users/${L.UID}/fcmTokens/${dev}`, 'tok')
    consoleClean(errs)
    p.on('dialog', d => d.accept())
    await p.goto(URL + '/cabinet/profile'); await p.getByLabel('Вийти з акаунту').click()
    await p.waitForURL(u => !/cabinet/.test(u.pathname), { timeout: 10000 })
    check(!(await L.read(`studentTokens/${L.UID}/${dev}`)) && !(await L.read(`users/${L.UID}/fcmTokens/${dev}`)), 'токен сповіщень видалено')
    await p.close()
  },

  async 'перенесення запису'(browser) {
    const day = await L.seed(); const day2 = L.dayPlus(3); const id = await L.seedBooking(day, '10:00'); const errs = []
    await L.put(`bookings/${L.UID}/${id}/studentNote`, 'біля метро')
    const p = await newPage(browser, errs, { withBanner: true }) // з банером встановлення — як у нового користувача iPhone
    await login(p); await openBookings(p)
    await p.getByTestId(`booking-${id}`).getByTestId('reschedule-btn').click()
    check(/Крок 1 з 3/.test(await p.getByTestId('rs-step').innerText()), 'майстер: крок 1 — день')
    check(await p.getByTestId('reschedule-confirm').count() === 0, 'кнопки «Перенести» ще немає')
    await pickDay(p, `rs-day-${day2}`)
    check(/Крок 2 з 3/.test(await p.getByTestId('rs-step').innerText()), 'після вибору дня — крок 2 (час)')
    await p.getByTestId('rs-slot-14:00').click()
    const sum = await p.getByTestId('rs-summary').innerText()
    check(/Крок 3 з 3/.test(await p.getByTestId('rs-step').innerText()) && /Було/.test(sum) && /Стане/.test(sum) && sum.includes('10:00') && sum.includes('14:00') && /600 ₴/.test(sum),
      'крок 3: підсумок «було 10:00 → стане 14:00», ціна 600 ₴')
    await p.getByTestId('rs-back').click()
    check(/Крок 2 з 3/.test(await p.getByTestId('rs-step').innerText()), '«Назад» повертає до вибору часу')
    await p.getByTestId('rs-slot-14:00').click()
    await p.getByTestId('reschedule-confirm').click()
    await p.waitForSelector('[data-testid=reschedule-confirm]', { state: 'detached', timeout: 10000 })
    const all = Object.values((await L.waitDb(`bookings/${L.UID}`, v => v && Object.keys(v).length === 2, { stable: 500 })) || {})
    const old = all.find(b => b.id === id), nw = all.find(b => b.id !== id)
    check(all.length === 2, 'є стара та нова записи')
    check(old && old.status === 'cancelled' && old.cancelledBy === 'reschedule', 'стару скасовано з cancelledBy=reschedule')
    check(nw && nw.date === day2 && nw.time === '14:00' && nw.status !== 'cancelled', `нова запис на ${day2} 14:00`)
    check(nw && nw.studentNote === 'біля метро', 'нотатка інструктору перейшла на новий час')
    check((await L.read(`timeslots/${day}/slot1000`)).available === true, 'старий слот 10:00 звільнено')
    const ns = await L.read(`timeslots/${day2}/slot1400`)
    check(ns && ns.available === false && ns.bookedBy === L.UID, 'новий слот 14:00 зайнято')
    await noErrors(errs, p); await p.close()
  },

  async 'перенесення: індивідуальна ціна зберігається'(browser) {
    const d1 = await L.seed(); const d2 = L.dayPlus(3); const errs = []
    await L.put(`users/${L.UID}/customPrice`, 450)
    const id = await L.seedBooking(d1, '11:00'); await L.put(`bookings/${L.UID}/${id}/price`, 450)
    const p = await newPage(browser, errs); await login(p); await openBookings(p)
    await p.getByTestId(`booking-${id}`).getByTestId('reschedule-btn').click(); await pickDay(p, `rs-day-${d2}`)
    await p.getByTestId('rs-slot-14:00').click()
    const txt = (await p.getByTestId('rs-summary').innerText()).replace(/\s+/g, ' ')
    check(/450 ₴/.test(txt) && !/600/.test(txt), `підсумок: ${txt}`)
    await p.getByTestId('reschedule-confirm').click()
    const all = await L.waitDb(`bookings/${L.UID}`, v => Object.values(v || {}).some(b => b.date === d2 && b.status === 'pending'))
    check(Object.values(all).find(b => b.date === d2)?.price === 450, 'новий запис — 450 ₴')
    await noErrors(errs, p); await p.close()
  },

  async 'перенесення: справжні часи, приватні й зарезервовані місця'(browser) {
    const d1 = await L.seed(); const d2 = L.dayPlus(3); const errs = []; const until = Date.now() + 18e5
    await L.put(`users/${L.UID}/profile/studentType`, 'school')
    await L.put(`timeslots/${d2}`, {
      slot0900: { time: '09:00', available: true, privateOnly: true },
      slot1000: { time: '10:00', available: true, offeredTo: { other: { until } }, hold: { until, slot: 'slot1000' } },
      slot1100: { time: '11:00', available: false, bookedBy: 'x', bookingStart: true }, slot1130: { time: '11:30', available: false, bookedBy: 'x', bookingStart: false },
      slot1430: { time: '14:30', available: true } })
    const id = await L.seedBooking(d1, '11:00')
    const p = await newPage(browser, errs); await login(p)
    await pickDay(p, `day-${d2}`)
    check(/зайнято/.test(await p.getByTestId('slot-10:00').innerText()), 'запис: місце, що тримається для іншого, — «зайнято»')
    await openBookings(p); await p.getByTestId(`booking-${id}`).getByTestId('reschedule-btn').click(); await pickDay(p, `rs-day-${d2}`)
    await p.getByTestId('rs-slot-14:30').waitFor({ timeout: 8000 })
    check(await p.getByTestId('rs-slot-10:00').isDisabled(), 'перенесення: зарезервоване місце недоступне')
    check(await p.getByTestId('rs-slot-09:00').count() === 0, 'місце лише для приватних не показано')
    check(await p.getByTestId('rs-slot-11:30').count() === 0, 'проміжна позначка чужого уроку не показана')
    await p.getByTestId('rs-slot-14:30').click(); await p.getByTestId('reschedule-confirm').click()
    const all = await L.waitDb(`bookings/${L.UID}`, v => Object.values(v || {}).some(b => b.date === d2))
    check(Object.values(all).some(b => b.date === d2 && b.time === '14:30'), 'перенесено на 14:30')
    await noErrors(errs, p); await p.close()
  },

  async 'тап по пушу у відкритому застосунку веде за посиланням'(browser) {
    await L.seed(); const errs = []
    const p = await newPage(browser, errs); await login(p); await p.waitForTimeout(2500) // вхід завершив власні переходи
    await p.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'push-nav', url: 'https://site/cabinet/bookings' } })))
    await p.waitForTimeout(800)
    check(await p.evaluate(() => location.pathname) === '/cabinet/bookings', 'перехід на «Записи»: ' + p.url())
    await noErrors(errs, p); await p.close()
  },

  async 'черга на зайняте місце'(browser) {
    const day = await L.seed(); await L.seedTakenByOther(day, '14:00'); const errs = []
    const p = await newPage(browser, errs, { withBanner: true }) // з банером встановлення — як у нового користувача iPhone
    await login(p)
    await pickDay(p, `day-${day}`)
    await p.getByTestId('slot-14:00').click()
    await p.getByTestId('queue-confirm').click()
    await p.waitForSelector('[data-testid=success-close]', { timeout: 10000 })
    const entry = await L.read(`queue/${day}_14:00/entries/${L.UID}`)
    check(entry && entry.status === 'waiting' && entry.uid === L.UID, 'запис у черзі зі статусом waiting')
    check((await L.read(`userQueue/${L.UID}/${day}_14:00`)) === true, 'індекс userQueue виставлено')
    const slot = await L.read(`timeslots/${day}/slot1400`)
    check(slot && slot.available === false && slot.bookedBy === 'other-student', 'зайнятий слот лишився за іншим учнем')
    check(!(await L.read(`bookings/${L.UID}`)), 'бронь не створено')
    await noErrors(errs, p); await p.close()
  },

  async 'запрошення з черги: місце отримує лише перший'(browser) {
    const day = await L.seed(); const errs = []; const key = `${day}_14:00`
    await L.put(`queue/${key}/entries/${L.UID}`, { uid: L.UID, name: 'Тест Учень', phone: '+380501112233', studentType: 'private', durationHours: 1, status: 'offered', addedAt: 1 })
    await L.put(`users/${L.UID}/queueOffers/${key}`, { date: day, time: '14:00', until: Date.now() + 18e5, slotKey: key })
    const p = await newPage(browser, errs)
    await login(p)
    await p.getByTestId('offer-14:00').click()
    await L.seedTakenByOther(day, '14:00') // інший запрошений встиг раніше
    await p.getByTestId('offer-claim').click()
    await p.getByText('це місце щойно зайняли').waitFor({ timeout: 8000 })
    check(!(await L.read(`bookings/${L.UID}`)), 'місце зайняв інший — бронь не створено')
    check((await L.read(`timeslots/${day}/slot1400`)).bookedBy === 'other-student', 'слот лишився за іншим учнем')
    await L.put(`timeslots/${day}/slot1400`, { time: '14:00', available: true })
    await p.getByTestId('offer-claim').click()
    const list = Object.values((await L.waitDb(`bookings/${L.UID}`, v => !!v)) || {})
    check(list.length === 1 && list[0].time === '14:00', 'місце вільне — запис створено')
    check((await L.read(`timeslots/${day}/slot1400`)).bookedBy === L.UID, 'слот 14:00 зайнято цим учнем')
    await p.close()
  },
  async 'запрошення з черги: запис із розкладу — на весь час і лише один'(browser) {
    const day = await L.seed(); const errs = []; const key = `${day}_14:00`; const until = Date.now() + 18e5
    await L.put(`queue/${key}/entries/${L.UID}`, { uid: L.UID, name: 'Тест Учень', phone: '+380501112233', studentType: 'private', durationHours: 1, status: 'offered', addedAt: 1 })
    const offer = { date: day, time: '14:00', until, slotKey: key, durationHours: 2 }
    await L.put(`users/${L.UID}/queueOffers/${key}`, offer)
    await L.put(`timeslots/${day}/slot1400`, { time: '14:00', available: true, offeredTo: { [L.UID]: { until } }, hold: { until, slot: 'slot1400' } })
    await L.put(`timeslots/${day}/slot1500`, { time: '15:00', available: true, hold: { until, slot: 'slot1400' } })
    const p = await newPage(browser, errs); await login(p)
    await pickDay(p, `day-${day}`)
    await p.getByTestId('slot-14:00').click()
    await p.getByTestId('book-confirm').click()
    await p.waitForSelector('[data-testid=success-close]', { timeout: 10000 })
    const list = Object.values((await L.read(`bookings/${L.UID}`)) || {})
    check(list.length === 1 && list[0].durationHours === 2 && list[0].price === 1200, `запис на 2 год за 1200 (є: ${list[0]?.durationHours} год, ${list[0]?.price})`)
    check(!(await L.waitDb(`users/${L.UID}/queueOffers/${key}`, v => v === null)), 'пропозицію прибрано')
    await p.getByTestId('success-close').click()
    check(await p.getByTestId('offer-14:00').count() === 0, 'банера «Підтвердити» більше немає')
    await L.put(`users/${L.UID}/queueOffers/${key}`, offer) // застаріла пропозиція (напр. друга вкладка)
    await p.getByTestId('offer-14:00').click(); await p.getByTestId('offer-claim').click()
    await p.getByText('ви вже записані на цей час').waitFor({ timeout: 8000 })
    check(Object.keys(await L.read(`bookings/${L.UID}`)).length === 1, 'другого уроку на той самий час не створено')
    await p.close()
  },

  async 'розклад: ціна зі знижкою, повторний тап по даті, місце звільнилось, чужий день не підмішується'(browser) {
    const day = await L.seed(); const d2 = L.dayPlus(3); await L.seedTakenByOther(day, '14:00'); const errs = []
    await L.put(`users/${L.UID}/discount`, '100') // у старих картках знижка могла зберегтись текстом
    await L.put(`queue/${day}_14:00/entries/${L.UID}`, { uid: L.UID, name: 'Тест Учень', phone: '+380501112233', studentType: 'private', durationHours: 1, status: 'waiting', addedAt: 1 })
    await L.put(`timeslots/${d2}`, { slot1430: { time: '14:30', available: true } })
    const p = await newPage(browser, errs); await login(p)
    await pickDay(p, `day-${day}`)
    check(/500/.test(await p.getByTestId('slot-10:00').innerText()), 'на плитці ціна зі знижкою (500)')
    await p.getByTestId(`day-${day}`).click()
    check(await p.getByTestId('slot-10:00').isVisible(), 'повторний тап по даті не ховає час')
    await p.getByTestId('slot-14:00').getByText('ти 1-й').waitFor({ timeout: 8000 })
    await L.put(`timeslots/${day}/slot1400`, { time: '14:00', available: true })
    await p.getByTestId('slot-14:00').getByText('60 хв').waitFor({ timeout: 8000 })
    await p.getByTestId('slot-14:00').click()
    check(await p.getByTestId('book-confirm').isVisible(), 'місце звільнилось — його можна обрати без перезавантаження')
    await pickDay(p, `day-${d2}`)
    await p.getByTestId('slot-14:30').waitFor({ timeout: 8000 })
    await L.seedTakenByOther(day, '16:00') // зміна в попередньому дні
    await settle(p)
    check(await p.getByTestId('slot-14:30').count() === 1 && await p.locator('.slot:not(.taken)').count() === 1, 'зміна в іншому дні не підміняє час обраного')
    await noErrors(errs, p); await p.close()
  },

  async 'мінімальний інтервал між записами'(browser) {
    const day = await L.seed(); await L.seedBooking(day, '10:00'); await L.put('admin_settings/minBookingIntervalDays', 1); const errs = []
    const p = await newPage(browser, errs)
    await login(p)
    await pickDay(p, `day-${day}`)
    await p.getByTestId('slot-15:00').click()
    await p.getByTestId('book-confirm').click()
    await p.getByText('Можна мати лише один урок на день').waitFor({ timeout: 8000 })
    check(Object.keys(await L.read(`bookings/${L.UID}`)).length === 1, 'другий урок у той самий день не створено')
    check((await L.read(`timeslots/${day}/slot1500`)).available === true, 'слот 15:00 лишився вільним')
    await pickDay(p, `day-${L.dayPlus(3)}`)
    await p.getByTestId('slot-15:00').click()
    await p.getByTestId('book-confirm').click()
    await p.waitForSelector('[data-testid=success-close]', { timeout: 10000 })
    check(Object.keys(await L.read(`bookings/${L.UID}`)).length === 2, 'наступного дня — можна')
    await p.close()
  },
  async 'заблокований учень не може записатись'(browser) {
    const day = await L.seed(); await L.put(`users/${L.UID}/blocked`, true); const errs = []
    const p = await newPage(browser, errs)
    await login(p)
    await pickDay(p, `day-${day}`)
    const cls = await p.getByTestId('slot-10:00').getAttribute('class')
    check(/taken/.test(cls), 'вільний слот виглядає зайнятим для заблокованого')
    await p.getByTestId('slot-10:00').click()              // відкриває діалог черги (учень не бачить причини)
    await p.getByTestId('queue-confirm').click()
    // негативна перевірка: даємо застосунку час спробувати записати і переконуємось, що нічого не з'явилось
    check(!(await L.waitDb('queue', v => !v, { stable: 1500 })), 'у чергу нічого не записано')
    check(!(await L.read(`bookings/${L.UID}`)), 'бронь не створено')
    const slot = await L.read(`timeslots/${day}/slot1000`)
    check(slot && slot.available === true && !slot.bookedBy, 'реальний слот лишився вільним')
    await noErrors(errs, p); await p.close()
  },

  async 'скасування і перенесення заблоковані в межах minChangeHours'(browser) {
    await L.seed()
    // завтра на (поточна година − 1): до уроку < 24 год при minChangeHours=24
    const h = Math.max(0, new Date().getHours() - 1), time = String(h).padStart(2, '0') + ':00'
    const date = L.dayPlus(1); const id = await L.seedBooking(date, time); const errs = []
    const p = await newPage(browser, errs)
    await login(p); await openBookings(p)
    const card = p.getByTestId(`booking-${id}`)
    check(await card.getByTestId('cancel-btn').isDisabled(), 'кнопка «Скасувати» неактивна')
    check(await card.getByTestId('reschedule-btn').isDisabled(), 'кнопка «Перенести» неактивна')
    await card.getByTestId('cancel-btn').click({ force: true }).catch(() => {})
    await p.waitForTimeout(500)
    check(await p.getByTestId('cancel-yes').count() === 0, 'підтвердження скасування не зʼявилось')
    check((await L.read(`bookings/${L.UID}/${id}/status`)) === 'pending', 'запис лишився активним')
    check((await L.read(`timeslots/${date}/slot${time.replace(':', '')}`)).available === false, 'слот лишився зайнятим')
    await noErrors(errs, p); await p.close()
  },

  async 'черга: урок на сусідній час закриває запрошення, вихід прибирає банер'(browser) {
    const day = await L.seed(); const errs = []; const until = Date.now() + 18e5
    for (const t of ['14:00', '16:00']) {
      const key = `${day}_${t}`
      await L.put(`queue/${key}/entries/${L.UID}`, { uid: L.UID, name: 'Тест Учень', phone: '+380501112233', studentType: 'private', durationHours: 1, status: 'offered', addedAt: 1 })
      await L.put(`userQueue/${L.UID}/${key}`, true)
      await L.put(`users/${L.UID}/queueOffers/${key}`, { date: day, time: t, until, slotKey: key, ...(t === '16:00' && { shared: true }) })
      await L.put(`timeslots/${day}/slot${t.replace(':', '')}/offeredTo/${L.UID}`, { until })
    }
    const p = await newPage(browser, errs); await login(p)
    await p.getByTestId('offer-16:00').getByText('хто перший підтвердить').waitFor({ timeout: 8000 })
    check(/\d+ (січня|лютого|березня|квітня|травня|червня|липня|серпня|вересня|жовтня|листопада|грудня)/.test(await p.getByTestId('offer-14:00').innerText()), 'дата в банері — словами')
    // 13:00 + 14:00 — двогодинний урок, що накриває запрошення на 14:00
    await pickDay(p, `day-${day}`)
    await p.getByTestId('slot-14:00').click(); await p.getByTestId('slot-13:00').click()
    await p.getByTestId('book-confirm').click()
    await p.waitForSelector('[data-testid=success-close]', { timeout: 10000 })
    const list = Object.values((await L.read(`bookings/${L.UID}`)) || {})
    check(list.length === 1 && list[0].time === '13:00' && list[0].durationHours === 2, `урок 13:00 на 2 год (є: ${list[0]?.time}, ${list[0]?.durationHours})`)
    check(!(await L.waitDb(`users/${L.UID}/queueOffers/${day}_14:00`, v => v === null)), 'запрошення на 14:00 закрито')
    await p.getByTestId('success-close').click()
    check(await p.getByTestId('offer-14:00').count() === 0, 'банера на 14:00 немає')
    await p.locator('.botnav-btn', { hasText: 'Черга' }).click()
    await p.getByText('Вийти з черги').click()
    check(!(await L.waitDb(`users/${L.UID}/queueOffers/${day}_16:00`, v => v === null)), 'вихід з черги прибрав запрошення')
    await p.getByTestId('offer-16:00').waitFor({ state: 'detached', timeout: 8000 })
    await noErrors(errs, p); await p.close()
  },

  async 'черга: фіксована ціна місця у вікнах'(browser) {
    const day = await L.seed(); await L.seedTakenByOther(day, '14:00'); const errs = []
    await L.put(`timeslots/${day}/slot1400/fixedPrice`, 777)
    const p = await newPage(browser, errs); await login(p)
    await pickDay(p, `day-${day}`)
    await p.getByTestId('slot-14:00').click()
    check(/777/.test(await p.getByTestId('queue-price').innerText()), 'вікно «Стати в чергу?» показує фіксовану ціну')
    await p.getByTestId('queue-confirm').click()
    await p.waitForSelector('[data-testid=success-close]', { timeout: 10000 })
    check(/777/.test(await p.locator('.dialog').innerText()), 'у підтвердженні та сама ціна')
    await noErrors(errs, p); await p.close()
  },

  async 'головна: лише час, на який можна записатись'(browser) {
    await L.seed(); const errs = []
    await L.put('admin_settings/bookCutoffHours', 60); await L.put('admin_settings/minChangeHours', 12)
    await L.put('timeslots', { [L.dayPlus(2)]: { slot1000: { time: '10:00', available: true } }, [L.dayPlus(3)]: { slot1200: { time: '12:00', available: true }, slot1500: { time: '15:00', available: true } } })
    const p = await newPage(browser, errs)
    await p.goto(URL + '/')
    await p.locator('.next-slot-big').waitFor({ timeout: 10000 })
    check(/15:00/.test(await p.locator('.next-slot-big').innerText()), 'найближче вікно — після мінімального строку запису й не в обід')
    check((await p.locator('.next-slot-card').innerText()).includes('Встигни записатись'), 'інших варіантів не обіцяно')
    await p.getByText('Умови відвідування').first().click()
    await p.getByText('за 12 год до початку').waitFor({ timeout: 5000 })
    await p.close()
  },

  async 'відгук пропонується один раз за запуск'(browser) {
    await L.seed(); const errs = []
    for (const [i, n] of [-1, -2, -9].entries()) await L.put(`bookings/${L.UID}/rv${i}`, { id: 'rv' + i, date: L.dayPlus(n), time: '10:00', durationHours: 1, price: 600, serviceId: 'svc1', serviceName: 'Урок', serviceType: 'private', status: 'confirmed', studentName: 'Тест Учень', createdAt: 1 })
    await L.put(`bookings/${L.UID}/rvmoved`, { id: 'rvmoved', date: L.dayPlus(-1), time: '12:00', durationHours: 1, serviceName: 'Урок', serviceType: 'private', status: 'cancelled', cancelledBy: 'reschedule', studentName: 'Тест Учень', createdAt: 1 })
    const p = await newPage(browser, errs); await login(p)
    await p.getByText('Як пройшов урок?').waitFor({ timeout: 10000 })
    await p.locator('.dialog').getByRole('button', { name: 'Пізніше' }).click()
    await p.waitForTimeout(1500)
    check(await p.getByText('Як пройшов урок?').count() === 0, 'після «Пізніше» вікно не повертається за інший урок')
    await openBookings(p)
    check(await p.getByText('Завершені (3)').isVisible(), 'у завершених лише проведені уроки')
    check(await p.getByText('Показати скасовані').count() === 0, 'перенесений урок у скасованих не показано')
    await noErrors(errs, p); await p.close()
  },

  // utils/actionGuard.js: «мертвий клік» і «Виникла помилка», коли результату дії немає в базі
  async 'автоперевірка дій'(browser) {
    await L.seed()
    const id = await L.seedBooking(L.dayPlus(1), '10:00', 'bk-guard')
    const errs = []
    const p = await newPage(browser, errs)
    await login(p)
    await p.evaluate(() => { const b = document.createElement('button'); b.textContent = 'Кнопка-пустушка'; b.style.cssText = 'position:fixed;top:0;left:0;z-index:99999'; document.body.appendChild(b) })
    // Чекаємо, поки сторінка «затихне» (тема, календар догружаються після входу) — інакше їхні зміни DOM сховають мертвий клік
    await p.evaluate(() => new Promise(r => { let t; const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, 1000) }); const done = () => { mo.disconnect(); r() }; mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }); t = setTimeout(done, 1000); setTimeout(done, 10000) }))
    await p.getByText('Кнопка-пустушка').click()
    await p.waitForFunction(() => !window.__actionGuardPending, null, { timeout: 10000 })
    let log = await p.evaluate(() => window.__actionGuardLog || [])
    check(log.some(x => x.kind === 'dead' && x.text === 'Кнопка-пустушка'), 'мертвий клік помічено')
    // Підтвердження присутності: «сервер» одразу відкочує поле — перевірка в базі має підняти тривогу
    await openBookings(p)
    await p.getByTestId(`confirm-${id}`).click()
    for (let i = 0; i < 12; i++) { await L.put(`bookings/${L.UID}/${id}/studentConfirmed`, false); await p.waitForTimeout(150) }
    await p.waitForFunction(() => !window.__actionGuardPending, null, { timeout: 15000 })
    log = await p.evaluate(() => window.__actionGuardLog || [])
    check(log.some(x => x.kind === 'action' && /підтвердження присутності/.test(x.text)), 'дію без результату в базі помічено')
    check(await p.getByText('Виникла помилка').first().isVisible().catch(() => false), 'користувач бачить «Виникла помилка»')
    consoleClean(errs); await p.close()
  },
}

;(async () => {
  // Порт уже зайнятий (лишився preview з попереднього прогону, навіть іншого репозиторію) — інакше тести мовчки йшли б у чужий застосунок
  try { await fetch(URL); console.error(`✗ порт ${PORT} зайнятий — зупиніть старий vite preview`); process.exit(1) } catch { /* вільний — добре */ }
  // detached + kill(-pid): npx запускає vite дочірнім процесом, і preview.kill() лишав його жити
  const preview = spawn('npx', ['vite', 'preview', '--outDir', 'dist-e2e', '--port', String(PORT), '--strictPort'], { cwd: path.join(__dirname, '../..'), stdio: 'ignore', detached: true })
  const browser = await L.launch()
  try {
    await waitFor(URL)
    const only = process.env.E2E_ONLY
    const [part, parts] = (process.env.E2E_SHARD || '1/1').split('/').map(Number) // «2/3» — кожен третій сценарій, починаючи з другого (паралельні запуски)
    for (const [name, fn] of Object.entries(scenarios).filter((_, i) => i % parts === part - 1)) {
      if (only && !name.includes(only)) continue
      console.log('Сценарій: ' + name)
      try { await fn(browser) } catch (e) { fail.push(name + ': ' + e.message.split('\n')[0]); console.error('  ✗ виняток:', e.message.split('\n').slice(0, 3).join(' | ')) }
    }
  } finally { await browser.close(); try { process.kill(-preview.pid) } catch { preview.kill() } }
  if (fail.length) { console.error(`\nПровалено: ${fail.length}`); process.exit(1) }
  console.log('\nE2E: усе ок')
})()
