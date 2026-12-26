// Ціна й тривалість слота — та сама логіка, що на сервері (functions/pricing.js: ownDurMin, fixedTotal).
const slotAt = (slots, min) => slots?.[`slot${String(Math.floor(min / 60)).padStart(2, '0')}${String(min % 60).padStart(2, '0')}`]

// Власна тривалість слота (хв): розтягнутий слот закінчується там, де починається наступний справжній слот дня
export function ownDurMin(slots, startMin) {
  const dur = Number(slotAt(slots, startMin)?.durMin) || 60
  // Вільний розтягнутий слот обривається і на чужому уроці (його проміжні позначки — phantom)
  const isFree = slotAt(slots, startMin)?.available !== false
  let next = Infinity
  for (const s of Object.values(slots || {})) {
    if (!s?.time || (s.phantom && !(isFree && s.available === false))) continue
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

// Ціна послуги на дату уроку: з nextPriceFrom діє nextPrice (налаштування послуг в адмінці)
export function effectivePrice(svc, dateStr) {
  if (!svc) return 0
  if (svc.nextPrice != null && svc.nextPriceFrom && dateStr && dateStr >= svc.nextPriceFrom) return svc.nextPrice
  return svc.price || 0
}

// Ціна послуги за ГОДИНУ: послуга «2 год · 1400» — це 700 за годину (functions/pricing.js, hourlyPrice)
export const hourlyPrice = (svc, dateStr) => effectivePrice(svc, dateStr) * 60 / (Number(svc?.duration) > 0 ? Number(svc.duration) : 60)

// Ціна нового запису для учня — одна формула для плитки, кнопки й самого запису (сервер: functions/pricing.js).
// Фіксована ціна слота замінює все; індивідуальна ціна учня — за годину, без знижки; знижка — за кожну годину.
export function lessonQuote({ slots, startMin, hours, service, dateStr, discount = 0, customPrice = null }) {
  let surcharge = 0
  for (let m = startMin; m < startMin + hours * 60; m += 60) surcharge += slotAt(slots, m)?.surcharge || 0
  const tariff = effectivePrice(service, dateStr)
  const fixedPrice = fixedTotal(slots, startMin, hours, sur => customPrice != null ? customPrice + sur : Math.max(0, tariff + sur - Math.max(0, discount)))
  const baseP = Math.round(tariff * hours)
  const totalPrice = fixedPrice != null ? fixedPrice
    : customPrice != null ? Math.round(customPrice * hours) + surcharge
      : discount > 0 ? Math.max(0, baseP + surcharge - discount * hours) : baseP + surcharge
  return { surcharge, fixedPrice, baseP, totalPrice }
}
