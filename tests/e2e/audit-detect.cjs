// Детектор проблем верстки для npm run audit:ui — виконується в браузері (page.evaluate).
// Шукає: текст, обрізаний без «…», текст, що вилазить за кнопку чи обрізаний «…» у кнопці, вихід за екран, злиплі вікна й кнопки, ширшу за екран сторінку і (AUDIT_CONTRAST=1) низький контраст.
// Текст, обрізаний з «…» (text-overflow: ellipsis у нього чи в предка), вважається нормою.
module.exports = function DETECT(withContrast) {
  const vw = innerWidth, out = []
  const cache = new Map()
  const css = el => { let s = cache.get(el); if (!s) { s = getComputedStyle(el); cache.set(el, s) } return s }
  const name = el => (el.getAttribute('data-testid') || el.tagName.toLowerCase()) + ': «' + (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50) + '»'
  const visible = el => { const s = css(el); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity < 0.05) return false; const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 }
  const scrollable = s => ['auto', 'scroll'].includes(s.overflowX) || ['auto', 'scroll'].includes(s.overflowY)
  const ownText = el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1)
  for (const el of document.querySelectorAll('body *')) {
    if (['SCRIPT', 'STYLE', 'OPTION', 'INPUT', 'TEXTAREA'].includes(el.tagName) || el instanceof SVGElement) continue
    if (!ownText(el) || !visible(el)) continue
    const s = css(el), r = el.getBoundingClientRect()
    if (r.bottom < 0 || r.top > innerHeight) continue
    // 1) обрізано самим елементом без «…» — міряємо сам текст (scrollWidth зачіпає декор: блиск, тіні)
    // межі лише власного тексту елемента (без декоративних дочірніх елементів)
    const tr = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { const rg = document.createRange(); rg.selectNodeContents(n); const q = rg.getBoundingClientRect(); tr.left = Math.min(tr.left, q.left); tr.right = Math.max(tr.right, q.right); tr.top = Math.min(tr.top, q.top); tr.bottom = Math.max(tr.bottom, q.bottom) }
    if (s.textOverflow !== 'ellipsis' && (s.overflowX === 'hidden' || s.overflowY === 'hidden')) {
      const bl = parseFloat(s.borderLeftWidth), br = parseFloat(s.borderRightWidth), bt = parseFloat(s.borderTopWidth), bb = parseFloat(s.borderBottomWidth)
      if (s.overflowX === 'hidden' && (tr.right > r.right - br + 1.5 || tr.left < r.left + bl - 1.5)) out.push(['ОБРІЗАНО', name(el)])
      else if (s.overflowY === 'hidden' && s.webkitLineClamp === 'none' && (tr.bottom > r.bottom - bb + 2 || tr.top < r.top + bt - 2)) out.push(['ОБРІЗАНО ЗНИЗУ', name(el)])
    }
    // 2) за межами екрана (не в скрол-контейнері і не під «…» предка)
    let a = el, skip = false
    while (a && a !== document.body) { const as = css(a); if (scrollable(as) || as.textOverflow === 'ellipsis' || as.position === 'fixed' && a !== el) { skip = true; break } a = a.parentElement }
    if (!skip && (tr.right > vw + 1 || tr.left < -1)) out.push(['ЗА ЕКРАНОМ', name(el) + ` [${Math.round(tr.left)}..${Math.round(tr.right)} з ${vw}]`])
  }
  // 3) вікна/картки/кнопки злиплися: два сусідні «блоки» (фон, рамка чи тінь) без відступу між собою
  const isBox = el => {
    if (!visible(el) || el instanceof SVGElement) return false
    const s = css(el), r = el.getBoundingClientRect()
    if (r.height < 24 || r.width < 60 || s.position === 'absolute' || s.position === 'fixed') return false
    const bg = s.backgroundColor, hasBg = bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg)
    // рамка лише з 1–2 боків — це розділювач рядків, а не вікно
    const hasBorder = ['Top', 'Bottom', 'Left', 'Right'].filter(k => parseFloat(s['border' + k + 'Width']) > 0 && !/rgba\([^)]*,\s*0\)$/.test(s['border' + k + 'Color'])).length >= 3
    return hasBg || hasBorder || (s.boxShadow && s.boxShadow !== 'none') || (s.backgroundImage && s.backgroundImage !== 'none')
  }
  const seen = new Set()
  for (const el of document.querySelectorAll('body *')) {
    if (!isBox(el)) continue
    let sib = el.nextElementSibling
    while (sib && !visible(sib)) sib = sib.nextElementSibling
    if (!sib || !isBox(sib)) continue
    // частини одного вікна (батько — вікно з обрізанням по краю) не рахуємо
    const par = el.parentElement
    if (par && isBox(par) && css(par).overflow === 'hidden' && parseFloat(css(par).borderTopLeftRadius) > 0) continue
    const a = el.getBoundingClientRect(), b = sib.getBoundingClientRect()
    if (a.bottom < 0 || a.top > innerHeight) continue
    const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left), overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    const gapY = b.top - a.bottom, gapX = b.left - a.right
    const stuck = (overlapX > 20 && gapY > -1 && gapY < 4) || (overlapY > 10 && gapX > -1 && gapX < 4)
    if (!stuck) continue
    const k = name(el) + ' + ' + name(sib); if (seen.has(k)) continue; seen.add(k)
    out.push(['ЗЛИПЛИСЬ', `${name(el)} ↔ ${name(sib)} [відступ ${Math.round(gapY > -1 && overlapX > 20 ? gapY : gapX)}px]`])
  }
  // 6) текст вилазить за межі кнопки, чипа чи вкладки (overflow: visible — нічого не ріже, текст просто виходить за край)
  //    або обрізаний «…» усередині кнопки (напр. «Скасу…») — правило: підпис має влазити цілком
  const CTL = 'button, [role="tab"], [role="button"], a'
  const ctlOf = el => {
    const c = el.closest(CTL)
    if (c && (c.tagName !== 'A' || isBox(c))) return c
    let a = el
    for (let i = 0; i < 3 && a && a !== document.body; i++, a = a.parentElement) {
      if (!isBox(a)) continue
      const q = a.getBoundingClientRect()
      return q.height <= 72 && q.width <= vw * 0.6 ? a : null // маленька плитка/чип; великі вікна не чіпаємо
    }
    return null
  }
  const seenCtl = new Set()
  for (const el of document.querySelectorAll('body *')) {
    if (['SCRIPT', 'STYLE', 'OPTION', 'INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el instanceof SVGElement) continue
    if (!ownText(el) || !visible(el)) continue
    const box = ctlOf(el); if (!box || seenCtl.has(box) || !visible(box)) continue
    const b = box.getBoundingClientRect(); if (b.bottom < 0 || b.top > innerHeight) continue
    const bs = css(box)
    let tl = Infinity, trr = -Infinity, tt = Infinity, tb = -Infinity
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) {
      const rg = document.createRange(); rg.selectNodeContents(n)
      for (const q of rg.getClientRects()) { if (q.width < 0.5) continue; tl = Math.min(tl, q.left); trr = Math.max(trr, q.right); tt = Math.min(tt, q.top); tb = Math.max(tb, q.bottom) }
    }
    if (!isFinite(tl)) continue
    const L = b.left + parseFloat(bs.borderLeftWidth), R = b.right - parseFloat(bs.borderRightWidth)
    const T = b.top + parseFloat(bs.borderTopWidth), B = b.bottom - parseFloat(bs.borderBottomWidth)
    if (trr > R + 0.5 || tl < L - 0.5 || tb > B + 2 || tt < T - 2) { seenCtl.add(box); out.push(['ВИЛАЗИТЬ ЗА КНОПКУ', name(box) + ` [текст ${Math.round(tl)}..${Math.round(trr)}, кнопка ${Math.round(L)}..${Math.round(R)}]`]); continue }
    // «…» у самому елементі чи предку до кнопки включно
    let a = el, cut = false
    while (a) { const as = css(a); if (as.textOverflow === 'ellipsis' && a.scrollWidth > a.clientWidth + 1) { cut = true; break } if (a === box) break; a = a.parentElement }
    if (cut) { seenCtl.add(box); out.push(['ОБРІЗАНО «…» У КНОПЦІ', name(box)]) }
  }
  if (document.documentElement.scrollWidth > vw + 1) out.push(['СТОРІНКА ШИРША ЗА ЕКРАН', `${document.documentElement.scrollWidth} > ${vw}`])
  if (withContrast) {
    // Наближено: колір тексту × прозорість предків над першим суцільним фоном (фото/blur не враховує)
    const parse = c => { const m = (c || '').match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1] }
    const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
    const mix = (t, b) => [0, 1, 2].map(i => t[i] * t[3] + b[i] * (1 - t[3])).concat(1)
    for (const el of document.querySelectorAll('body *')) {
      if (!ownText(el) || !visible(el) || el instanceof SVGElement) continue
      const r = el.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) continue
      // лише верхній шар: елемент під модалкою не перевіряємо
      const top = document.elementFromPoint(Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)))
      if (!top || !(el === top || el.contains(top) || top.contains(el))) continue
      let op = 1, layers = [], p = el
      while (p) { const s = css(p); op *= +s.opacity
        let c = parse(s.backgroundColor); if ((!c || c[3] === 0) && s.backgroundImage.includes('gradient')) c = parse(s.backgroundImage)
        if (c && c[3] > 0) layers.push(c); if (c && c[3] >= 0.95) break; p = p.parentElement }
      let bg = [16, 20, 28, 1]; if (layers.length && layers[layers.length - 1][3] >= 0.95) bg = layers.pop()
      for (const l of layers.reverse()) bg = mix(l, bg)
      const tc = parse(css(el).color); if (!tc) continue
      const fg = mix([tc[0], tc[1], tc[2], tc[3] * op], bg)
      const l1 = lum(fg), l2 = lum(bg), cr = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
      if (cr < 2.5) out.push(['КОНТРАСТ', name(el) + ` ${cr.toFixed(1)}:1`])
    }
  }
  return [...new Map(out.map(x => [x.join('|'), x])).values()]
}
