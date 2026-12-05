// Аналітика (Google Analytics 4 через Firebase). Вмикається лише якщо задано measurementId
// (консоль Firebase → Project settings → Integrations → Google Analytics).
// Без нього track() — no-op; модуль firebase/analytics підвантажується ліниво, щоб не важчав бандл.
import { app } from '../firebase/config'

const MEASUREMENT_ID = import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || ''

let analyticsPromise = null
function getA() {
  if (!MEASUREMENT_ID) return null
  if (!analyticsPromise) {
    analyticsPromise = import('firebase/analytics')
      .then(async m => ((await m.isSupported()) ? { m, a: m.getAnalytics(app) } : null))
      .catch(() => null)
  }
  return analyticsPromise
}

// Події воронки: sign_up, booking_created, booking_cancelled
export function track(name, params = {}) {
  const p = getA()
  if (!p) return
  p.then(x => { if (x) x.m.logEvent(x.a, name, params) }).catch(() => {})
}

// Ініціалізація на старті (page_view рахується автоматично)
export function initAnalytics() { getA() }
