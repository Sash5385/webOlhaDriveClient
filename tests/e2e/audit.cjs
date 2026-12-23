// Аудит верстки клієнта: лендінг, вхід і всі вкладки кабінету × ширини → shots/audit/ (скріншоти, index.html, report.json).
// Запуск: npm run audit:ui  (збірка проти емулятора + firebase emulators:exec, як e2e).
// Параметри: AUDIT_WIDTHS=430 (iPhone 15 Pro Max; за замовчуванням)  AUDIT_ONLY=<частина назви екрана>  AUDIT_CONTRAST=1
// Дані — тестові (довге імʼя, довга послуга, примітки), щоб ловити обрізання й переповнення.
const { spawn } = require('child_process')
const path = require('path'), fs = require('fs')
const L = require('./lib.cjs')
const DETECT = require('./audit-detect.cjs')
const writeReport = require('./audit-report.cjs')

const ROOT = path.join(__dirname, '../..'), OUT = path.join(ROOT, 'shots/audit')
const PORT = 4186, URL = `http://localhost:${PORT}`
const WIDTHS = (process.env.AUDIT_WIDTHS || '430').split(',').map(Number)
const ONLY = process.env.AUDIT_ONLY || '', CONTRAST = process.env.AUDIT_CONTRAST === '1'
const LONG_SVC = 'Підготовка до іспиту в сервісному центрі МВС (автомат)'
const report = []

async function seedRich() {
  await L.seed()
  const UID = L.UID, d1 = L.dayPlus(1), d2 = L.dayPlus(2), dm = L.dayPlus(-3)
  await L.put('admin_data/services', [
    { id: 'svc1', name: 'Урок водіння', type: 'private', price: 600, duration: 60, active: true },
    { id: 'svc2', name: LONG_SVC, type: 'private', price: 1250, duration: 90, active: true },
  ])
  await L.put(`users/${UID}/profile`, { name: 'Олександра Костянтинівна Вишневецька-Довгоруківська', phone: '+380501112233', email: L.EMAIL, studentType: 'private', experience: 'no_license', termsAccepted: true, createdAt: Date.now() })
  const bk = (id, date, time, x = {}) => L.put(`bookings/${UID}/${id}`, { id, date, time, durationHours: 1, price: 600, serviceId: 'svc1', serviceName: 'Урок водіння', serviceType: 'private', status: 'confirmed', studentName: 'Олександра', phone: '+380501112233', createdAt: Date.now() - 5e6, ...x })
  await bk('c1', d1, '10:00', { serviceId: 'svc2', serviceName: LONG_SVC, durationHours: 1.5, price: 1250, studentNote: 'Заберіть мене біля метро Лівобережна, вихід до ТРЦ, будь ласка' })
  await bk('c2', d2, '14:00', { status: 'pending' })
  await bk('c3', d2, '16:00', { status: 'cancelled', cancelledBy: 'student' })
  await bk('c4', dm, '09:00', { status: 'completed', lessonRating: 4, lessonNote: 'Добре тримаєш смугу, але треба впевненіше на кільці й уважніше до дзеркал при перестроюванні' })
  // урок сьогодні за ~2 год: картка «Наступний урок» з кнопками «Запізнююсь» (видно за 3 год до початку)
  const soon = new Date(Date.now() + 2 * 3600e3)
  if (soon.getDate() === new Date().getDate()) await bk('c0', L.dayPlus(0), String(soon.getHours()).padStart(2, '0') + ':00')
  await L.put(`timeslots/${d1}/slot1000`, { time: '10:00', available: false, bookedBy: UID, bookingStart: true })
  await L.put(`chats/${UID}`, { m1: { from: 'student', text: 'Добрий день! Чи можна перенести завтрашній урок на пізніший час, бо я затримуюсь на роботі до сьомої?', time: '10:01', ts: Date.now() - 6e5 }, m2: { from: 'admin', text: 'Так, давайте о 18:00 — підходьте до заправки', time: '10:05', ts: Date.now() - 3e5 } })
  await L.put(`notifications/${UID}`, { n1: { title: '🚗 Нагадування про урок', body: `Завтра о 10:00 — ${LONG_SVC}`, ts: Date.now() - 1e5, type: 'reminder' }, n2: { title: '✅ Запис підтверджено', body: 'Інструктор підтвердив ваш запис', ts: Date.now() - 9e5, type: 'confirm' } })
}

