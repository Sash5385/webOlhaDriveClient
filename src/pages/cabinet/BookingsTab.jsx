import { RAD } from "../../radius.js";
import { tooCloseToBookings, intervalMessage } from "../../utils/bookingInterval.js";
import { useState, useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useToast } from '../../hooks/useToast'
import { useBackClose } from '../../hooks/useBackButton'
import { waitConnected, NO_CONNECTION, confirmAttendance, cancelBooking, getBooking, createBooking, markSlotsUnavailable, releaseSlotRange, closeOffersInRange, claimSlot, unclaimSlot, saveStudentNote, subscribeSlotsForDate, getAdminSettings, getAdminServices, subscribeMonthAvailability, sendStudentMessage } from '../../firebase/db'
import { parseYMD, getMonthShort, getMonthGrid, getMonthName, formatDateYMD, isPast, isSameDay, formatDateLabel , kyivMs } from '../../utils/date'
import { fixedTotal, ownDurMin, hourlyPrice } from '../../utils/slotPrice'
import { stickyCheck, timeToMin } from '../../utils/sticky'
import { isBlockedByLunchOn, lunchForDate } from '../../utils/lunch'
import { googleCalendarLink, downloadICS, onGoogleCalendarClick } from '../../utils/calendar'
import { useWeekWeather } from '../../utils/weather'
import { WeatherIcon } from '../../utils/weatherIcon'
import './BookingsTab.css'
import './BookTab.css'
import { dbFail } from '../../errorReporter'

function hoursUntilLesson(booking) {
  if (!booking?.date || !booking?.time) return Infinity
  const [h, m] = booking.time.split(':').map(Number)
  const d = parseYMD(booking.date)
  d.setTime(kyivMs(formatDateYMD(d), h, m || 0))
  return (d.getTime() - Date.now()) / 3600000
}

