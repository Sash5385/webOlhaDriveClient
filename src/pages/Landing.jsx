import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTheme } from '../hooks/useTheme'
import { getAdminServices, getAdminSettings, getUpcomingFreeSlots, subscribeApprovedReviews } from '../firebase/db'
import { parseYMD, getDayName, getMonthShort, formatDateYMD } from '../utils/date'
import { pluralize } from '../utils/format'
import './Landing.css'
import { dbFail } from '../errorReporter'

// Та сама палітра, що й у виборі кольору послуги в адмінці (colorId) —
// бабл ціни на лендингу тонується в колір, обраний для послуги там.
const SERVICE_COLORS = {
  green: '#7ed957', yellow: '#f7c948', blue: '#5b9bff', purple: '#c084fc',
  red: '#ff5a3c', teal: '#2dd4bf', pink: '#f472b6', orange: '#fb923c',
  indigo: '#818cf8', lime: '#a3e635',
}
const colorOfService = (colorId) => SERVICE_COLORS[colorId] || SERVICE_COLORS.green

// Підпис дня для тизера найближчих вільних місць — "Сьогодні"/"Завтра"/скорочена назва дня.
function slotDayLabel(dateStr) {
  const today = new Date()
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1)
  if (dateStr === formatDateYMD(today)) return 'Сьогодні'
  if (dateStr === formatDateYMD(tomorrow)) return 'Завтра'
  return getDayName(parseYMD(dateStr).getDay())
}

// Коротка дата для тизера найближчих вільних місць — "13 вер".
function slotDateShort(dateStr) {
  const d = parseYMD(dateStr)
  return `${d.getDate()} ${getMonthShort(d.getMonth())}`
}

const AVATAR_COLORS = [
  'linear-gradient(165deg,#ff7a5c,#ff5a3c)',
  'linear-gradient(165deg,#fb923c,#ea580c)',
  'linear-gradient(165deg,#5b9bff,#2563eb)',
  'linear-gradient(165deg,#c084fc,#7c3aed)',
  'linear-gradient(165deg,#2dd4bf,#0d9488)',
]

function initials(name) {
  return (name || '').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
}

function starsStr(rating) {
  return '★'.repeat(rating) + '☆'.repeat(5 - rating)
}

function reviewDateShort(ts) {
  const d = new Date(ts)
  return `${d.getDate()} ${getMonthShort(d.getMonth())} ${d.getFullYear()}`
}

// Блоки лендингу "збираються" з дрібної мозаїчної плитки при прокрутці:
// поверх контенту лежить сітка маленьких плиток кольору фону, які по черзі
// (діагональною хвилею) ховаються, відкриваючи вже повністю відрендерений
// контент під собою. IntersectionObserver вмикає це один раз.
const REVEAL_COLS = 10
const REVEAL_ROWS = 6
const REVEAL_TILES = Array.from({ length: REVEAL_COLS * REVEAL_ROWS }, (_, i) => ({
  key: i,
  delay: (Math.floor(i / REVEAL_COLS) + (i % REVEAL_COLS)) * 28,
}))

function Reveal({ children }) {
  const ref = useRef(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setInView(true); io.disconnect() }
    }, { threshold: 0.15, rootMargin: '0px 0px -60px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div ref={ref} className="reveal">
      {children}
      <div className={`reveal-tiles${inView ? ' reveal-in' : ''}`} aria-hidden="true">
        {REVEAL_TILES.map(t => (
          <div key={t.key} className="reveal-tile" style={{ transitionDelay: `${t.delay}ms` }} />
        ))}
      </div>
    </div>
  )
}

