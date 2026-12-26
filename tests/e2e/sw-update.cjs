// E2E механізму оновлення (service worker + version guard у vite.config.js), без Firebase:
// 1) перший візит — сторінка НЕ перезавантажується, коли service worker встановлюється й бере її під контроль
//    (інакше стирається введене на вході/реєстрації);
// 2) нова версія на сервері — видима сторінка НЕ перезавантажується (введене лишається), а щойно застосунок
//    згорнули — переходить на неї.
// Дві справжні збірки (A і B з різною версією) у тимчасовій теці; сервер читає файли з диска на кожен запит,
// тож «деплой» B — це підміна файлів. src/version.js тимчасово змінюється для збірки B і завжди відновлюється.
// Запуск: npm run test:sw (локально: CHROME_PATH=/opt/pw-browsers/chromium npm run test:sw)
const { spawnSync } = require('child_process')
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path')
const { chromium } = require('playwright')

const ROOT = path.join(__dirname, '../..'), VFILE = path.join(ROOT, 'src/version.js'), PORT = 4191
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-e2e-')), A = path.join(TMP, 'A'), B = path.join(TMP, 'B'), SRV = path.join(TMP, 'served')
const fail = []
const check = (ok, msg) => { console.log((ok ? '  ✓ ' : '  ✗ ') + msg); if (!ok) fail.push(msg) }

function build(out) {
  const r = spawnSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] })
  if (r.status !== 0) throw new Error('збірка не вдалась: ' + out)
}
const copyDir = (from, to) => { fs.rmSync(to, { recursive: true, force: true }); fs.cpSync(from, to, { recursive: true }) }
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' }

;(async () => {
  const orig = fs.readFileSync(VFILE, 'utf8')
  try {
    build(A)
    fs.writeFileSync(VFILE, orig.replace(/(APP_VERSION\s*=\s*")[^"]*"/, '$1vSWTEST.B"'))
    build(B)
  } finally { fs.writeFileSync(VFILE, orig) }
  copyDir(A, SRV)
  // Статичний сервер зі SPA-фолбеком; файли читаються щоразу з диска
  const server = http.createServer((q, r) => {
    let f = path.join(SRV, decodeURIComponent(q.url.split('?')[0]))
    if (!f.startsWith(SRV) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(SRV, 'index.html')
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); r.end(fs.readFileSync(f))
  }).listen(PORT)
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
  try {
    const p = await (await browser.newContext()).newPage()
    let loads = 0; p.on('load', () => loads++)
    console.log('Сценарій: перший візит і оновлення версії')
    await p.goto(`http://localhost:${PORT}/`)
    const ready = await p.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(r => !!r.active), new Promise(r => setTimeout(() => r(false), 30000))]))
    check(ready, 'service worker встановився й активний')
    if (await p.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r?.active?.state !== 'activated'))) await p.waitForTimeout(2000)
    console.log('    (SW керує сторінкою: ' + await p.evaluate(() => !!navigator.serviceWorker.controller) + ')')
    await p.waitForTimeout(3000) // час на можливе (зайве) перезавантаження
    check(loads === 1, `перший візит без перезавантаження (завантажень: ${loads})`)
    copyDir(B, SRV) // «деплой» нової версії
    await p.evaluate(() => { const i = document.createElement('input'); i.id = 'typed'; i.value = 'введене'; document.body.appendChild(i) })
    await p.evaluate(() => navigator.serviceWorker.ready.then(r => r.update())).catch(() => {})
    await p.waitForTimeout(50000) // із запасом на інтервал перевірки version.json (45 с)
    check(loads === 1 && await p.locator('#typed').inputValue() === 'введене', 'видима сторінка не перезавантажилась, введене на місці')
    // Застосунок згорнули
    await p.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true })
      Object.defineProperty(document, 'hidden', { get: () => true, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }).catch(() => {})
    const t0 = Date.now(); while (loads < 2 && Date.now() - t0 < 15000) await p.waitForTimeout(300)
    await p.waitForLoadState('load'); await p.waitForTimeout(1500)
    check(loads >= 2, 'після згортання сторінка перезавантажилась')
    check((await p.content()).includes('vSWTEST.B'), 'на сторінці нова версія')
  } finally { await browser.close(); server.close(); fs.rmSync(TMP, { recursive: true, force: true }) }
  if (fail.length) { console.error(`\nПровалено: ${fail.length}`); process.exit(1) }
  console.log('\nОновлення: усе ок')
})().catch(e => { console.error('✗ виняток:', e.message); process.exit(1) })
