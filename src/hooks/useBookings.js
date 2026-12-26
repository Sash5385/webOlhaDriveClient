import { useEffect, useState } from 'react'
import { subscribeMyBookings, getConfirmedSchoolHours, getCompletedHours } from '../firebase/db'
import { kyivToday } from '../utils/date'
import { auth } from '../firebase/config'

export function useBookings(uid, profile) {
  const [bookings, setBookings] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!uid) {
      setBookings([])
      setLoading(false)
      return
    }
    setLoading(true)
    // bookings_by_phone читається лише за номером, підтвердженим SMS (правила БД);
    // номер із профілю не підтверджений — його не використовуємо
    const verifiedPhone = auth.currentUser?.uid === uid ? auth.currentUser.phoneNumber : null
    const unsub = subscribeMyBookings(uid, verifiedPhone, (list) => {
      // Сортуємо: найближчі першими
      list.sort((a, b) => {
        const dateA = new Date(`${a.date}T${a.time || '00:00'}`)
        const dateB = new Date(`${b.date}T${b.time || '00:00'}`)
        return dateA - dateB
      })
      setBookings(list)
      setLoading(false)
    })
    return unsub
  }, [uid])

  const manualHours = profile?.hoursOffset || 0
  const schoolHours = getConfirmedSchoolHours(bookings) + manualHours
  const completedHours = getCompletedHours(bookings)
  const today = kyivToday() // дати уроків — київські, пояс телефона не важить
  const upcoming = bookings.filter(b => b.status !== 'cancelled' && b.date >= today)
  // Історія: усі записи з минулою датою (незалежно від статусу), найновіші першими
  const completed = bookings
    .filter(b => b.date < today)
    .sort((a, b) => new Date(`${b.date}T${b.time || '00:00'}`) - new Date(`${a.date}T${a.time || '00:00'}`))

  // Скасовані уроки, час яких ще не настав: раніше картка просто зникала до самої дати. Перенесені не показуємо.
  const cancelledSoon = bookings.filter(b => b.status === 'cancelled' && b.cancelledBy !== 'reschedule' && b.date >= today)

  return {
    bookings,
    upcoming,
    cancelledSoon,
    completed,
    schoolHours,
    completedHours,
    manualHours,
    loading,
    canBookPrivate: schoolHours >= 40
  }
}