async function waitFor(url, ms = 20000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if ((await fetch(url)).ok) return } catch { /* ще не піднявся */ } await new Promise(r => setTimeout(r, 300)) } throw new Error('preview не піднявся') }
const want = tag => !ONLY || tag.includes(ONLY)
async function shot(p, tag) {
  await p.waitForTimeout(700)
  report.push({ tag, issues: await p.evaluate(DETECT, CONTRAST) })
  await p.screenshot({ path: `${OUT}/${tag}.png` })
}
async function step(tag, fn) {
  if (!want(tag)) return
  try { await fn() } catch (e) { report.push({ tag, issues: [['ПОМИЛКА СЦЕНАРІЮ', e.message.split('\n')[0]]] }) }
}

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  for (const f of fs.readdirSync(OUT)) fs.unlinkSync(path.join(OUT, f))
  const preview = spawn(path.join(ROOT, 'node_modules/.bin/vite'), ['preview', '--outDir', 'dist-e2e', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: true })
  const browser = await L.launch()
  try {
    await waitFor(URL); await seedRich()
    for (const w of WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width: w, height: w === 430 ? 932 : w >= 700 ? 1024 : 700 }, isMobile: w < 700, hasTouch: true })
      const p = await ctx.newPage(); await L.mockAuth(p)
      await p.addInitScript(() => localStorage.setItem('pwa_install_offered', '1'))
      const pre = `client-${w}`
      console.log('· ' + pre)
      await step(`${pre}-landing`, async () => { await p.goto(URL + '/'); await p.waitForTimeout(1500); await shot(p, `${pre}-landing`) })
      await p.goto(URL + '/auth'); await p.waitForTimeout(1200)
      await step(`${pre}-auth-sms`, () => shot(p, `${pre}-auth-sms`))
      await p.getByText('✉️ Email').click(); await p.waitForTimeout(400)
      await step(`${pre}-auth-email`, () => shot(p, `${pre}-auth-email`))
      await p.locator('input[type=email]').fill(L.EMAIL); await p.locator('input[type=password]').fill('secret1')
      await p.getByText('Увійти →').click(); await p.waitForURL(/cabinet/, { timeout: 15000 }); await p.waitForTimeout(1500)
      for (const t of ['', 'bookings', 'queue', 'chat', 'notifications', 'profile', 'progress', 'settings']) {
        const tag = `${pre}-cab-${t || 'book'}`
        if (!want(tag) && !(t === '' && want(`${pre}-cab-book-day`))) continue
        await p.goto(URL + '/cabinet/' + t); await p.waitForTimeout(1800)
        await step(tag, () => shot(p, tag))
        if (t === '') await step(`${pre}-cab-book-day`, async () => {
          const days = p.locator('[data-testid^="day-"]:not([disabled])')
          if (!(await days.count())) return
          await days.nth(Math.min(2, (await days.count()) - 1)).click(); await p.waitForTimeout(900); await shot(p, `${pre}-cab-book-day`)
        })
        if (t === 'bookings') await step(`${tag}-cancel`, async () => {
          const c = p.locator('[data-testid="cancel-btn"]:not([disabled])').first()
          if (!(await c.count())) return
          await c.scrollIntoViewIfNeeded(); await c.click(); await p.waitForTimeout(500); await shot(p, `${tag}-cancel`)
          const no = p.getByRole('button', { name: 'Ні', exact: true }).first(); if (await no.count()) await no.click()
        })
        if (t === '') await step(`${pre}-cab-book-slot`, async () => {
          const s = p.locator('[data-testid^="slot-"]:not([disabled])')
          if (!(await s.count())) return
          await s.first().click(); await p.waitForTimeout(800); await shot(p, `${pre}-cab-book-slot`)
          await p.keyboard.press('Escape')
        })
        if (['bookings', 'profile', 'settings'].includes(t)) await step(`${tag}-bottom`, async () => { await p.evaluate(() => window.scrollTo(0, 1e5)); await shot(p, `${tag}-bottom`) })
      }
      await ctx.close()
    }
  } finally { await browser.close(); try { process.kill(-preview.pid) } catch { /* вже зупинено */ } }
  writeReport(OUT, report)
})()
