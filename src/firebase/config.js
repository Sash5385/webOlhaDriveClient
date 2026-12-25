import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getDatabase } from 'firebase/database'
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check'

// Беремо з .env (Vite автоматично підставляє import.meta.env.VITE_*)
// Якщо .env немає — fallback на дефолти (треба підставити вручну)
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyCkkR95_vT4sYJBxwPeDT4bfkO-E7PVXe0",
  // Вхід через власний домен (/__/auth/handler на Firebase Hosting): Safari на iPhone не ламає вхід через Google
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "olhadrive.kiev.ua",
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || "https://olhadrive-booking-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "olhadrive-booking",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "olhadrive-booking.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "956727837484",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:956727837484:web:3ca5f08dbeaa6368b02289",
  ...(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID && { measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID })
}

export const app = initializeApp(firebaseConfig)

// ─── APP CHECK (захист від ботів / SMS-накрутки) ──────────────────
// Ключ reCAPTCHA v3 (публічний site key) — з консолі Firebase → App Check.
// Порожній ключ = App Check вимкнено (нічого не ламає). Увімкнення enforcement у консолі —
// лише ПІСЛЯ того, як усі клієнти оновились і метрики App Check показують ~100% перевірених запитів.
const APPCHECK_SITE_KEY = import.meta.env.VITE_APPCHECK_SITE_KEY || ""
if (APPCHECK_SITE_KEY) {
  try {
    if (import.meta.env.DEV) self.FIREBASE_APPCHECK_DEBUG_TOKEN = true
    initializeAppCheck(app, { provider: new ReCaptchaV3Provider(APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true })
  } catch (e) { console.warn("AppCheck init:", e?.message) }
}
export const auth = getAuth(app)
export const db = getDatabase(app)
