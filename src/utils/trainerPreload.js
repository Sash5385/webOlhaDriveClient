// Попереднє завантаження 3D-тренажера (~7 МБ) у кеш service worker, поки учень у застосунку:
// тоді тренажер відкривається одразу. Лише для авторизованих, один раз (якщо вже в кеші — нічого),
// не на «економії трафіку» і не на повільній мережі (2G/3G). Помилки ігноруємо — це лише прискорення.
import { TRAINER_URL as URL_ } from './trainerUrl'

export function preloadTrainer() {
  try {
    if (typeof window === 'undefined' || !('caches' in window) || !navigator.serviceWorker?.controller) return () => {}
    const c = navigator.connection
    if (c && (c.saveData || /(^|-)2g|3g/.test(c.effectiveType || ''))) return () => {}
    let stop = false
    const run = async () => {
      try {
        if (stop || document.visibilityState !== 'visible') return
        if (await caches.match(URL_)) return
        await fetch(URL_, { credentials: 'same-origin' })
      } catch { /* мережа/кеш недоступні — не страшно */ }
    }
    // Даємо застосунку спершу завантажитися й показати свої дані
    const t = setTimeout(() => {
      if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 10000 })
      else run()
    }, 8000)
    return () => { stop = true; clearTimeout(t) }
  } catch { return () => {} }
}
