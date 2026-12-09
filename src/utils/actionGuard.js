// Автоперевірка дій користувача (звіти — у «Помилки» адмінки через /api/report-error):
// 1) «мертві кліки»: натиснув кнопку, а за 1.5 с нічого не відбулося (екран, мережа, перехід) — лише звіт;
// 2) guardAction: критична дія (запис, скасування, черга…) зависла понад 10 с або в базі немає
//    очікуваного результату — користувач бачить «Виникла помилка», а в «Помилки» йде звіт.
// window.__actionGuardLog — журнал для e2e (там перевіряємо, що звичайні сценарії не дають хибних тривог).
import { get, ref } from 'firebase/database'
import { db } from '../firebase/config'
import { reportError } from '../errorReporter.js'

const FAIL_MSG = 'Виникла помилка'
const LOCAL = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
const screenName = () => (document.querySelector('.cab-title')?.textContent || '').trim() || location.pathname
// __actionGuardPending — скільки перевірок ще триває (e2e чекає нуля перед закриттям сторінки)
const pending = d => { try { window.__actionGuardPending = (window.__actionGuardPending || 0) + d } catch { /* ignore */ } }
const logEntry = (kind, text) => { try { (window.__actionGuardLog = window.__actionGuardLog || []).push({ kind, text, at: Date.now() }) } catch { /* ignore */ } }
const send = (msg, extra) => { if (!LOCAL) reportError(new Error(msg), extra) }

function fail(name, why) {
  logEntry('action', `${name}: ${why}`)
  send(`Дія не виконалась: ${name} — ${why}`, `екран: ${screenName()}; online=${navigator.onLine}`)
  // App.jsx показує тост за подією app-db-error
  try { window.dispatchEvent(new CustomEvent('app-db-error', { detail: FAIL_MSG })) } catch { /* ignore */ }
}

// promise — сама дія; verify — async () => boolean, перевірка результату в базі (кілька спроб).
// Помилку дії не ковтає: її, як і раніше, обробляє виклик (свій текст помилки).
export function guardAction(name, promise, verify) {
  let settled = false
  const timer = setTimeout(() => { if (!settled) fail(name, 'немає відповіді 10 с') }, 10000)
  return Promise.resolve(promise).then(v => {
    settled = true; clearTimeout(timer)
    if (verify && navigator.onLine !== false) verifyLater(name, verify)
    return v
  }, e => { settled = true; clearTimeout(timer); throw e })
}

async function verifyLater(name, verify) {
  pending(1)
  try {
    for (const ms of [700, 2000, 4000]) {
      await new Promise(r => setTimeout(r, ms))
      try { if (await verify()) return } catch { /* спробуємо ще */ }
    }
    fail(name, 'результату немає в базі')
  } finally { pending(-1) }
}

// Перевірка «у базі за шляхом є потрібне значення»
export const dbHas = (path, pred = v => v != null) => async () => pred((await get(ref(db, path))).val())

// ─── Мертві кліки ───
let fetchAt = 0
export function initDeadClickWatch() {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return
  // Запити fetch (функції, API) — теж реакція на натискання
  const origFetch = window.fetch
  if (origFetch) window.fetch = function (...a) { fetchAt = Date.now(); return origFetch.apply(this, a) }
  let sent = 0
  document.addEventListener('click', e => {
    const el = e.target?.closest?.('button, [role="button"], a[href]')
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('[data-no-deadclick]')) return
    // Уже вибрана вкладка/кнопка — нічого й не мало змінитись
    if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-current')) return
    // Посилання назовні (дзвінок, месенджери, нова вкладка) — їхню реакцію сторінка не бачить
    if (el.tagName === 'A' && (el.target === '_blank' || !/^(\/|#|https?:\/\/[^/]*\b(id4drive|olhadrive))/i.test(el.getAttribute('href') || ''))) return
    const t0 = Date.now()
    pending(1)
    let acted = false
    const mark = () => { acted = true }
    const mo = new MutationObserver(mark)
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    const evs = [[window, 'blur'], [window, 'pagehide'], [window, 'popstate'], [window, 'hashchange'], [document, 'visibilitychange']]
    evs.forEach(([t, n]) => t.addEventListener(n, mark))
    setTimeout(() => {
      mo.disconnect(); evs.forEach(([t, n]) => t.removeEventListener(n, mark)); pending(-1)
      if (acted || fetchAt >= t0 || navigator.onLine === false || document.hidden) return
      const label = (el.getAttribute('aria-label') || el.dataset?.testid || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40) || el.tagName
      logEntry('dead', label)
      if (sent < 3) { sent += 1; send(`Мертвий клік: «${label}»`, `екран: ${screenName()}`) }
    }, 1500)
  }, true)
}
