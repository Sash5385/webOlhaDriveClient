import { useState, useEffect } from 'react'
import { RAD } from '../../radius.js'
import { pushSupportState, requestNotificationPermission, isIOS } from '../../firebase/push'

// Банер «Увімкнути сповіщення» у кабінеті.
// iOS дозволяє запит дозволу лише з натискання кнопки (автозапит після входу ігнорує),
// а у звичайному Safari Web Push немає взагалі — лише з іконки на початковому екрані.
const SNOOZE_KEY = 'olha_push_banner_snooze'
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000

function snoozed() {
  try { return Date.now() < Number(localStorage.getItem(SNOOZE_KEY) || 0) } catch { return false }
}

export default function PushBanner({ user }) {
  const [state, setState] = useState(() => pushSupportState())
  const [hidden, setHidden] = useState(snoozed)
  const [busy, setBusy] = useState(false)

  // Android/ПК: дозвіл може бути вирішено автозапитом після входу — ховаємо банер одразу
  useEffect(() => {
    let st
    navigator.permissions?.query?.({ name: 'notifications' })
      .then(s => { st = s; s.onchange = () => setState(pushSupportState()) })
      .catch(() => {})
    return () => { if (st) st.onchange = null }
  }, [])

  if (hidden) return null
  // iPhone з іконки, але без Push API — iOS старіша за 16.4
  const oldIos = state === 'unsupported' && isIOS()
  const denied = state === 'denied'
  if (state !== 'default' && state !== 'ios-browser' && !oldIos && !denied) return null

  const later = (e) => {
    e.stopPropagation()
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS)) } catch {}
    setHidden(true)
  }

  const enable = () => {
    if (state !== 'default' || busy) return
    setBusy(true)
    // Без await перед викликом — запит дозволу має піти в тому ж натисканні (вимога iOS)
    // Без uid (до входу) — лише дозвіл; токен збережеться після входу
    requestNotificationPermission(user?.uid, { interactive: true })
      .catch(() => null)
      .finally(() => { setBusy(false); setState(pushSupportState()) })
  }

  const ios = state === 'ios-browser' || oldIos || denied
  const title = oldIos ? 'Сповіщення недоступні' : denied ? 'Сповіщення вимкнені'
    : state === 'ios-browser' ? 'Сповіщення на iPhone' : 'Увімкніть сповіщення'
  const text = oldIos ? 'Потрібна iOS 16.4 або новіша — оновіть iPhone'
    : denied ? (isIOS() ? 'Увімкніть: Параметри → Сповіщення → OlhaDrive' : 'Дозвольте сповіщення в налаштуваннях сайту в браузері')
    : state === 'ios-browser' ? 'Натисніть «Поділитися» → «На початковий екран» і відкрийте OlhaDrive з іконки'
    : 'Нагадування про уроки й вільні слоти'
  return (
    <div onClick={enable} data-testid="push-banner"
      style={{
        margin:'6px 12px 0', padding:'10px 14px', borderRadius:RAD.md, cursor: ios ? 'default' : 'pointer',
        background:'linear-gradient(135deg,rgba(234,179,8,0.18),rgba(234,179,8,0.06))',
        border:'1.5px solid rgba(234,179,8,0.45)',
        display:'flex', alignItems:'center', gap:10,
      }}>
      <span style={{fontSize:20}}>🔔</span>
      <div style={{flex:1}}>
        <div style={{fontSize:13, fontWeight:800, color:'var(--text)'}}>{title}</div>
        <div style={{fontSize:11, color:'var(--dim)', marginTop:2}}>{text}</div>
      </div>
      {!ios && (
        <div data-testid="push-enable" style={{fontSize:11, fontWeight:700, color:'var(--gold, #eab308)'}}>
          {busy ? '…' : 'Увімкнути →'}
        </div>
      )}
      <button onClick={later} aria-label="Пізніше"
        style={{background:'none', border:'none', color:'var(--dim)', fontSize:16, padding:'0 2px', cursor:'pointer'}}>×</button>
    </div>
  )
}
