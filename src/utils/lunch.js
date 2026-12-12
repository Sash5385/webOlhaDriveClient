// Обідня перерва конкретного дня — той самий порядок, що й в адмінці
// (lunchForDate / computeDayUpdatesFor): обід на дату (admin_settings.dateOverrides,
// type ≠ closed) → розклад дня тижня (weekSchedule) → загальні налаштування → 12–13.
// Чисті функції без React/Firebase — покриті тестами в tests/lunch.test.*

const dowOf = (dateStr) => (new Date(`${dateStr}T12:00:00`).getDay() + 6) % 7 // 0 = Пн

export function lunchForDate(settings, dateStr) {
  const s = settings || {}
  const ov = dateStr ? (s.dateOverrides || []).find(o => o && o.date === dateStr) : null
  const day = ov && ov.type !== 'closed' ? ov : null
  const ws = dateStr ? ((s.weekSchedule || [])[dowOf(dateStr)] || {}) : {}
  return {
    lunchEnabled: day?.lunchEnabled ?? ws.lunchEnabled ?? s.lunchEnabled ?? true,
    lunchStart: day?.lunchStart ?? ws.lunchStart ?? s.lunchStart ?? 12,
    lunchEnd: day?.lunchEnd ?? ws.lunchEnd ?? s.lunchEnd ?? 13,
  }
}

// Чи перетинає урок [time, time + durHours) обід цього дня
export function isBlockedByLunchOn(settings, dateStr, time, durHours = 1) {
  const { lunchEnabled, lunchStart, lunchEnd } = lunchForDate(settings, dateStr)
  if (!lunchEnabled || !(lunchEnd > lunchStart)) return false
  const [h, m] = String(time || '').split(':').map(Number)
  if (!Number.isFinite(h)) return false
  const startMin = h * 60 + (m || 0)
  const endMin = startMin + durHours * 60
  return startMin < lunchEnd * 60 && endMin > lunchStart * 60
}