export default function Landing({ user, profile }) {
  const { theme, toggle } = useTheme()
  const nav = useNavigate()
  const [appReviews, setAppReviews] = useState([])
  const [termsOpen, setTermsOpen] = useState(false)
  const [services, setServices] = useState([])
  const [upcomingSlots, setUpcomingSlots] = useState([])
  const [changeHours, setChangeHours] = useState(24) // строк скасування з налаштувань інструктора
  useEffect(() => { getAdminSettings().then(s => setChangeHours(s?.minChangeHours ?? 24)).catch(() => {}) }, [])
  const [installPrompt, setInstallPrompt] = useState(null)
  const [installed, setInstalled] = useState(false)

  // Кнопка "Встановити додаток" — з'являється лише коли браузер реально
  // може встановити PWA (Android/десктоп Chrome тощо); на iOS Safari
  // beforeinstallprompt не спрацьовує, тому там кнопки не буде.
  useEffect(() => {
    setInstalled(window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true)

    const handleBeforeInstall = (e) => {
      e.preventDefault()
      setInstallPrompt(e)
    }
    const handleInstalled = () => {
      setInstallPrompt(null)
      setInstalled(true)
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    window.addEventListener('appinstalled', handleInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleInstalled)
    }
  }, [])

  const handleInstallClick = async () => {
    if (!installPrompt) return
    installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }

  useEffect(() => {
    getAdminServices().then(setServices).catch(() => {}) // гість без входу не має прав на admin_data/services — тихо
  }, [])

  useEffect(() => {
    getUpcomingFreeSlots(12).then(setUpcomingSlots).catch(dbFail('landing:slots'))
  }, [])

  useEffect(() => subscribeApprovedReviews(setAppReviews), [])

  // Ціна за годину для кожного напрямку — перша активна 1-годинна послуга цього типу.
  // Спершу діюча послуга — її ціною й запишуть (як у BookTab)
  const hourOf = type => { const all = services.filter(s => s && s.type === type && Number(s.duration) === 60); return all.find(s => s.active !== false && !s.archived) || all[0] }
  const schoolService = hourOf('school')
  const privateService = hourOf('private')
  // Ціна на сьогодні (з урахуванням запланованої зміни). 2 години — дві по годині: саме так рахується запис
  const priceNow = svc => (svc.nextPrice != null && svc.nextPriceFrom && new Date().toLocaleDateString('sv-SE') >= svc.nextPriceFrom) ? svc.nextPrice : svc.price
  const has2h = type => services.some(s => s && s.type === type && s.active !== false && !s.archived && Number(s.duration) === 120)

  const goAuth = () => nav(user && profile ? '/cabinet' : '/auth')
  const goRegister = () => nav(user && profile ? '/cabinet' : '/auth')
  const goBookSlot = (date, time) => {
    const to = `/cabinet?date=${date}&time=${time}`
    if (user && profile) { nav(to); return }
    localStorage.setItem('redirectAfterLogin', to) // після входу повертаємо саме до вибраного часу
    nav('/auth')
  }

  const nearestSlot = upcomingSlots[0]

  return (
    <div className="landing-page">

      {/* TOP BAR */}
      <header className="landing-topbar">
        <div className="container landing-topbar-row">
          <div className="logo">
            <div className="logo-icon"><img src="/icon-192.png" alt="OlhaDrive"/></div>
            OlhaDrive
          </div>
          <div className="topbar-actions">
            <a
              href="https://zhaivoronok.com.ua"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-school"
            >
              АВТОШКОЛА
            </a>
            <button className="btn-login" onClick={goRegister}>
              {user ? 'Кабінет' : 'Увійти'}
            </button>
          </div>
        </div>
      </header>

      <div className="container">

        {/* HERO */}
        <section className="hero">
          <h1>Уроки водіння</h1>
          <p>Онлайн-запис на уроки водіння в Києві.<br/>Автошкола та приватні уроки.</p>
          <button className="hero-cta" onClick={goAuth}>📅 Записатись на урок</button>

        </section>

        {/* SERVICES */}
        <Reveal>
        <section className="lsection">
          <div className="lsection-title">Послуги</div>
          <h2>Обери свій формат</h2>
          <div className="services">
            <div className="service-card" onClick={goRegister}>
              <div className="service-icon ico-school">🎓</div>
              <div className="service-info">
                <div className="service-title">Автошкола</div>
                <div className="service-desc">Повний курс, 40 годин, документи</div>
              </div>
              <div className="service-arrow">→</div>
            </div>
            <div className="service-card" onClick={goRegister}>
              <div className="service-icon ico-private">🚙</div>
              <div className="service-info">
                <div className="service-title">Приватні уроки</div>
                <div className="service-desc">Індивідуально, гнучкий графік, 1 або 2 години</div>
              </div>
              <div className="service-arrow">→</div>
            </div>
          </div>
        </section>
        </Reveal>

        {/* PRICING */}
        {(schoolService || privateService) && (
          <Reveal>
          <section className="lsection">
            <div className="lsection-title">Ціни</div>
            <h2>Скільки коштує урок</h2>
            <div className="pricing-bubbles">
              {schoolService && (
                <div className="pricing-bubble" style={{ '--c': colorOfService(schoolService.colorId) }}>
                  <div className="pricing-bubble-icon">🎓</div>
                  <div className="pricing-bubble-lbl">Автошкола</div>
                  <div className="pricing-bubble-num">{priceNow(schoolService)}<span>₴/год</span></div>
                  {has2h('school') && <div className="pricing-bubble-sub">2 год — <b>{2 * priceNow(schoolService)}₴</b></div>}
                </div>
              )}
              {privateService && (
                <div className="pricing-bubble" style={{ '--c': colorOfService(privateService.colorId) }}>
                  <div className="pricing-bubble-icon">🚙</div>
                  <div className="pricing-bubble-lbl">Приватні</div>
                  <div className="pricing-bubble-num">{priceNow(privateService)}<span>₴/год</span></div>
                  {has2h('private') && <div className="pricing-bubble-sub">2 год — <b>{2 * priceNow(privateService)}₴</b></div>}
                </div>
              )}
            </div>
          </section>
          </Reveal>
        )}

        {/* NEAREST SLOTS */}
        {nearestSlot && (
          <Reveal>
          <section className="lsection">
            <div className="lsection-title">Розклад</div>
            <h2>Найближчі вільні місця</h2>

            <div className="next-slot-card">
              <div className="next-slot-lbl">Найближче вікно</div>
              <div className="next-slot-big">{slotDayLabel(nearestSlot.date)}, {slotDateShort(nearestSlot.date)} · {nearestSlot.time}</div>
              <div className="next-slot-sub">
                {upcomingSlots.length > 1
                  ? `Ще ${upcomingSlots.length - 1}${upcomingSlots.length === 12 ? '+' : ''} ${pluralize(upcomingSlots.length - 1, ['вільний варіант', 'вільні варіанти', 'вільних варіантів'])}`
                  : 'Встигни записатись, поки є місце'}
              </div>
              <button className="next-slot-cta" onClick={() => goBookSlot(nearestSlot.date, nearestSlot.time)}>📅 Забронювати</button>
            </div>

            {upcomingSlots.length > 1 && (
              <>
                <div className="slot-chips-lbl">Або обери інший час</div>
                <div className="slot-chips">
                  {upcomingSlots.map((s, i) => (
                    <button
                      key={`${s.date}_${s.time}`}
                      className={`slot-chip${i === 0 ? ' active' : ''}`}
                      onClick={() => goBookSlot(s.date, s.time)}
                    >
                      <div className="slot-chip-day">{slotDayLabel(s.date)}</div>
                      <div className="slot-chip-date">{slotDateShort(s.date)}</div>
                      <div className="slot-chip-time">{s.time}</div>
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
          </Reveal>
        )}

        {/* FLOW */}
        <Reveal>
        <section className="lsection">
          <div className="lsection-title">Як це працює</div>
          <h2>Один вибір — твій шлях</h2>
          <div className="flow-card">

            <div className="flow-step">
              <div className="flow-num">1</div>
              <div className="flow-body">
                <div className="flow-title">Реєстрація по SMS або Email</div>
                <div className="flow-desc">Один раз вводиш номер телефону або email</div>
              </div>
            </div>

            <div className="flow-step">
              <div className="flow-num">2</div>
              <div className="flow-body">
                <div className="flow-title">Анкета — обери тип</div>
                <div className="flow-desc">В анкеті один раз вибираєш формат. Змінити не можна.</div>
                <div className="flow-choice">
                  <div className="choice-tile active">
                    <div className="ico">🎓</div>
                    Автошкола
                  </div>
                  <div className="choice-tile">
                    <div className="ico">🚙</div>
                    Приватний
                  </div>
                </div>
              </div>
            </div>

            <div className="flow-step">
              <div className="flow-num">3</div>
              <div className="flow-body">
                <div className="flow-title">Автошкола: 40 годин</div>
                <div className="flow-desc">Проходиш повний курс з документами</div>
                <div className="flow-progress">
                  <div className="flow-progress-bar"></div>
                </div>
                <div className="flow-progress-label">
                  <span>26 / 40 годин</span>
                  <span style={{color:'var(--green)'}}>65%</span>
                </div>
              </div>
            </div>

            <div className="flow-arrow">↓</div>

            <div className="flow-step">
              <div className="flow-num">4</div>
              <div className="flow-body">
                <div className="flow-title">Авто-перехід на приватні</div>
                <div className="flow-desc">Після 40 годин автошколи перейдемо на приватні уроки — для шліфування навичок</div>
              </div>
            </div>

          </div>
        </section>
        </Reveal>

        {/* FEATURES */}
        <Reveal>
        <section className="lsection">
          <div className="lsection-title">Переваги</div>
          <h2>Чому обирають мене</h2>
          <div className="features">
            <div className="feature-card">
              <div className="feature-icon fi-1">📱</div>
              <div className="feature-title">Онлайн-запис</div>
              <div className="feature-desc">Бронюй уроки в зручний час за 1 хв</div>
            </div>
            <div className="feature-card">
              <div className="feature-icon fi-2">🔄</div>
              <div className="feature-title">Гнучкий перенос</div>
              <div className="feature-desc">Переноси урок прямо в додатку</div>
            </div>
            <div className="feature-card">
              <div className="feature-icon fi-3">🔔</div>
              <div className="feature-title">Сповіщення</div>
              <div className="feature-desc">Як тільки слот звільняється — ти дізнаєшся першим</div>
            </div>
            <div className="feature-card">
              <div className="feature-icon fi-4">⏰</div>
              <div className="feature-title">Лист очікування</div>
              <div className="feature-desc">Автозапис на вільне місце</div>
            </div>
            <div className="feature-card">
              <div className="feature-icon fi-5">🚗</div>
              <div className="feature-title">Якісна підготовка</div>
              <div className="feature-desc">Рух дорогами Києва, паркування, розвороти, складні перехрестя</div>
            </div>
            <div className="feature-card">
              <div className="feature-icon fi-6">📋</div>
              <div className="feature-title">Підготовка до іспиту</div>
              <div className="feature-desc">Проїзд маршрутів сервісних центрів, нюанси складання іспиту</div>
            </div>
          </div>
        </section>
        </Reveal>

        {/* INSTRUCTOR */}
        <Reveal>
        <section className="lsection">
          <div className="lsection-title">Інструктор</div>
          <h2>Ольга</h2>
          <div className="instructor-card">
            <img src="/instructor.jpg" className="instructor-avatar" alt="Ольга" />
            <div className="instructor-info">
              <div className="instructor-name">Ольга</div>
              <div className="instructor-role">Інструктор з водіння</div>
              <div className="instructor-meta">
                <span>📍 Київ, Верховинна 44</span>
                <span>🚗 Стаж 8 років</span>
                <span>✅ Сертифікована</span>
              </div>
            </div>
          </div>
        </section>
        </Reveal>

        {/* REVIEWS */}
        {appReviews.length > 0 && (
          <Reveal>
            <section className="lsection">
              <div className="lsection-title">Відгуки</div>
              <h2>Що кажуть учні</h2>
            </section>
            <div className="reviews-scroll">
              {appReviews.map((r, i) => (
                <div className="review-card" key={r.id}>
                  <div className="review-stars" style={{color: r.rating >= 4 ? '#f7c948' : '#ff5a3c'}}>
                    {starsStr(r.rating)}
                  </div>
                  {r.text && <div className="review-text">"{r.text}"</div>}
                  <div className="review-author">
                    <div className="review-avatar" style={{background: AVATAR_COLORS[i % AVATAR_COLORS.length]}}>{initials(r.studentName)}</div>
                    <div><div className="review-name">{r.studentName}</div><div className="review-date">{reviewDateShort(r.createdAt)}</div></div>
                  </div>
                </div>
              ))}
            </div>
          </Reveal>
        )}

        {/* CONTACTS */}
        <Reveal>
        <section className="lsection">
          <div className="lsection-title">Контакти</div>
          <h2>Звʼязатись зі мною</h2>
          <div className="contacts">
            <div className="contact-icon-row">
              <a href="tel:+380633855305" className="contact-icon-btn contact-icon-btn--call" aria-label="Зателефонувати">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.61 21 3 13.39 3 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.57a1 1 0 01-.24 1.01l-2.21 2.21z"/></svg>
              </a>
              <a href="https://t.me/olhadrive" target="_blank" rel="noreferrer" className="contact-icon-btn contact-icon-btn--tg" aria-label="Telegram">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8l-1.7 8c-.12.57-.46.71-.93.44l-2.58-1.9-1.24 1.19c-.14.14-.25.25-.51.25l.18-2.62 4.72-4.26c.2-.18-.05-.28-.32-.1L7.6 14.47l-2.54-.79c-.55-.17-.56-.55.12-.82l9.93-3.83c.46-.17.86.11.53.77z"/></svg>
              </a>
              <a href="viber://chat?number=%2B380633855305" target="_blank" rel="noopener noreferrer" className="contact-icon-btn contact-icon-btn--viber" aria-label="Viber">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M11.4 1.5C7.5 1.7 4 4.4 3.2 8.2c-.4 2-.3 3.9.4 5.7.5 1.3 1.4 2.5 2.4 3.5l.3 3.3c.1.6.8.8 1.2.4l2.4-2.1c.6.1 1.2.2 1.8.2 4.3 0 7.9-3.2 8.3-7.4.5-4.8-3-9.6-8.6-10.3zm4.5 13.2c-.4.4-1 .7-1.6.8-.3.1-.7.1-1 0-.9-.2-1.7-.6-2.5-1.1-1.5-1-2.8-2.3-3.6-3.9-.4-.8-.7-1.6-.7-2.5 0-.6.2-1.2.6-1.6.3-.4.8-.6 1.3-.6.2 0 .4 0 .5.1.2.1.3.2.4.4l1.3 1.8c.1.2.2.4.2.6 0 .2-.1.4-.3.6l-.4.4c-.1.1-.2.2-.2.3s0 .2.1.3c.4.7 1 1.3 1.6 1.8.3.2.5.2.7 0l.4-.4c.2-.2.4-.3.6-.3.2 0 .4.1.6.2l1.8 1.2c.2.1.3.3.4.5.1.4-.1.8-.2 1.4z"/></svg>
              </a>
              <a href="https://wa.me/380633855305" target="_blank" rel="noreferrer" className="contact-icon-btn contact-icon-btn--wa" aria-label="WhatsApp">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.47 14.38c-.28-.14-1.64-.81-1.9-.9-.25-.1-.44-.14-.62.14-.18.28-.72.9-.88 1.09-.16.19-.32.21-.6.07-.28-.14-1.18-.44-2.25-1.39-.83-.74-1.39-1.66-1.56-1.94-.16-.28-.02-.43.12-.57.13-.12.28-.32.42-.48.14-.16.18-.28.28-.46.09-.18.05-.34-.02-.48-.07-.14-.62-1.5-.85-2.05-.22-.54-.45-.47-.62-.47-.16 0-.35-.02-.53-.02s-.48.07-.73.34c-.25.28-.96.94-.96 2.3 0 1.35.98 2.66 1.12 2.84.14.18 1.93 2.94 4.67 4.13.65.28 1.16.45 1.56.57.65.21 1.25.18 1.72.11.52-.08 1.64-.67 1.87-1.32.23-.65.23-1.2.16-1.32-.07-.12-.25-.19-.53-.33z"/><path d="M12.04 2C6.48 2 2 6.48 2 12.04c0 1.85.5 3.58 1.37 5.06L2 22l5.08-1.33A10.02 10.02 0 0012.04 22C17.6 22 22 17.52 22 12.04 22 6.48 17.6 2 12.04 2zm0 18.16c-1.7 0-3.28-.46-4.64-1.26l-.33-.2-3.42.9.91-3.34-.22-.34a8.15 8.15 0 01-1.28-4.38c0-4.5 3.66-8.16 8.16-8.16 4.5 0 8.16 3.66 8.16 8.16 0 4.5-3.66 8.16-8.16 8.16z"/></svg>
              </a>
            </div>
            <a href="https://www.google.com/maps/dir/?api=1&destination=Верховинна+44,+Київ" target="_blank" rel="noreferrer" className="contact-row">
              <div className="contact-ico loc">📍</div>
              <div style={{flex:1}}>
                <div className="contact-label">Адреса</div>
                <div className="contact-val">Київ, вул. Верховинна, 44</div>
              </div>
            </a>
          </div>
        </section>
        </Reveal>

        {/* MAP */}
        <Reveal>
        <section className="lsection">
          <div className="lsection-title">Як доїхати</div>
          <h2>Місце зустрічі</h2>
          <div className="map-card">
            <iframe
              className="map-iframe"
              src="https://www.google.com/maps?q=Верховинна+44,+Київ&output=embed"
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              title="Карта"
            ></iframe>
            <div className="map-overlay">
              <div className="map-pin">📍</div>
              <div>
                <div className="contact-label">Адреса</div>
                <div className="contact-val">Верховинна, 44</div>
              </div>
              <a href="https://www.google.com/maps/dir/?api=1&destination=Верховинна+44,+Київ" target="_blank" rel="noreferrer" className="map-route-btn">Маршрут</a>
            </div>
          </div>
        </section>
        </Reveal>

        {/* TERMS */}
        <Reveal>
        <section className="lsection">
          <button className="terms-btn" onClick={() => setTermsOpen(o => !o)}>
            <div className="terms-ico">📄</div>
            <div className="terms-btn-label">Умови відвідування уроків</div>
            <div className={`terms-chevron${termsOpen ? ' open' : ''}`}>›</div>
          </button>
          {termsOpen && (
            <div className="terms-content">
              <div className="terms-item">
                <div className="terms-num">1</div>
                <div>
                  <div className="terms-heading">Скасування та перенесення</div>
                  <div className="terms-text">Скасування або перенесення заняття можливі не пізніше ніж за {changeHours} год до початку. У разі неявки учня без попередження — заняття підлягає компенсації в повному обсязі. Оплата здійснюється по завершенню заняття готівкою або переказом на картку.</div>
                </div>
              </div>
              <div className="terms-item">
                <div className="terms-num">2</div>
                <div>
                  <div className="terms-heading">Запізнення</div>
                  <div className="terms-text">У разі запізнення учня час заняття не продовжується.</div>
                </div>
              </div>
              <div className="terms-item">
                <div className="terms-num">3</div>
                <div>
                  <div className="terms-heading">Стан учня</div>
                  <div className="terms-text">До заняття не допускаються учні в стані алкогольного або наркотичного сп'яніння.</div>
                </div>
              </div>
              <div className="terms-item">
                <div className="terms-num">4</div>
                <div>
                  <div className="terms-heading">Документи</div>
                  <div className="terms-text">Учень зобов'язаний мати при собі документ, що посвідчує особу, а також водійське посвідчення (за наявності).</div>
                </div>
              </div>
              <div className="terms-item">
                <div className="terms-num">5</div>
                <div>
                  <div className="terms-heading">Відповідальність та безпека</div>
                  <div className="terms-text">Учень зобов'язаний дотримуватися вказівок інструктора, не перевищувати дозволену швидкість та правила дорожнього руху. Інструктор має право припинити заняття у разі створення загрози безпеці.</div>
                </div>
              </div>
              <div className="terms-item">
                <div className="terms-num">6</div>
                <div>
                  <div className="terms-heading">Погодні та дорожні умови</div>
                  <div className="terms-text">У разі несприятливих погодних умов або форс-мажорних обставин заняття може бути перенесене за домовленістю сторін.</div>
                </div>
              </div>
              <div className="terms-item">
                <div className="terms-num">7</div>
                <div>
                  <div className="terms-heading">Згода з умовами</div>
                  <div className="terms-text">Запис на заняття означає повну згоду з даними умовами.</div>
                </div>
              </div>
            </div>
          )}
        </section>
        </Reveal>

        {/* FOOTER */}
        <div className="footer">
          <button className="footer-cta" onClick={goAuth}>🚗 Записатись зараз</button>
          <button className="footer-install-btn" onClick={() => nav('/trainer')}>🚦 3D-тренажер маршрутів</button>
          {installPrompt && !installed && (
            <button className="footer-install-btn" onClick={handleInstallClick}>📲 Встановити додаток</button>
          )}
          <div>© 2026 OlhaDrive. Школа водіння в Києві.</div>
          <div><a href="/privacy.html" style={{ color: 'inherit' }}>Політика конфіденційності</a></div>
        </div>

      </div>
    </div>
  )
}
