#!/usr/bin/env node
// Перевірка шкали заокруглень: у src/ радіуси лише зі шкали (src/radius.js, CSS-змінні --r-*).
// Числа ≤4 px (смужки, індикатори) дозволені; у рядках/CSS дозволені також значення шкали.
// Запуск: node scripts/check-radius.cjs   (у CI — перед e2e, блокує деплой)
const fs = require('fs'), path = require('path')

const SRC = path.join(__dirname, '..', 'src')
const SCALE = new Set([6, 10, 14, 20, 24, 999])
const SMALL = 4
const JS_PROP = /border(?:(?:Top|Bottom)(?:Left|Right))?Radius\s*:\s*([^,}\n]+)/g
const CSS_PROP = /border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:\s*([^;}"`\n]+)/g

const bad = []
const lineOf = (text, i) => text.slice(0, i).split('\n').length

function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    if (f.isDirectory()) walk(p)
    else if (/\.(jsx?|css)$/.test(f.name) && p !== path.join(SRC, 'radius.js')) check(p)
  }
}

function check(file) {
  const text = fs.readFileSync(file, 'utf8')
  const rel = path.relative(path.join(SRC, '..'), file)
  const report = (i, v, why) => bad.push(`${rel}:${lineOf(text, i)}  ${v.trim().slice(0, 60)}  — ${why}`)
  // px у рядках і CSS: лише шкала або ≤4
  const pxOk = v => [...v.matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)px/g)].every(m => +m[1] <= SMALL || SCALE.has(+m[1]))
  if (file.endsWith('.css')) {
    for (const m of text.matchAll(CSS_PROP)) if (!pxOk(m[1])) report(m.index, m[0], 'px не зі шкали → var(--r-…)')
    return
  }
  for (const m of text.matchAll(CSS_PROP)) if (!pxOk(m[1])) report(m.index, m[0], 'px не зі шкали → var(--r-…)')
  for (const m of text.matchAll(JS_PROP)) {
    const v = m[1]
    // рядок: "24px 24px 0 0"
    const str = v.match(/^\s*(["'`])(.*)\1/)
    if (str) { if (!pxOk(str[2])) report(m.index, m[0], 'px не зі шкали'); continue }
    // голі числа (зокрема в тернарних виразах), крім частин виразів типу size/2, size*0.3
    for (const n of v.matchAll(/(?<![\w.$*/+-]\s*)(?<![\w.])(\d+(?:\.\d+)?)(?![\w.%]|\s*[*/+-])/g)) {
      if (+n[1] > SMALL) { report(m.index, m[0], 'число → RAD.xs/sm/md/lg/xl/full'); break }
    }
  }
}

walk(SRC)
if (bad.length) {
  console.error(`✗ Заокруглення поза шкалою (${bad.length}) — див. src/radius.js:`)
  for (const b of bad) console.error('  ' + b)
  process.exit(1)
}
console.log('✓ Заокруглення: усі зі шкали')