// ─── RESCHEDULE MODAL ────────────────────────────────────────────
function RescheduleModal({ booking, user, profile, otherBookings, onClose, onDone }) {
  useBackClose(true, onClose)
  const { showToast: showModalToast, ToastEl: ModalToastEl } = useToast()
  const isVipStudent = profile?.isVip === true
  const [today] = useState(() => { const d = new Date(); d.setHours(0,0,0,0); return d })
  const [viewMonth, setViewMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1))
  const [selectedDate, setSelectedDate] = useState(null)
  const [slots, setSlots] = useState({})
  const [selectedTime, setSelectedTime] = useState(null)
  // Майстер: 1 — день, 2 — час, 3 — підсумок «було → стане» і підтвердження
  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [adminSettings, setAdminSettings] = useState({ lunchEnabled: true, lunchStart: 12, lunchEnd: 13, studentCanReschedule: true, minChangeHours: 24 })
  const [monthAvail, setMonthAvail] = useState({})
  const [services, setServices] = useState([])

  const durationHours = booking.durationHours || 1
  // Урок, який записав інструктор, без збереженої ціни — знижка з картки учня (як functions/pricing.js)
  const discountHour = Number(booking.discountAmt) || (booking.createdBy === 'admin' && booking.price == null ? Math.max(0, profile?.discount || 0) : 0)

  useEffect(() => {
    getAdminSettings().then(s => setAdminSettings(s)).catch(dbFail('bookings:settings'))
    getAdminServices().then(list => setServices(list)).catch(dbFail('bookings:services'))
  }, [])

  useEffect(() => {
    setMonthAvail({})
    const unsub = subscribeMonthAvailability(viewMonth.getFullYear(), viewMonth.getMonth(), avail => setMonthAvail(avail),
      { isVip: profile?.isVip === true, isPrivate: profile?.studentType === 'private', cutoffHours: Number(adminSettings.bookCutoffHours) || 0 })
    return unsub
  }, [viewMonth, profile?.isVip, profile?.studentType, adminSettings.bookCutoffHours])

  useEffect(() => {
    if (!selectedDate) { setSlots({}); setSelectedTime(null); return }
    setLoading(true)
    const unsub = subscribeSlotsForDate(formatDateYMD(selectedDate), data => {
      setSlots(data || {})
      setLoading(false)
    })
    return unsub
  }, [selectedDate])

  // Обід саме обраного дня (обід на дату → розклад дня → загальний), як у записі й адмінці
  function isBlockedByLunch(time) {
    return isBlockedByLunchOn(adminSettings, selectedDate ? formatDateYMD(selectedDate) : null, time, durationHours)
  }

  function wouldOverlap(time) {
    const [h, m] = time.split(':').map(Number)
    const startMin = h * 60 + m
    const endMin = startMin + durationHours * 60
    // Урок на кілька годин: кожна наступна година має бути серед слотів дня (або час уже розтягнуто майстром)
    if (ownDurMin(slots, startMin) < durationHours * 60) for (let t = startMin + 60; t < endMin; t += 60) {
      if (!slots[`slot${String(Math.floor(t / 60)).padStart(2, '0')}${String(t % 60).padStart(2, '0')}`]) return true
    }
    return Object.values(slots).some(s => {
      if (s.available !== false) return false
      const [sh, sm] = (s.time || '').split(':').map(Number)
      const sMin = sh * 60 + sm
      return sMin >= startMin && sMin < endMin
    })
  }

  function isCutoffBlocked(time) {
    const hrs = adminSettings.bookCutoffHours || 0
    if (!selectedDate) return false
    const [ch, cm] = (time || '0:0').split(':').map(Number)
    const slotDt = new Date(selectedDate)
    slotDt.setTime(kyivMs(formatDateYMD(slotDt), ch, cm || 0))
    return Date.now() + hrs * 60 * 60 * 1000 > slotDt.getTime()
  }

  const slotsList = useMemo(() => { const sticky = stickyCheck(slots, adminSettings, lunchForDate(adminSettings, selectedDate ? formatDateYMD(selectedDate) : null)); return Object.values(slots)
    // Реальні слоти, зокрема :30; у зайнятих — лише початок запису, як на вкладці «Запис»
    .filter(s => s.time && (s.available !== false || s.bookingStart !== false))
    .filter(s => !s.vipOnly || isVipStudent)
    .filter(s => !s.privateOnly || profile?.studentType === 'private')
    .sort((a, b) => (a.time || '').localeCompare(b.time || ''))
    .map(s => ({
      ...s,
      lunchBlocked: !s.lunchOverride && isBlockedByLunch(s.time),
      overlapBlocked: s.available !== false && wouldOverlap(s.time),
      cutoffBlocked: s.available !== false && isCutoffBlocked(s.time),
    }))
    .filter(s => !s.lunchBlocked && !s.cutoffBlocked)
    // «Липкий час» — як у записі; довший за урок слот із фіксованою ціною не пропонуємо: вона за весь слот
    .filter(s => { const at = timeToMin(s.time), own = ownDurMin(slots, at); return s.available === false || (sticky(at, durationHours * 60) && !(s.fixedPrice && own > durationHours * 60)) }) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  , [slots, adminSettings, durationHours, isVipStudent, profile?.studentType, selectedDate])

  // Горизонт запису — той самий, що й у вкладці «Запис»
  const maxDate = new Date(today)
  maxDate.setDate(maxDate.getDate() + (booking.serviceType === 'school' ? (adminSettings.schoolCalendarOpenDays ?? 14) : (adminSettings.calendarOpenDays ?? 30)))

  const days = useMemo(() => getMonthGrid(viewMonth.getFullYear(), viewMonth.getMonth()), [viewMonth])

  // Ціна й надбавка для нового часу. vipBlocked — наступна година запису є VIP-слотом (для не-VIP).
  function calcNewPrice(newDate, time) {
    const [nh, nm] = time.split(':').map(Number)
    const newStartMin = nh * 60 + (nm || 0)
    let newSurcharge = 0, vipBlocked = false
    for (let i = 0; i < durationHours; i++) {
      const slotMin = newStartMin + i * 60
      const key = `slot${String(Math.floor(slotMin / 60)).padStart(2, '0')}${String(slotMin % 60).padStart(2, '0')}`
      newSurcharge += slots[key]?.surcharge || 0
      if (i > 0 && !isVipStudent && slots[key]?.vipOnly) vipBlocked = true
    }
    // Фіксована ціна нового слота або погоджена вручну ціна уроку замінює все (як у functions/pricing.js)
    const customPrice = profile?.customPrice > 0 ? Number(profile.customPrice) : null
    const svc = services.find(s => s.id === booking.serviceId)
    const hourPrice = sur => customPrice != null ? customPrice + sur
      : svc ? Math.max(0, hourlyPrice(svc, newDate) + sur - discountHour)
        : ((booking.price || 0) - (booking.surcharge || 0)) / durationHours + sur
    const manualPrice = fixedTotal(slots, newStartMin, durationHours, hourPrice) || booking.manualPrice || null
    if (manualPrice != null) return { newPrice: manualPrice, newSurcharge: 0, manualPrice, vipBlocked }
    // Індивідуальна ціна учня — за годину, без знижки
    if (customPrice != null) return { newPrice: Math.round(customPrice * durationHours) + newSurcharge, newSurcharge, noDiscount: true, vipBlocked }
    // Ціна: якщо є послуга — перераховуємо за її ціною на НОВУ дату (враховує
    // заплановану зміну ціни, напр. з 1 серпня); інакше — стара ціна + різниця надбавки.
    // Знижка діє на годину — при 2-годинному записі подвоюється тощо.
    const discountAmt = discountHour * durationHours
    const oldSurcharge = booking.surcharge || 0
    let newPrice = booking.price
    if (svc) {
      // тариф — за годину, тож множимо на тривалість (раніше 2-годинний запис після перенесення коштував як 1 год)
      newPrice = Math.max(0, Math.round(hourlyPrice(svc, newDate) * durationHours) + newSurcharge - discountAmt)
    } else if (booking.price != null) {
      // Фіксована знижка вже врахована в booking.price раніше — тут лише
      // додаємо/віднімаємо різницю надбавки, без повторного застосування знижки.
      newPrice = Math.max(0, booking.price + (newSurcharge - oldSurcharge))
    } else if (newSurcharge > 0) {
      newPrice = Math.max(0, newSurcharge - discountAmt)
    }
    return { newPrice, newSurcharge, vipBlocked }
  }

  const handleConfirm = async () => {
    if (!selectedDate || !selectedTime) return
    // Захист від повторного відкриття модалки після того, як вікно переносу
    // вже закрилось (кнопка в списку не встигла перерендеритись disabled) —
    // та саме обмеження, що й на кнопці "📅 Перенести" в списку записів.
    if (adminSettings.studentCanReschedule === false || hoursUntilLesson(booking) < (adminSettings.minChangeHours ?? 24)) {
      showModalToast(`Перенесення доступне не пізніше ніж за ${adminSettings.minChangeHours ?? 24} год до уроку`)
      return
    }
    if (!profile?.noIntervalLimit && tooCloseToBookings(formatDateYMD(selectedDate), otherBookings, adminSettings.minBookingIntervalDays)) {
      showModalToast(intervalMessage(adminSettings.minBookingIntervalDays))
      return
    }
    if (!slotsList.some(s => s.time === selectedTime && s.available !== false && !s.overlapBlocked)) {
      showModalToast('Цей час уже недоступний. Оберіть інший.')
      return
    }
    setSaving(true)
    if (!(await waitConnected())) { setSaving(false); showModalToast(NO_CONNECTION); return }
    try {
      const newDate = formatDateYMD(selectedDate)

      // Перерахунок надбавки за новими слотами + заборона VIP-годин для не-VIP
      const { newPrice, newSurcharge, manualPrice, noDiscount, vipBlocked } = calcNewPrice(newDate, selectedTime)
      if (vipBlocked) {
        showModalToast('Неможливо перенести: наступна година є VIP-слотом')
        setSaving(false)
        return
      }

      // Поки вікно було відкрите, інструктор міг скасувати або посунути цей урок
      const live = await getBooking(user.uid, booking.id)
      if (!live || live.status === 'cancelled' || live.date !== booking.date || live.time !== booking.time) {
        showModalToast('Цей урок щойно змінив інструктор. Закрийте вікно і перевірте записи.')
        setSaving(false)
        return
      }

      // 1. Атомарно займаємо новий слот ДО скасування старого
      const claimed = await claimSlot(newDate, selectedTime)
      if (!claimed) {
        showModalToast('Цей слот щойно зайняли. Оберіть інший час.')
        setSaving(false)
        return
      }
      // Далі — весь час уроку (2+ год): якщо частину щойно зайняли, перенос не починаємо
      const interval = adminSettings.interval || 30
      try {
        await markSlotsUnavailable(newDate, selectedTime, durationHours, interval)
      } catch {
        await unclaimSlot(newDate, selectedTime).catch(() => {})
        showModalToast('Частину цього часу щойно зайняли. Оберіть інший час.')
        setSaving(false)
        return
      }
      // 2. Спочатку створюємо новий запис і лише ПОТІМ скасовуємо старий —
      // якщо створення не вдасться (обрив мережі тощо), учень не лишиться
      // без обох записів, а щойно зайнятий слот звільняємо назад.
      try {
        await createBooking(user.uid, {
          date: newDate,
          time: selectedTime,
          serviceType: booking.serviceType,
          serviceId: booking.serviceId,
          serviceName: booking.serviceName,
          price: newPrice,
          manualPrice: manualPrice ?? undefined,
          surcharge: newSurcharge || undefined,
          discountAmt: (manualPrice != null || noDiscount) ? undefined : (discountHour || undefined),
          durationHours,
          studentName: booking.studentName,
          phone: booking.phone,
          rescheduledFrom: `${booking.date} ${booking.time}`,
          studentNote: booking.studentNote || undefined, // нотатка інструктору переходить на новий час
        })
      } catch (createErr) {
        await releaseSlotRange(newDate, selectedTime, durationHours).catch(() => {})
        // Новий час міг перетинатися зі старим уроком — повертаємо позначку зайнятості старому
        if (newDate === booking.date) await markSlotsUnavailable(booking.date, booking.time, durationHours, interval).catch(() => {})
        throw createErr
      }
      // Запрошення з черги на цей час використано — інакше банер створив би другий урок
      await closeOffersInRange(user.uid, newDate, selectedTime, durationHours).catch(() => {})
      // 3. Скасовуємо старий запис (відновлює старі слоти)
      await cancelBooking(user.uid, booking.id, { isReschedule: true })
      // 4. Закриваємо слоти (фантомні 30-хв + повна тривалість)
      await markSlotsUnavailable(newDate, selectedTime, durationHours, adminSettings.interval || 30)
      onDone()
    } catch (e) {
      showModalToast('Помилка: ' + e.message)
    } finally {
      setSaving(false)
    }
  }

  const summary = step === 3 && selectedDate && selectedTime ? calcNewPrice(formatDateYMD(selectedDate), selectedTime) : null
  const STEP_LABELS = ['Оберіть день', 'Оберіть час', 'Перевірте і підтвердіть']
  // «Сб, 12 грудня» — родовий відмінок місяця для підсумку
  const dayLabel = d => { const t = d.toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1) }

  return createPortal(
    <div className="dialog-backdrop show" onClick={e => e.target.classList.contains('dialog-backdrop') && onClose()} ref={el => el && (el.scrollTop = 0)}>
      {ModalToastEl}
      <div className="dialog">
        <button className="dialog-x" onClick={onClose} aria-label="Закрити">✕</button>
        <div className="dialog-handle" />
        <div className="dialog-title" style={{ fontSize: 16, marginBottom: 4 }}>📅 Перенести урок</div>
        <div style={{ fontSize: 12, color: 'var(--dim)', marginBottom: 14, textAlign: 'center' }}>
          {booking.serviceName} · {formatDateLabel(parseYMD(booking.date))} о {booking.time}
        </div>
        <div data-testid="rs-step" style={{ fontSize: 12, color: 'var(--dim)', marginBottom: 10, textAlign: 'center', fontWeight: 700 }}>
          Крок {step} з 3 · {STEP_LABELS[step - 1]}
        </div>

        {/* КРОК 1 — CALENDAR */}
        {step === 1 && <div className="cal-card" style={{ marginBottom: 14 }}>
          <div className="cal-head">
            <button className="cal-nav-btn" onClick={() => setViewMonth(m => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>‹</button>
            <div className="cal-month">{getMonthName(viewMonth.getMonth())} {viewMonth.getFullYear()}</div>
            <button className="cal-nav-btn" onClick={() => setViewMonth(m => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>›</button>
          </div>
          <div className="cal-weekdays">
            {['Пн','Вт','Ср','Чт','Пт','Сб','Нд'].map(d => <div key={d} className="cal-wd">{d}</div>)}
          </div>
          <div className="cal-days">
            {days.map((d, i) => {
              if (!d) return <div key={i} className="cal-day empty" />
              const disabled = isPast(d) || d > maxDate
              const isToday = isSameDay(d, today)
              const selected = selectedDate && isSameDay(d, selectedDate)
              const isCurrent = d && formatDateYMD(d) === booking.date
              const dateStr = formatDateYMD(d)
              const avail = monthAvail[dateStr]
              const availClass = (!disabled && !isCurrent) ? (avail ? `day-${avail}` : '') : ''
              return (
                <button
                  key={i}
                  data-testid={`rs-day-${dateStr}`}
                  className={`cal-day ${disabled || isCurrent ? 'disabled' : ''} ${isToday ? 'today' : ''} ${selected ? 'selected' : ''} ${availClass}`}
                  onClick={() => { if (disabled || isCurrent) return; if (!selected) { setSelectedDate(d); setSelectedTime(null) } setStep(2) }}
                  disabled={disabled || isCurrent}
                >
                  {d.getDate()}
                </button>
              )
            })}
          </div>
        </div>}

        {/* КРОК 2 — TIME SLOTS */}
        {step === 2 && selectedDate && (
          <>
            <div className="section-title" style={{ marginTop: 0 }}>
              Час · {formatDateLabel(selectedDate)}
            </div>
            {loading ? (
              <div style={{ textAlign:'center', padding:16 }}><div className="spinner" style={{ margin:'0 auto' }} /></div>
            ) : slotsList.length === 0 ? (
              <div style={{ textAlign:'center', color:'var(--dim)', fontSize:13, padding:16 }}>На цю дату немає слотів</div>
            ) : (
              <div className="slots-grid" style={{ marginBottom: 16 }}>
                {slotsList.map(slot => {
                  const unavail = slot.available === false || slot.overlapBlocked
                  const isSelected = selectedTime === slot.time
                  return (
                    <button
                      key={slot.time}
                      data-testid={`rs-slot-${slot.time}`}
                      className={`slot ${unavail ? 'taken' : ''} ${isSelected ? 'selected' : ''}`}
                      onClick={() => { if (!unavail) { setSelectedTime(slot.time); setStep(3) } }}
                      disabled={unavail}
                    >
                      <div className="slot-time">{slot.time}</div>
                    </button>
                  )
                })}
              </div>
            )}
          </>
        )}

        {/* КРОК 3 — ПІДСУМОК */}
        {summary && (
          <div data-testid="rs-summary" className="cal-card" style={{ marginBottom: 14, padding: '12px 14px', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '8px 12px', fontSize: 14, alignItems: 'baseline' }}>
            <span style={{ color: 'var(--dim)', fontSize: 12 }}>Було</span>
            <span style={{ color: 'var(--dim)', textDecoration: 'line-through', minWidth: 0 }}>{dayLabel(parseYMD(booking.date))} · {booking.time}</span>
            <span style={{ color: 'var(--dim)', fontSize: 12 }}>Стане</span>
            <span style={{ color: 'var(--text)', fontWeight: 800, minWidth: 0 }}>{dayLabel(selectedDate)} · {selectedTime}</span>
            {(summary.newPrice != null || booking.price != null) && <>
              <span style={{ color: 'var(--dim)', fontSize: 12 }}>Ціна</span>
              <span style={{ color: 'var(--text)', fontWeight: 700, minWidth: 0 }}>
                {booking.price != null && summary.newPrice !== booking.price
                  ? <><span style={{ color: 'var(--dim)', textDecoration: 'line-through' }}>{booking.price} ₴</span> → {summary.newPrice} ₴</>
                  : `${summary.newPrice ?? booking.price} ₴`}
              </span>
            </>}
          </div>
        )}

        <div className="dialog-actions">
          {step === 1
            ? <button className="dialog-btn secondary" onClick={onClose}>Скасувати</button>
            : <button className="dialog-btn secondary" data-testid="rs-back" onClick={() => setStep(s => s - 1)} disabled={saving}>‹ Назад</button>}
          {step === 3 && (
            <button
              className="dialog-btn primary"
              data-testid="reschedule-confirm"
              onClick={handleConfirm}
              disabled={!selectedDate || !selectedTime || saving}
            >
              {saving ? 'Зберігаємо...' : 'Перенести'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}

// «Запізнююсь» — учень одним натиском пише інструктору в чат (пуш інструктору шле onStudentMessage).
const LATE_MINUTES = [5, 10, 15, 20]

// Відгук у Google: картку ховаємо назавжди після переходу і на 30 днів після «Не зараз»
const GREVIEW_KEY = uid => `googleReview:${uid}`
function googleReviewHidden(uid) {
  try {
    const v = JSON.parse(localStorage.getItem(GREVIEW_KEY(uid)) || 'null')
    if (!v) return false
    if (v.done) return true
    return typeof v.snoozeUntil === 'number' && Date.now() < v.snoozeUntil
  } catch { return false }
}
function setGoogleReviewState(uid, v) {
  try { localStorage.setItem(GREVIEW_KEY(uid), JSON.stringify(v)) } catch { /* приватний режим */ }
}
function snoozeGoogleReview(uid) { setGoogleReviewState(uid, { snoozeUntil: Date.now() + 30 * 86400000 }) }

// ─── MAIN ────────────────────────────────────────────────────────
export default function BookingsTab({ user, profile, bookingsData }) {
  const { upcoming: upcomingRaw, completed: completedRaw, cancelledSoon: cancelledSoonRaw, loading } = bookingsData
  // Урок, який записав інструктор, може не мати назви послуги — беремо її зі списку послуг за serviceId
  const [services, setServices] = useState([])
  useEffect(() => { getAdminServices().then(setServices).catch(dbFail('bookings:services2')) }, [])
  const named = list => (list || []).map(b => (b.serviceName ? b : { ...b, serviceName: services.find(s => s.id === b.serviceId)?.name || 'Урок' }))
  const upcoming = named(upcomingRaw), completed = named(completedRaw), cancelledSoon = named(cancelledSoonRaw)
  // Історія: проведені/очікувані окремо від скасованих (скасовані згорнуті під кнопкою)
  const doneList = completed.filter(b => b.status !== 'cancelled')
  const cancelledList = completed.filter(b => b.status === 'cancelled')
  const [showCancelled, setShowCancelled] = useState(false)
  const [rescheduleBooking, setRescheduleBooking] = useState(null)
  const [cancelConfirmId, setCancelConfirmId] = useState(null)
  const [toast, setToast] = useState(null)
  const [showAllCompleted, setShowAllCompleted] = useState(false)
  const [noteOpenId, setNoteOpenId] = useState(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [confirmingId, setConfirmingId] = useState(null) // запис, присутність на якому саме підтверджується
  const [lateSent, setLateSent] = useState(null) // { id, min } — кому і на скільки вже повідомили про запізнення
  const [lateSending, setLateSending] = useState(false)
  const [gReviewHidden, setGReviewHidden] = useState(() => googleReviewHidden(user?.uid))
  const weather = useWeekWeather()
  const scrolledTo = useRef(null)

  // Перехід із push-нагадування (?confirm=<id>) — прокрутити до запису з кнопкою «Підтверджую»
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('confirm')
    if (!id || !upcoming.some(b => b.id === id)) return
    const el = document.getElementById(`bk-${id}`)
    if (!el || scrolledTo.current === id) return
    scrolledTo.current = id // лише один раз: список оновлюється часто, сторінка не має стрибати
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [upcoming])

  const doConfirm = async (b) => {
    if (confirmingId) return
    setConfirmingId(b.id)
    if (!(await waitConnected())) { setConfirmingId(null); showToast(NO_CONNECTION, 'error'); return }
    try { await confirmAttendance(user.uid, b.id); showToast('Дякуємо! Інструктор побачить підтвердження') }
    catch { showToast('Не вдалося підтвердити', 'error') }
    finally { setConfirmingId(null) }
  }
  const [adminSettings, setAdminSettings] = useState({ studentCanCancel: true, studentCanReschedule: true, minChangeHours: 24 })

  useEffect(() => {
    getAdminSettings().then(s => setAdminSettings(s)).catch(dbFail('bookings:settings2'))
  }, [])

  const changeWindowHours = adminSettings.minChangeHours ?? 24

  const sendLate = async (b, min) => {
    if (lateSending) return
    setLateSending(true)
    if (!(await waitConnected())) { setLateSending(false); showToast(NO_CONNECTION, 'error'); return }
    try {
      await sendStudentMessage(user.uid, `⏱ Запізнююсь на ${min} хв на урок о ${b.time}. Вибачте!`)
      setLateSent({ id: b.id, min })
      showToast('Інструктора повідомлено')
    } catch {
      showToast('Не вдалося надіслати', 'error')
    } finally {
      setLateSending(false)
    }
  }

  const googleReviewUrl = typeof adminSettings.googleReviewUrl === 'string' && /^https:\/\//i.test(adminSettings.googleReviewUrl)
    ? adminSettings.googleReviewUrl : ''
  const googleReviewAfter = Number(adminSettings.googleReviewAfter) > 0 ? Number(adminSettings.googleReviewAfter) : 5
  const lessonsDone = doneList.filter(b => b.status === 'confirmed').length
  const showGoogleReview = !!googleReviewUrl && !gReviewHidden && lessonsDone >= googleReviewAfter

  const toastTimer = useRef(null)
  const showToast = (msg, type = 'success') => {
    setToast({ msg, type })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3200)
  }

  const handleCancel = async (booking) => {
    if (adminSettings.studentCanCancel === false) {
      showToast('Самостійна відміна вимкнена. Зверніться до інструктора.', 'error')
      return
    }
    if (hoursUntilLesson(booking) < changeWindowHours) {
      showToast(`Скасувати урок можна не пізніше ніж за ${changeWindowHours} год до початку. Зверніться до інструктора.`, 'error')
      return
    }
    if (cancelConfirmId !== booking.id) {
      setCancelConfirmId(booking.id)
      return
    }
    setCancelConfirmId(null)
    if (!(await waitConnected())) { showToast(NO_CONNECTION, 'error'); return }
    try {
      await cancelBooking(user.uid, booking.id)
      showToast(`Урок ${formatDateLabel(parseYMD(booking.date))} о ${booking.time} скасовано`)
    } catch (e) {
      showToast('Помилка: ' + e.message, 'error')
    }
  }

  const renderCard = (b, isPast = false) => {
    const d = parseYMD(b.date)
    const endTime = b.time && b.durationHours
      ? (() => {
          const [h, m] = b.time.split(':').map(Number)
          const total = h * 60 + (m || 0) + b.durationHours * 60
          return `${String(Math.floor(total / 60)).padStart(2,'0')}:${String(total % 60).padStart(2,'0')}`
        })()
      : null
    const cancelLocked = adminSettings.studentCanCancel === false || hoursUntilLesson(b) < changeWindowHours
    const rescheduleLocked = adminSettings.studentCanReschedule === false || hoursUntilLesson(b) < changeWindowHours
    const statusClass = b.status === 'confirmed' ? 'status-confirmed'
      : b.status === 'cancelled' ? 'status-cancelled' : 'status-pending'
    const statusText = b.status === 'confirmed' ? (isPast ? 'Завершено' : 'Підтверджено')
      : b.status === 'cancelled' ? 'Скасовано' : 'Очікує'

    return (
      <div key={b.id} id={`bk-${b.id}`} className="booking-card" data-testid={`booking-${b.id}`} data-status={b.status} style={isPast ? {opacity:0.6} : {}}>
        <div className="booking-date">
          <div className="booking-day">{d.getDate()}</div>
          <div className="booking-mon">{getMonthShort(d.getMonth())}</div>
        </div>
        <div className="booking-body">
          <div className="booking-time" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}}>
            <span>{b.time}{endTime ? ` — ${endTime}` : ''}</span>
            {!isPast && b.status !== 'cancelled' && weather[b.date] && (
              <span data-testid={`weather-${b.id}`} style={{display:'inline-flex',alignItems:'center',gap:5,fontSize:12,fontWeight:700,whiteSpace:'nowrap'}}>
                <WeatherIcon kind={weather[b.date].kind} size={18}/>{weather[b.date].rangeText}
              </span>
            )}
          </div>
          <div className="booking-type">
            {b.serviceType === 'school' ? '🎓' : '🚙'} {b.serviceName} · {b.durationHours || 1}{'\u00A0'}год
            {(() => {
              // manualPrice — свідомий override адміна (кнопка "Редагувати ціну і
              // час"), замінює весь розрахунок цілком, без додавання надбавки.
              const total = b.manualPrice != null ? b.manualPrice : (b.price || 0) // надбавка вже входить у price
              return total > 0 && (
                <span style={{marginLeft:6, color:'var(--gold)', fontWeight:700}}>
                  {total} ₴{(b.manualPrice == null && b.surcharge > 0) ? ` (+${b.surcharge}₴)` : ''}
                </span>
              )
            })()}
          </div>
          <div className="booking-meta">📍 Верховинна, 44</div>
          {!isPast && b.status !== 'cancelled' && hoursUntilLesson(b) <= 3 && hoursUntilLesson(b) > -(b.durationHours || 1) && (
            <div data-testid="late-row" style={{marginTop:6}}>
              <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}}>
                <span style={{fontSize:12,fontWeight:800,color:'var(--text)',marginRight:2}}>⏱ Запізнююсь</span>
                {LATE_MINUTES.map(min => {
                  const sent = lateSent?.id === b.id && lateSent.min === min
                  return (
                    <button key={min} data-testid={`late-${min}`} disabled={lateSending} onClick={() => sendLate(b, min)} style={{
                      padding:'7px 11px',borderRadius:RAD.sm,border:'1px solid rgba(255,255,255,0.12)',cursor:'pointer',fontFamily:'inherit',
                      fontSize:12,fontWeight:800,
                      background: sent ? 'rgba(76,175,80,0.18)' : 'rgba(251,191,36,0.1)',
                      color: sent ? '#4caf50' : 'var(--text)',
                    }}>{min} хв</button>
                  )
                })}
              </div>
              {lateSent?.id === b.id && (
                <div style={{fontSize:11,color:'var(--dim)',marginTop:5}}>Інструктор отримав: запізнююсь на {lateSent.min} хв</div>
              )}
            </div>
          )}
          {(b.status === 'confirmed' || b.status === 'cancelled') && (
            <div className={`booking-status ${statusClass}`}>{statusText}</div>
          )}
{isPast && b.status !== 'cancelled' && (b.lessonRating >= 1 || b.lessonNote) && (
            <div style={{marginTop:6,padding:'7px 10px',borderRadius:RAD.sm,
              background:'rgba(251,191,36,0.08)',border:'1px solid rgba(251,191,36,0.25)',
              fontSize:11,color:'var(--text)',lineHeight:1.5,wordBreak:'break-word'}}>
              <span style={{fontSize:11,fontWeight:700,color:'#fbbf24',display:'block',marginBottom:2}}>Оцінка інструктора</span>
              {b.lessonRating >= 1 && <span style={{fontSize:15,letterSpacing:1,color:'#fbbf24'}}>{'★'.repeat(Math.min(5, Math.round(b.lessonRating)))}{'☆'.repeat(5 - Math.min(5, Math.round(b.lessonRating)))}</span>}
              {b.lessonNote && <div>{b.lessonNote}</div>}
            </div>
          )}
          {/* Підтвердження присутності — за 48 год до уроку (нагадування за 24 і 2 год ведуть сюди) */}
          {!isPast && b.status !== 'cancelled' && !b.studentConfirmed && hoursUntilLesson(b) > 0 && hoursUntilLesson(b) <= 48 && (
            <button data-testid={`confirm-${b.id}`} disabled={confirmingId === b.id} onClick={() => doConfirm(b)}
              style={{marginTop:6,maxWidth:'100%',boxSizing:'border-box',textAlign:'left',lineHeight:1.25,padding:'9px 10px',borderRadius:RAD.sm,border:'1px solid rgba(76,175,80,0.5)',background:'rgba(76,175,80,0.14)',color:'var(--text)',fontWeight:700,fontSize:13,cursor:'pointer',fontFamily:'inherit',display:'inline-flex',alignItems:'center',gap:6}}>
              ✓ {confirmingId === b.id ? 'Підтверджую…' : 'Підтверджую, буду'}
            </button>
          )}
                    {!isPast && b.status !== 'cancelled' && b.studentConfirmed && (
            <div className="booking-meta" style={{ color: '#4caf50', marginTop: 4 }}>
              ✓ Ви підтвердили присутність
            </div>
          )}
          {!isPast && b.status !== 'cancelled' && (cancelLocked || rescheduleLocked) && (
            <div className="booking-meta" style={{ color: 'var(--dim)', marginTop: 4 }}>
              ⏳ Зміни/скасування — не пізніше ніж за {changeWindowHours} год
            </div>
          )}
          {!isPast && b.status !== 'cancelled' && (
            <div className="booking-cal-row">
              <a href={googleCalendarLink(b)} onClick={e => onGoogleCalendarClick(e, b)} target="_blank" rel="noopener noreferrer" className="cal-add-btn">
                Google Calendar
              </a>
              <button className="cal-add-btn" onClick={() => downloadICS(b)}>
                Apple Calendar
              </button>
            </div>
          )}
          {!isPast && b.status !== 'cancelled' && (
            <div style={{marginTop:6}}>
              {noteOpenId === b.id ? (
                <div>
                  <textarea
                    value={noteDraft}
                    onChange={e=>setNoteDraft(e.target.value)}
                    placeholder="Що хочете відпрацювати на уроці?"
                    maxLength={150}
                    rows={2}
                    style={{width:'100%',padding:'8px 10px',borderRadius:RAD.sm,border:'1px solid rgba(99,211,120,0.25)',background:'rgba(99,211,120,0.05)',color:'var(--text)',fontSize:12,fontFamily:'inherit',resize:'none',boxSizing:'border-box',outline:'none',marginBottom:5}}
                  />
                  <div style={{display:'flex',gap:6}}>
                    <button onClick={()=>{saveStudentNote(user.uid,b.id,noteDraft.trim()).catch(dbFail('bookings:note', 'Нотатку не збережено'));setNoteOpenId(null);}} style={{flex:1,padding:'5px 10px',borderRadius:RAD.sm,border:'none',cursor:'pointer',background:'rgba(99,211,120,0.15)',color:'#63d37b',fontSize:12,fontWeight:700,fontFamily:'inherit'}}>Зберегти</button>
                    <button onClick={()=>setNoteOpenId(null)} style={{padding:'5px 10px',borderRadius:RAD.sm,border:'none',cursor:'pointer',background:'rgba(255,255,255,0.06)',color:'var(--dim)',fontSize:12,fontFamily:'inherit'}}>✕</button>
                  </div>
                </div>
              ) : (
                <button onClick={()=>{setNoteOpenId(b.id);setNoteDraft(b.studentNote||'');}} style={{fontSize:11,padding:'3px 10px',borderRadius:RAD.sm,border:'1px dashed rgba(99,211,120,0.25)',background:'none',color:'var(--dim)',cursor:'pointer',fontFamily:'inherit'}}>
                  {b.studentNote ? `💬 ${b.studentNote}` : '💬 Нотатка інструктору'}
                </button>
              )}
            </div>
          )}
        </div>
        {!isPast && b.status !== 'cancelled' && (
          <div className="booking-actions">
            <button
              className="action-btn"
              data-testid="reschedule-btn"
              title={rescheduleLocked ? `Перенесення доступне не пізніше ніж за ${changeWindowHours} год` : 'Перенести'}
              onClick={() => !rescheduleLocked && setRescheduleBooking(b)}
              disabled={rescheduleLocked}
              style={rescheduleLocked ? { opacity: 0.4 } : {}}
            >📅</button>
            {cancelConfirmId === b.id ? (
              <>
                <button className="action-btn" data-testid="cancel-yes" style={{ color: '#e53935', fontSize: 11, padding: '2px 6px' }} onClick={() => handleCancel(b)}>Так</button>
                <button className="action-btn" style={{ fontSize: 11, padding: '2px 6px' }} onClick={() => setCancelConfirmId(null)}>Ні</button>
              </>
            ) : (
              <button
                className="action-btn"
                data-testid="cancel-btn"
                title={cancelLocked ? `Скасування доступне не пізніше ніж за ${changeWindowHours} год` : 'Скасувати'}
                onClick={() => handleCancel(b)}
                disabled={cancelLocked}
                style={cancelLocked ? { opacity: 0.4 } : {}}
              >✕</button>
            )}
          </div>
        )}
        {isPast && (() => {
          const lessonBadges = Object.values(profile?.badges || {}).filter(bd => bd.bookingId === b.id)
          if (!lessonBadges.length) return null
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flexShrink: 0, alignItems: 'center' }}>
              {lessonBadges.map((bd, i) => (
                <span key={i} title={bd.label} style={{ fontSize: 18, lineHeight: 1 }}>{bd.icon}</span>
              ))}
            </div>
          )
        })()}
      </div>
    )
  }

  if (loading) {
    return <div style={{textAlign:'center', padding:'60px'}}><div className="spinner" style={{margin:'0 auto'}}></div></div>
  }

  return (
    <div className="fade-up">
      {upcoming.length === 0 && completed.length === 0 && cancelledSoon.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-emoji">📅</div>
          <div className="empty-state-title">Поки нема записів</div>
          <div className="empty-state-desc">Перейди на вкладку Запис і вибери час уроку</div>
        </div>
      ) : (
        <>
          {showGoogleReview && (
            <div data-testid="google-review-card" style={{borderRadius:RAD.lg,background:'rgba(251,191,36,0.08)',border:'1px solid rgba(251,191,36,0.3)',padding:'14px 16px',marginBottom:16}}>
              <div style={{fontSize:14,fontWeight:800,color:'var(--text)',marginBottom:4}}>Подобаються уроки?</div>
              <div style={{fontSize:12,color:'var(--dim)',lineHeight:1.45,marginBottom:10}}>Залиште, будь ласка, відгук на Google Картах. Це допомагає іншим знайти інструктора.</div>
              <div style={{display:'flex',gap:8}}>
                <a data-testid="google-review-go" href={googleReviewUrl} target="_blank" rel="noopener noreferrer"
                  onClick={() => { setGoogleReviewState(user.uid, { done: true }); setGReviewHidden(true) }}
                  style={{flex:1,textAlign:'center',padding:'9px 12px',borderRadius:RAD.sm,background:'linear-gradient(145deg,#fbbf24,#d97706)',color:'#1f1300',fontSize:13,fontWeight:800,textDecoration:'none'}}>
                  Залишити відгук
                </a>
                <button data-testid="google-review-later"
                  onClick={() => { snoozeGoogleReview(user.uid); setGReviewHidden(true) }}
                  style={{padding:'9px 12px',borderRadius:RAD.sm,border:'1px solid rgba(255,255,255,0.12)',background:'transparent',color:'var(--dim)',fontSize:13,fontWeight:700,fontFamily:'inherit',cursor:'pointer'}}>
                  Не зараз
                </button>
              </div>
            </div>
          )}
          {upcoming.length > 0 && (
            <>
              <div className="section-title" style={{ fontSize: 14, fontWeight: 800, color: '#fff', textAlign: 'center' }}>Найближчі</div>
              {upcoming.map(b => renderCard(b))}
            </>
          )}
          {cancelledSoon.length > 0 && (
            <>
              <div className="section-title" style={{ fontSize: 14, fontWeight: 800, color: '#fff', textAlign: 'center' }}>Скасовані</div>
              {cancelledSoon.map(b => renderCard(b, true))}
            </>
          )}
          {completed.length > 0 && (
            <>
              <div className="section-title" style={{ fontSize: 14, fontWeight: 800, color: '#fff', textAlign: 'center' }}>Завершені ({doneList.length})</div>
              {(showAllCompleted ? doneList : doneList.slice(0, 10)).map(b => renderCard(b, true))}
              {cancelledList.length > 0 && (
                <button
                  onClick={() => setShowCancelled(v => !v)}
                  style={{
                    display:'block', width:'100%', margin:'8px 0 16px', padding:'10px 16px',
                    borderRadius:RAD.md, border:'1px solid rgba(255,255,255,0.1)',
                    background:'rgba(255,255,255,0.04)', color:'var(--dim)',
                    fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'inherit',
                  }}
                >
                  {showCancelled ? '▲ Сховати скасовані' : `▼ Показати скасовані (${cancelledList.length})`}
                </button>
              )}
              {showCancelled && cancelledList.map(b => renderCard(b, true))}
              {doneList.length > 10 && (
                <button
                  onClick={() => setShowAllCompleted(v => !v)}
                  style={{
                    display:'block', width:'100%', marginTop:8, padding:'10px 16px',
                    borderRadius:RAD.md, border:'1px solid rgba(255,255,255,0.1)',
                    background:'rgba(255,255,255,0.04)', color:'var(--dim)',
                    fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'inherit',
                  }}
                >
                  {showAllCompleted ? '▲ Сховати' : `▼ Показати всі (${doneList.length})`}
                </button>
              )}
            </>
          )}
        </>
      )}

      {rescheduleBooking && (
        <RescheduleModal
          booking={rescheduleBooking}
          otherBookings={[...upcoming, ...completed].filter(b => b.id !== rescheduleBooking.id)}
          user={user}
          profile={profile}
          onClose={() => setRescheduleBooking(null)}
          onDone={() => { setRescheduleBooking(null); showToast('Урок перенесено') }}
        />
      )}

      {toast && (
        <div style={{
          position:'fixed', bottom:'calc(90px + env(safe-area-inset-bottom, 0px))', left:'50%', transform:'translateX(-50%)',
          background:'var(--surface)', color: toast.type === 'error' ? 'var(--accent)' : 'var(--green)',
          padding:'11px 18px', borderRadius:RAD.md, fontSize:13, fontWeight:600,
          boxShadow:'var(--shadow)', zIndex:9999, maxWidth:340, width:'calc(100% - 32px)',
          borderLeft: `3px solid ${toast.type === 'error' ? 'var(--accent)' : 'var(--green)'}`,
          animation:'fadeInUp .2s ease', pointerEvents:'none',
        }}>
          {toast.type !== 'error' && '✓ '}{toast.msg}
        </div>
      )}
    </div>
  )
}
