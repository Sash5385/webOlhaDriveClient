// «Липкий час» (Налаштування → stickyTimeEnabled): учень бачить лише вільні слоти впритул до зайнятих,
// щоб у розкладі не лишались вікна. Спільне для запису (BookTab) і перенесення (BookingsTab).
export const timeToMin = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0) }

// lunch — обід саме цього дня (utils/lunch.js lunchForDate). Повертає (початок хв, тривалість хв) → чи показувати слот.
export function stickyCheck(slots, settings, lunch) {
  const list = Object.values(slots || {}).filter(s => s?.time)
  const taken = list.filter(s => s.available === false).map(s => { const a = timeToMin(s.time); return [a, a + (s.durMin || 60)] })
  if (!settings?.stickyTimeEnabled || taken.length === 0) return () => true
  const mode = settings.stickyTime || 'both'
  // Перший слот дня й слоти біля обіду не можуть мати сусіда з того боку — їх не ховаємо
  const dayStart = Math.min(...list.map(s => timeToMin(s.time)))
  const lunchStart = lunch?.lunchEnabled ? lunch.lunchStart * 60 : null
  const lunchEnd = lunch?.lunchEnabled ? lunch.lunchEnd * 60 : null
  return (startMin, durMin) => startMin === dayStart
    || (mode !== 'before' && (startMin === lunchEnd || taken.some(([, b]) => startMin === b)))
    || (mode !== 'after' && (startMin + durMin === lunchStart || taken.some(([a]) => startMin + durMin === a)))
}
