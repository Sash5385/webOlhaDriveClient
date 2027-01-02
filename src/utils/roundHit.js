// Тап у кут поза заокругленням кнопки не спрацьовує.
// Браузер на телефоні «доводить» неточний дотик до найближчої кнопки, і в круглих/заокруглених кнопок
// натискався квадрат навколо. Тут перевіряємо саму точку дотику: поза формою кнопки — клік гасимо.

const CLICKABLE = 'button, a, [role="button"], summary, label'
const SKIP = 'input, textarea, select, canvas, svg, .leaflet-container, [data-round-hit="off"]'

// Радіуси кутів у px з урахуванням % і масштабування, як у CSS (сума радіусів не більша за сторону)
function radii(cs, w, h) {
  const one = (v) => {
    const [a, b = a] = String(v || '0').split(' ')
    const px = (s, side) => (s.endsWith('%') ? (parseFloat(s) / 100) * side : parseFloat(s) || 0)
    return [px(a, w), px(b, h)]
  }
  const tl = one(cs.borderTopLeftRadius), tr = one(cs.borderTopRightRadius)
  const br = one(cs.borderBottomRightRadius), bl = one(cs.borderBottomLeftRadius)
  const f = Math.min(1, w / ((tl[0] + tr[0]) || 1), w / ((bl[0] + br[0]) || 1), h / ((tl[1] + bl[1]) || 1), h / ((tr[1] + br[1]) || 1))
  return [tl, tr, br, bl].map(([x, y]) => [x * f, y * f])
}

// Чи лежить точка поза заокругленою формою (з допуском 1 px)
export function outsideRound(el, x, y) {
  const r = el.getBoundingClientRect()
  const [tl, tr, br, bl] = radii(getComputedStyle(el), r.width, r.height)
  if (Math.max(tl[0], tr[0], br[0], bl[0]) < 6) return false // квадратні кнопки не чіпаємо
  if (x < r.left - 1 || x > r.right + 1 || y < r.top - 1 || y > r.bottom + 1) return true
  const corner = (cx, cy, rx, ry) => {
    if (rx < 6 || ry < 6) return false
    const dx = (x - cx) / rx, dy = (y - cy) / ry
    return dx * dx + dy * dy > 1.08
  }
  if (x < r.left + tl[0] && y < r.top + tl[1]) return corner(r.left + tl[0], r.top + tl[1], tl[0], tl[1])
  if (x > r.right - tr[0] && y < r.top + tr[1]) return corner(r.right - tr[0], r.top + tr[1], tr[0], tr[1])
  if (x > r.right - br[0] && y > r.bottom - br[1]) return corner(r.right - br[0], r.bottom - br[1], br[0], br[1])
  if (x < r.left + bl[0] && y > r.bottom - bl[1]) return corner(r.left + bl[0], r.bottom - bl[1], bl[0], bl[1])
  return false
}

export function initRoundHit() {
  if (typeof document === 'undefined') return
  let last = null // сама точка дотику (pointerdown) — до «доведення» браузером
  document.addEventListener('pointerdown', (e) => { last = { x: e.clientX, y: e.clientY, t: Date.now() } }, true)
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || e.detail === 0) return // клавіатура й програмні кліки — не чіпаємо
    const t = e.target
    if (!t || !t.closest || t.closest(SKIP)) return
    let el = t.closest(CLICKABLE)
    if (!el) { // React-обробники на div: шукаємо найближчий елемент з курсором-рукою
      // курсор успадковується — беремо найвищий елемент ланцюжка з ним (сам обробник, а не дочірній блок)
      for (let q = t, k = 0; q && q !== document.body && k < 6; q = q.parentElement, k++) {
        if (getComputedStyle(q).cursor === 'pointer') el = q
        else if (el) break
      }
    }
    if (!el) return
    const p = last && Date.now() - last.t < 1500 ? last : { x: e.clientX, y: e.clientY }
    if (outsideRound(el, p.x, p.y)) { e.preventDefault(); e.stopImmediatePropagation() }
  }, true)
}
