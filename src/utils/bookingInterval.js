// «Мінімальний інтервал між записами» (Налаштування → Обмеження): true, якщо на дату dateStr не можна
// записатись, бо до іншого уроку учня менше minDays днів. 0 — без обмеження. 1 — один урок на день.
export function tooCloseToBookings(dateStr, bookings, minDays) {
  const min = Number(minDays) || 0
  if (min <= 0 || !dateStr) return false
  const day = d => Date.parse(`${d}T00:00:00Z`) / 86400000
  return (bookings || []).some(b => b && b.date && b.status !== 'cancelled' && Math.abs(day(b.date) - day(dateStr)) < min)
}

export const intervalMessage = (minDays) =>
  Number(minDays) === 1 ? 'Можна мати лише один урок на день' : `Між уроками має бути не менше ${Number(minDays)} дн.`
