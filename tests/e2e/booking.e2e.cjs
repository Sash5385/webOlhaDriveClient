// E2E: вхід (Email, мок Auth) → вибір дати/часу → запис → перевірка в базі (емулятор RTDB).
// Запускається з run.cjs всередині `firebase emulators:exec`.
const { spawn } = require('child_process')
const path = require('path')
const L = require('./lib.cjs')

const PORT = 4174
const URL = `http://localhost:${PORT}`
const fail = []
const check = (ok, msg) => { console.log((ok ? '  ✓ ' : '  ✗ ') + msg); if (!ok) fail.push(msg) }

async function waitFor(url, ms = 20000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { try { if ((await fetch(url)).ok) return } catch { /* ще не піднявся */ } await new Promise(r => setTimeout(r, 300)) }
  throw new Error('preview не піднявся')
}
const noise = /TUNNEL|reCAPTCHA|Failed to load resource|ServiceWorker|google/i

async function newPage(browser, errs) {
  const p = await browser.newPage({ ...L.devices['iPhone 15 Pro Max'] })
  await L.mockAuth(p)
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

;(async () => {
  const preview = spawn('npx', ['vite', 'preview', '--outDir', 'dist-e2e', '--port', String(PORT), '--strictPort'], { cwd: path.join(__dirname, '../..'), stdio: 'ignore' })
  const browser = await L.launch()
  try {
    await waitFor(URL)
    const day = await L.seed()
    const errs = []

    console.log('Сценарій: запис на урок')
    const p = await newPage(browser, errs)
    await login(p)
    check(/cabinet/.test(p.url()), 'після входу відкрито кабінет')
    await p.getByRole('button', { name: String(+day.slice(8)), exact: true }).click()
    await p.getByText('10:00', { exact: false }).first().click()
    await p.waitForTimeout(2500) // банер «Встановіть застосунок» з'являється із затримкою
    // Регрес: банер «Встановіть застосунок» не повинен перекривати кнопку запису
    const covered = await p.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find(x => /✓ Записатись/.test(x.innerText))
      const r = btn.getBoundingClientRect()
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return !(top === btn || btn.contains(top))
    })
    check(!covered, 'кнопку «Записатись» не перекриває банер/навбар')
    await p.getByText(/✓ Записатись/).click({ timeout: 5000 })
    await p.waitForSelector('text=Записи', { timeout: 10000 })
    await p.waitForTimeout(1500)

    const bookings = await (await fetch(`${L.DB}/bookings/${L.UID}.json?ns=${L.NS}`)).json()
    const list = Object.values(bookings || {})
    check(list.length === 1, 'у базі створено рівно 1 запис')
    const b = list[0] || {}
    check(b.date === day && b.time === '10:00', `запис на ${day} 10:00`)
    check(b.status === 'pending' && b.price === 600, 'статус pending, ціна 600')
    check(b.studentName === 'Тест Учень', 'імʼя учня з профілю')
    const slot = await (await fetch(`${L.DB}/timeslots/${day}/slot1000.json?ns=${L.NS}`)).json()
    check(slot && slot.available === false && slot.bookedBy === L.UID, 'слот 10:00 зайнято цим учнем')
    const other = await (await fetch(`${L.DB}/timeslots/${day}/slot1100.json?ns=${L.NS}`)).json()
    check(other && other.available === true, 'сусідній слот 11:00 лишився вільним')
    check(errs.length === 0, 'немає помилок у консолі' + (errs.length ? ': ' + errs.join(' | ') : ''))
    await p.close()
  } catch (e) {
    fail.push('виняток: ' + e.message); console.error(e)
  } finally {
    await browser.close(); preview.kill()
  }
  if (fail.length) { console.error(`\nПровалено: ${fail.length}`); process.exit(1) }
  console.log('\nE2E: усе ок')
})()
