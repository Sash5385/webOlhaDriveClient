// Звіт аудиту верстки: shots/audit/index.html (галерея скріншотів з проблемами) + підсумок у консоль.
const fs = require('fs')
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
module.exports = function writeReport(dir, report) {
  fs.writeFileSync(`${dir}/report.json`, JSON.stringify(report, null, 1))
  const cards = report.map(x => `<figure class="${x.issues.length ? 'bad' : ''}"><a href="${encodeURI(x.tag)}.png" target="_blank"><img loading="lazy" src="${encodeURI(x.tag)}.png"></a>
<figcaption><b>${esc(x.tag)}</b>${x.issues.map(([k, v]) => `<div><i>${esc(k)}</i> ${esc(v)}</div>`).join('')}</figcaption></figure>`).join('\n')
  fs.writeFileSync(`${dir}/index.html`, `<!doctype html><meta charset="utf-8"><title>Аудит верстки</title>
<style>body{font:13px system-ui;background:#111;color:#ddd;margin:16px}main{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start}
figure{margin:0;width:260px;background:#1c1c1c;border-radius:8px;padding:6px}figure.bad{outline:2px solid #e55}img{width:100%;border-radius:4px}
figcaption div{color:#f99;font-size:11px;margin-top:3px}i{color:#fc6;font-style:normal}</style>
<h3>Аудит верстки · ${new Date().toLocaleString('uk')} · екранів: ${report.length}, з проблемами: ${report.filter(x => x.issues.length).length}</h3><main>${cards}</main>`)
  // Підсумок: одна проблема на всіх ширинах/темах — один рядок
  const agg = new Map()
  for (const x of report) for (const [k, v] of x.issues) { const key = `${k} · ${x.tag.split('-').slice(2).join('-')} · ${v}`; agg.set(key, [...(agg.get(key) || []), x.tag.split('-').slice(0, 2).join('-')]) }
  console.log(`\nАудит: ${report.length} екранів → ${dir}/index.html`)
  if (!agg.size) console.log('Проблем не знайдено')
  for (const [k, where] of agg) console.log(`  ✗ ${k}  [${where.join(', ')}]`)
  // GitHub Actions: підсумок у Summary запуску + попередження на сторінці запуску (деплой не блокує)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [`### Аудит верстки: ${report.length} екранів, з проблемами: ${report.filter(x => x.issues.length).length}`, '',
      ...(agg.size ? [...agg].map(([k, where]) => `- ${k} — ${where.join(', ')}`) : ['Проблем не знайдено ✅']),
      '', 'Скріншоти — артефакт **ui-audit** (відкрити index.html).']
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join('\n') + '\n')
    for (const [k] of agg) console.log(`::warning title=Аудит верстки::${k.replace(/\s+/g, ' ')}`)
  }
  return agg.size
}
