// Запуск: npm run test:e2e
// 1) збірка клієнта проти емулятора RTDB (фейковий apiKey/проєкт, Auth мокається в тесті)
// 2) firebase emulators:exec → booking.e2e.cjs
// Потрібні Java (для емулятора) і Chromium для Playwright (локально: CHROME_PATH=/шлях/до/chromium).
const { spawnSync } = require('child_process')
const path = require('path')
const root = path.join(__dirname, '../..')
const env = { ...process.env,
  VITE_FIREBASE_DATABASE_URL: 'http://127.0.0.1:9000/?ns=demo-e2e-default-rtdb',
  VITE_FIREBASE_PROJECT_ID: 'demo-e2e', VITE_FIREBASE_API_KEY: 'fake-api-key' }
// Правила БД — копія з адмін-репозиторію. Якщо поруч лежить webOlhaDrive і копія застаріла — попереджаємо.
const fs = require('fs')
const adminRules = path.join(root, '../webOlhaDrive/database.rules.json')
if (fs.existsSync(adminRules) && fs.readFileSync(adminRules, 'utf8') !== fs.readFileSync(path.join(__dirname, 'database.rules.json'), 'utf8'))
  console.warn('⚠ tests/e2e/database.rules.json відрізняється від webOlhaDrive/database.rules.json — оновіть копію')
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit', ...opts })
  if (r.status !== 0) process.exit(r.status || 1)
}
run('npx', ['vite', 'build', '--outDir', 'dist-e2e', '--emptyOutDir'])
run('npx', ['--yes', 'firebase-tools@13', 'emulators:exec', '--config', 'tests/e2e/firebase.json',
  '--only', 'database', '--project', 'demo-e2e', 'node tests/e2e/booking.e2e.cjs'])
