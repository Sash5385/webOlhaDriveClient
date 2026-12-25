// Ціна й тривалість слота — та сама логіка, що на сервері (functions/pricing.js: ownDurMin, fixedTotal).
const slotAt = (slots, min) => slots?.[`slot${String(Math.floor(min / 60)).padStart(2, '0')}${String(min % 60).padStart(2, '0')}`]

// Власна тривалість слота (хв): розтягнутий слот закінчується там, де починається наступний справжній слот дня
export function ownDurMin(slots, startMin) {
  const dur = Number(slotAt(slots, startMin)?.durMin) || 60
  let next = Infinity
  for (const s of Object.values(slots || {})) {
    if (!s?.time || s.phantom) continue
    const [h, m] = s.time.split(':').map(Number)
    const at = h * 60 + (m || 0)
    if (at > startMin && at < next) next = at
  }
  return Math.min(dur, next - startMin)
}

// Фіксована ціна часу запису: один слот на весь час — його ціна; кілька годинних слотів — сума по годинах,
// години без фіксованої ціни рахує hourPrice(надбавка). null — фіксованих цін тут немає.
export function fixedTotal(slots, startMin, hours, hourPrice) {
  if (hours * 60 <= ownDurMin(slots, startMin) || !Number.isInteger(hours)) return slotAt(slots, startMin)?.fixedPrice || null
  let sum = 0, any = false
  for (let i = 0; i < hours; i++) {
    const s = slotAt(slots, startMin + i * 60)
    if (s?.fixedPrice) { any = true; sum += s.fixedPrice } else sum += hourPrice(s?.surcharge || 0)
  }
  return any ? Math.round(sum) : null
}
