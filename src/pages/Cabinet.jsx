import PushBanner from './cabinet/PushBanner'
import { removePushToken } from '../firebase/push'
import { RAD } from "../radius.js";
import { useState, useEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTheme, isFogOn, applyFog, FOG_KEY } from '../hooks/useTheme'
import { useToast } from '../hooks/useToast'
import { useBookings } from '../hooks/useBookings'
import { useBackClose } from '../hooks/useBackButton'
import { signOut } from '../firebase/auth'
import { subscribeQueueOffers, clearQueueOffer, claimQueueOffer, waitConnected, NO_CONNECTION, declineQueueOffer, subscribeDirectUnread, markDirectChatRead, subscribeNotifications, subscribeUserQueue, isBookingPast } from '../firebase/db'

import BookTab from './cabinet/BookTab'
import BookingsTab from './cabinet/BookingsTab'
import ProgressTab from './cabinet/ProgressTab'
import ProfileTab from './cabinet/ProfileTab'
import ChatTab from './cabinet/ChatTab'
import NotifTab from './cabinet/NotifTab'
import QueueTab from './cabinet/QueueTab'
import ReviewModal from './cabinet/ReviewModal'

import { formatDateLabel } from '../utils/date'
import { useMosaicSwitch, MosaicOverlay } from '../mosaic'
import './Cabinet.css'

const TAB_COMPONENT_KEYS = ['book', 'bookings', 'progress', 'queue', 'chat', 'notifications', 'profile']

const TITLES = {
  book: 'Записатись',
  bookings: 'Мої записи',
  progress: 'Прогрес',
  queue: 'Черга',
  chat: 'Чат',
  notifications: 'Повідомлення',
  profile: 'Профіль'
}

export default function Cabinet({ user, profile, onProfileUpdate }) {
  useTheme()
  const { showToast, ToastEl } = useToast()
  const loc = useLocation()
  const nav = useNavigate()
  const bookingsData = useBookings(user?.uid, profile)

  // Визначаємо активну вкладку з URL
  const path = loc.pathname.replace('/cabinet', '').replace('/', '')
  const activeTab = path || 'book'
  // Примусове оновлення — скидає service worker і кеш перед перезавантаженням,
  // щоб гарантовано підтягнути нову версію (кнопка "Оновити" в топбарі).
  const forceUpdate = async () => {
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.() || []
      // Push SW (/firebase-push/) лишаємо — інакше зникає підписка на сповіщення
      await Promise.all(regs.filter(r => !(r.scope || '').includes('firebase-push')).map(r => r.unregister()))
      if (window.caches) {
        const keys = await caches.keys()
        await Promise.all(keys.map(k => caches.delete(k)))
      }
    } finally {
      window.location.reload()
    }
  }


  const [displayedTab, mosaicPhase] = useMosaicSwitch(activeTab, 0.5)

  // Невідомий шлях під /cabinet/* (раніше — <Route path="*" element={<Navigate .../>}/>)
  useEffect(() => {
    if (!TAB_COMPONENT_KEYS.includes(activeTab)) nav('/cabinet', { replace: true })
  }, [activeTab])

  // Параметри з push-сповіщення: ?date=2026-06-06&time=12:00
  const notifParams = useMemo(() => {
    const p = new URLSearchParams(loc.search)
    const date = p.get('date')
    const time = p.get('time')
    return date ? { date, time } : null
  }, [loc.search])

  const [userQueue, setUserQueue] = useState([])
  const [allOffers, setAllOffers] = useState({})
  // Час для строку запрошень: «ще N хв» цокає, а прострочені зникають самі
  const [now, setNow] = useState(() => Date.now())
  const queueOffers = useMemo(() => Object.fromEntries(Object.entries(allOffers).filter(([, o]) => o?.until > now)), [allOffers, now])
  useEffect(() => {
    if (!Object.keys(allOffers).length) return
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [allOffers])
  const [selectedOffer, setSelectedOffer] = useState(null)
  useBackClose(!!selectedOffer, () => setSelectedOffer(null))
  const [offerSubmitting, setOfferSubmitting] = useState(false)
  const [unreadChat, setUnreadChat] = useState(0)

  // Автопропозиція відгуку — одразу як урок фактично закінчився (isBookingPast
  // рахує за часом завершення, а не по календарній даті). bookingsData.completed
  // тут навмисно НЕ використовуємо — той список вважає урок "минулим" лише
  // з наступного календарного дня, тож відгук за сьогоднішній урок не
  // пропонувався б аж до завтра. reviewDismissed скидається при
  // перезавантаженні застосунку, тож пропозиція просто повернеться наступного
  // разу, а не спамитиме зараз.
  const [reviewBooking, setReviewBooking] = useState(null)
  const [reviewDismissed, setReviewDismissed] = useState(() => new Set())
  useEffect(() => {
    if (reviewBooking) return
    // ?review=<bookingId> з пушу «Оцініть урок» — відкриваємо форму саме цього уроку
    const reqId = new URLSearchParams(loc.search).get('review')
    const requested = reqId && bookingsData.bookings.find(b => b.id === reqId && b.status !== 'cancelled' && !b.reviewed && !reviewDismissed.has(b.id))
    if (requested) { setReviewBooking(requested); return }
    // Сама пропозиція — одна за запуск і лише про нещодавній урок (останні 3 дні)
    if (reviewDismissed.size) return
    const recentFrom = Date.now() - 3 * 86400000
    const candidate = bookingsData.bookings
      .filter(b => b.status === 'confirmed' && isBookingPast(b) && !b.reviewed && new Date(`${b.date}T${b.time || '00:00'}`) > recentFrom)
      .sort((a, b) => new Date(`${b.date}T${b.time || '00:00'}`) - new Date(`${a.date}T${a.time || '00:00'}`))[0]
    if (candidate) setReviewBooking(candidate)
  }, [bookingsData.bookings, reviewDismissed, reviewBooking, loc.search])

  const lsKey = user?.uid ? `lastSeenBookingsTs_${user.uid}` : null
  const [lastSeenTs, setLastSeenTs] = useState(() =>
    lsKey ? Number(localStorage.getItem(lsKey) || 0) : 0
  )

  const notifLsKey = user?.uid ? `lastSeenNotifTs_${user.uid}` : null
  const [lastSeenNotifTs, setLastSeenNotifTs] = useState(() =>
    notifLsKey ? Number(localStorage.getItem(notifLsKey) || 0) : 0
  )
  const [allNotifs, setAllNotifs] = useState([])

  const newBookings = useMemo(
    () => bookingsData.upcoming.filter(b => (b.createdAt || 0) > lastSeenTs).length,
    [bookingsData.upcoming, lastSeenTs]
  )

  const unreadNotifs = useMemo(
    () => allNotifs.filter(n => (n.ts || 0) > lastSeenNotifTs).length,
    [allNotifs, lastSeenNotifTs]
  )

  const bellCount = unreadChat + newBookings + unreadNotifs

  const markBookingsSeen = () => {
    if (!lsKey) return
    const now = Date.now()
    localStorage.setItem(lsKey, now)
    setLastSeenTs(now)
  }

  const markNotifsSeen = () => {
    if (!notifLsKey) return
    const now = Date.now()
    localStorage.setItem(notifLsKey, now)
    setLastSeenNotifTs(now)
  }

  useEffect(() => {
    if (!user?.uid) return
    return subscribeDirectUnread(user.uid, setUnreadChat)
  }, [user?.uid])

  useEffect(() => {
    if (!user?.uid) return
    return subscribeNotifications(user.uid, setAllNotifs)
  }, [user?.uid])

  const handleBellClick = () => {
    if (unreadNotifs > 0) {
      markNotifsSeen()
      switchTab('notifications')
    } else if (unreadChat > 0) {
      if (user?.uid) markDirectChatRead(user.uid)
      switchTab('chat')
    } else {
      markBookingsSeen()
      switchTab('bookings')
    }
  }

  useEffect(() => {
    if (!user?.uid) return
    return subscribeUserQueue(user.uid, slots => {
      setUserQueue(slots.filter(s => s.status !== 'booked' && s.status !== 'declined'))
    })
  }, [user?.uid])

  useEffect(() => {
    if (!user?.uid) return
    return subscribeQueueOffers(user.uid, offers => { setNow(Date.now()); setAllOffers(offers) })
  }, [user?.uid])

  const handleClaimOffer = async () => {
    if (!selectedOffer || !user?.uid) return
    setOfferSubmitting(true)
    if (!(await waitConnected())) { setOfferSubmitting(false); showToast(NO_CONNECTION); return }
    try {
      await claimQueueOffer(user.uid, selectedOffer.slotKey, selectedOffer.offer, profile)
      showToast(`✅ Вас записано: ${formatDateLabel(new Date(selectedOffer.offer.date + 'T12:00:00'))} о ${selectedOffer.offer.time}`)
      setSelectedOffer(null)
    } catch (e) {
      showToast('Помилка: ' + e.message)
    } finally {
      setOfferSubmitting(false)
    }
  }

  const handleDeclineOffer = async () => {
    if (!selectedOffer || !user?.uid) return
    setOfferSubmitting(true)
    try {
      await declineQueueOffer(user.uid, selectedOffer.slotKey, selectedOffer.offer.date, selectedOffer.offer.time)
      setSelectedOffer(null)
    } catch (e) {
      showToast('Помилка: ' + e.message)
    } finally {
      setOfferSubmitting(false)
    }
  }

  const switchTab = (tab) => {
    if (tab === 'bookings') markBookingsSeen()
    nav(`/cabinet/${tab === 'book' ? '' : tab}`)
    window.scrollTo(0, 0)
  }

  // Свайп вліво/вправо для перемикання вкладок (той самий порядок, що й у нижній навігації)
  const SWIPE_TABS = ['bookings', 'queue', 'book', 'chat', 'notifications']
  const touchStartRef = useRef(null)
  const handleContentTouchStart = (e) => {
    const t = e.touches[0]
    touchStartRef.current = { x: t.clientX, y: t.clientY }
  }
  const handleContentTouchEnd = (e) => {
    const start = touchStartRef.current
    touchStartRef.current = null
    if (!start) return
    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    const idx = SWIPE_TABS.indexOf(activeTab)
    if (idx === -1) return
    if (dx < 0 && idx < SWIPE_TABS.length - 1) switchTab(SWIPE_TABS[idx + 1])
    else if (dx > 0 && idx > 0) switchTab(SWIPE_TABS[idx - 1])
  }

  const handleLogout = async () => {
    if (!window.confirm('Вийти з акаунту?')) return
    localStorage.setItem('redirectAfterLogin', loc.pathname)
    await removePushToken(user?.uid)
    await signOut()
    nav('/', { replace: true })
  }

  // Стиль «Туман» — перемикач у верхній панелі (раніше був у Профілі)
  const [fog, setFog] = useState(isFogOn)
  const toggleFog = () => {
    const next = !fog
    setFog(next)
    applyFog(next)
    try { localStorage.setItem(FOG_KEY, next ? 'on' : 'off') } catch { /* приватний режим */ }
  }

  return (
    <div className="cabinet-page">

      {/* TOP BAR */}
      <header className="cab-topbar">
        <div style={{display:'flex',gap:4,flexShrink:0}}>
          <button className="cab-icon-btn" onClick={() => nav(-1)} aria-label="Назад">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <button className="cab-icon-btn" onClick={() => nav(1)} aria-label="Вперед">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
          <button className="cab-icon-btn" onClick={() => nav('/home')} aria-label="На головну">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5z"/><polyline points="9 21 9 12 15 12 15 21"/></svg>
          </button>
          <button className="cab-icon-btn" onClick={() => switchTab('profile')} aria-label="Профіль"
            style={activeTab === 'profile' ? { color: 'var(--accent)' } : undefined}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>
          </button>
        </div>
        <div className="cab-title">{TITLES[activeTab] || 'Кабінет'}</div>
        <div className="cab-actions">
          <button className="cab-icon-btn" onClick={toggleFog} aria-label="Стиль «Туман»" title="Стиль «Туман»"
            style={fog ? { color: 'var(--accent)' } : undefined}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17.5 10a5.5 5.5 0 0 0-10.7-1.5A4 4 0 0 0 7 16.5h10.5a3.25 3.25 0 0 0 0-6.5z" transform="translate(0 -2)"/>
              <line x1="4" y1="20" x2="14" y2="20"/><line x1="9" y1="23" x2="20" y2="23" transform="translate(0 -1)"/>
            </svg>
          </button>
          <button className="cab-icon-btn" onClick={forceUpdate} aria-label="Оновити">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="23 4 23 10 17 10"/>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
            </svg>
          </button>
          <button className="cab-icon-btn" onClick={handleBellClick}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0"/>
            </svg>
            {bellCount > 0 && (
              <div className="badge">{bellCount}</div>
            )}
          </button>
          <button className="cab-icon-btn" onClick={handleLogout} aria-label="Вийти з акаунту">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <polyline points="16 17 21 12 16 7"/>
              <line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
          </button>
        </div>
      </header>

      {/* QUEUE OFFER BANNERS */}
      {Object.entries(queueOffers).map(([slotKey, offer]) => {
        const minsLeft = Math.max(0, Math.round((offer.until - now) / 60000))
        return (
          <div key={slotKey} data-testid={`offer-${offer.time}`} onClick={() => setSelectedOffer({ slotKey, offer })}
            style={{
              margin:'6px 12px 0', padding:'10px 14px', borderRadius:RAD.md, cursor:'pointer',
              background:'linear-gradient(135deg,rgba(99,211,120,0.2),rgba(99,211,120,0.08))',
              border:'1.5px solid rgba(99,211,120,0.5)',
              display:'flex', alignItems:'center', gap:10,
            }}>
            <span style={{fontSize:20}}>🎉</span>
            <div style={{flex:1}}>
              <div style={{fontSize:13, fontWeight:800, color:'var(--green)'}}>{offer.shared ? 'Звільнилось місце — хто перший підтвердить' : 'Слот зарезервовано для вас!'}</div>
              <div style={{fontSize:11, color:'var(--dim)', marginTop:2}}>
                {formatDateLabel(new Date(offer.date + 'T12:00:00'))} о {offer.time} · ще {minsLeft} хв
              </div>
            </div>
            <div style={{fontSize:11, fontWeight:700, color:'var(--green)'}}>Підтвердити →</div>
          </div>
        )
      })}

      {/* PUSH: кнопка дозволу (iOS вимагає натискання) */}
      <PushBanner user={user} />

      {/* CONTENT */}
      <div
        className={`cab-content${displayedTab === 'chat' ? ' cab-content--chat' : ''}`}
        onTouchStart={handleContentTouchStart}
        onTouchEnd={handleContentTouchEnd}
        style={{ position: 'relative' }}
      >
        <div className="fade-up" key={displayedTab} style={displayedTab === 'chat' ? { display:'flex', flexDirection:'column', flex:1, minHeight:0 } : undefined}>
          {displayedTab === 'book' && <BookTab user={user} profile={profile} bookingsData={bookingsData} notifParams={notifParams} />}
          {displayedTab === 'bookings' && <BookingsTab user={user} profile={profile} bookingsData={bookingsData} />}
          {displayedTab === 'progress' && <ProgressTab user={user} profile={profile} bookingsData={bookingsData} />}
          {displayedTab === 'queue' && <QueueTab user={user} offers={queueOffers} />}
          {displayedTab === 'chat' && <ChatTab user={user} profile={profile} />}
          {displayedTab === 'notifications' && <NotifTab user={user} onSeen={markNotifsSeen} />}
          {displayedTab === 'profile' && <ProfileTab user={user} profile={profile} bookingsData={bookingsData} onProfileUpdate={onProfileUpdate} />}
        </div>
        <MosaicOverlay phase={mosaicPhase} tileColor="var(--bg-deep)" speed={0.5}/>
      </div>

      {/* BOTTOM NAV */}
      <nav className="botnav">
        <div className="botnav-inner">
        <button className={`botnav-btn ${activeTab === 'bookings' ? 'active' : ''}`} onClick={() => switchTab('bookings')}>
          <div className="botnav-ico">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="8" y1="6" x2="21" y2="6"/>
              <line x1="8" y1="12" x2="21" y2="12"/>
              <line x1="8" y1="18" x2="21" y2="18"/>
              <circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>
            </svg>
          </div>
          <div className="botnav-lbl">Записи</div>
          {newBookings > 0 && (
            <div className="botnav-badge">{newBookings}</div>
          )}
        </button>
        <button className={`botnav-btn ${activeTab === 'queue' ? 'active' : ''}`} onClick={() => switchTab('queue')}>
          <div className="botnav-ico">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9"/>
              <polyline points="12 7 12 12 15 14"/>
            </svg>
          </div>
          <div className="botnav-lbl">Черга</div>
          {userQueue.length > 0 && (
            <div className="botnav-badge">{userQueue.length}</div>
          )}
        </button>
        <div className="botnav-fab-slot">
          <button className="botnav-fab" onClick={() => switchTab('book')} aria-label="Записатись">
            <span className="botnav-fab-glow" />
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round">
              <rect x="3" y="5" width="18" height="16" rx="2"/>
              <path d="M8 3v4M16 3v4M3 10h18"/>
            </svg>
          </button>
        </div>
        <button className={`botnav-btn ${activeTab === 'chat' ? 'active' : ''}`} onClick={() => switchTab('chat')}>
          <div className="botnav-ico">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
            </svg>
          </div>
          <div className="botnav-lbl">Чат</div>
          {unreadChat > 0 && (
            <div className="botnav-badge">{unreadChat}</div>
          )}
        </button>
        <button className={`botnav-btn ${activeTab === 'notifications' ? 'active' : ''}`} onClick={() => { markNotifsSeen(); switchTab('notifications') }}>
          <div className="botnav-ico">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0"/>
            </svg>
          </div>
          <div className="botnav-lbl">Сповіщення</div>
          {unreadNotifs > 0 && (
            <div className="botnav-badge">{unreadNotifs}</div>
          )}
        </button>
        </div>
      </nav>

      {selectedOffer && (() => {
        const { offer } = selectedOffer
        const minsLeft = Math.max(0, Math.round((offer.until - now) / 60000))
        const dateLabel = formatDateLabel(new Date(offer.date + 'T12:00:00'))
        return (
          <div
            onClick={e => e.target === e.currentTarget && setSelectedOffer(null)}
            style={{
              position:'fixed', inset:0, zIndex:300,
              background:'rgba(0,0,0,0.7)', backdropFilter:'blur(8px)', WebkitBackdropFilter:'blur(8px)',
              display:'flex', alignItems:'flex-end', justifyContent:'center',
              cursor:'pointer',
            }}
          >
            <div style={{
              position:'relative', cursor:'default',
              width:'100%', maxWidth:480,
              background:'linear-gradient(180deg,var(--surface),var(--bg))',
              borderRadius:'24px 24px 0 0', padding:'20px 18px calc(40px + env(safe-area-inset-bottom, 0px))',
              boxShadow:'0 -8px 40px rgba(0,0,0,0.5)',
            }}>
              {/* ✕ лише закриває шторку — слот лишається зарезервованим до таймауту */}
              <button className="dialog-x" onClick={() => setSelectedOffer(null)} aria-label="Закрити">✕</button>
              <div style={{width:36,height:4,borderRadius:2,background:'rgba(255,255,255,0.12)',margin:'0 auto 20px'}}/>
              <div style={{
                width:64, height:64, borderRadius:RAD.lg, margin:'0 auto 16px',
                background:'linear-gradient(165deg,#4ade80,#16a34a)',
                display:'flex', alignItems:'center', justifyContent:'center',
                fontSize:30, boxShadow:'0 6px 20px rgba(74,222,128,0.4)',
              }}>🎉</div>
              <div style={{fontSize:18, fontWeight:900, color:'var(--text)', textAlign:'center', marginBottom:6}}>
                {offer.shared ? 'Звільнилось місце!' : 'Слот зарезервовано!'}
              </div>
              <div style={{fontSize:13, color:'var(--dim)', textAlign:'center', marginBottom:20}}>
                {offer.shared ? 'Запрошення отримали всі в черзі — місце буде за тим, хто підтвердить першим' : 'Підтвердіть запис або відмовтесь від слоту'}
              </div>
              <div style={{
                background:'var(--surface-hi)', borderRadius:RAD.md, overflow:'hidden',
                border:'1px solid var(--border)', marginBottom:20,
              }}>
                {[
                  ['Дата', dateLabel],
                  ['Час', offer.time],
                  ...(offer.durationHours ? [['Тривалість', `${offer.durationHours} год`]] : []),
                  ['Ціна', 'за вашим тарифом'],
                  ['Залишилось', `${minsLeft} хв`],
                ].map(([lbl, val], i) => (
                  <div key={lbl} style={{
                    display:'flex', justifyContent:'space-between', alignItems:'center',
                    padding:'12px 16px',
                    borderTop: i > 0 ? '1px solid var(--border)' : 'none',
                  }}>
                    <span style={{fontSize:13, color:'var(--dim)'}}>{lbl}</span>
                    <span style={{fontSize:13, fontWeight:700, color: lbl === 'Залишилось' ? 'var(--gold)' : 'var(--text)'}}>{val}</span>
                  </div>
                ))}
              </div>
              <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:10}}>
                <button
                  onClick={handleDeclineOffer}
                  disabled={offerSubmitting}
                  style={{
                    padding:'14px', borderRadius:RAD.md, border:'none', cursor:'pointer',
                    background:'rgba(239,68,68,0.15)', color:'#f87171',
                    fontSize:14, fontWeight:700,
                    opacity: offerSubmitting ? 0.5 : 1,
                  }}
                >Відмовитись</button>
                <button
                  data-testid="offer-claim"
                  onClick={handleClaimOffer}
                  disabled={offerSubmitting}
                  style={{
                    padding:'14px', borderRadius:RAD.md, border:'none', cursor:'pointer',
                    background:'linear-gradient(165deg,#4ade80,#16a34a)', color:'#fff',
                    fontSize:14, fontWeight:700,
                    boxShadow:'0 4px 14px rgba(74,222,128,0.4)',
                    opacity: offerSubmitting ? 0.7 : 1,
                  }}
                >{offerSubmitting ? '...' : '✓ Записатись'}</button>
              </div>
            </div>
          </div>
        )
      })()}

      {reviewBooking && (
        <ReviewModal
          user={user}
          profile={profile}
          booking={reviewBooking}
          onClose={() => {
            setReviewDismissed(prev => new Set(prev).add(reviewBooking.id))
            setReviewBooking(null)
          }}
          onDone={() => {
            setReviewBooking(null)
            showToast('Дякуємо за відгук!')
          }}
        />
      )}

      {ToastEl}
    </div>
  )
}
