import { useEffect, useRef } from 'react'

// Стек відкритих модалок/шторок. «Назад» закриває ВЕРХНЮ з них замість переходу
// по історії або виходу з застосунку:
//  - апаратна кнопка Android (Capacitor) → consumeBackHandler() у App.jsx;
//  - «назад» браузера / жест Safari на iPhone / кнопка ‹ у шапці кабінету →
//    popstate (для вікон із useBackClose додаємо запис в історію).
let stack = [] // { fn, hist, popped }
let ignorePops = 0
let pendingBacks = 0 // закриті вікна, чий запис в історії ще не прибрали
let listening = false

// Прибираємо записи відкладено: якщо в тому ж рендері відкрилось нове вікно
// (напр. діалог слоту → вікно «Успішно»), воно перевикористає запис замість back()+push()
function flushBacks() {
  setTimeout(() => {
    while (pendingBacks > 0) { pendingBacks--; ignorePops++; window.history.back() }
  }, 0)
}

function ensurePopListener() {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('popstate', () => {
    if (ignorePops > 0) { ignorePops--; return } // наш history.back() після закриття кнопкою
    for (let i = stack.length - 1; i >= 0; i--) {
      const e = stack[i]
      if (!e.hist) continue
      stack.splice(i, 1)
      e.popped = true
      e.fn()
      return
    }
  })
}

// Без запису в історію (напр. Тренажер — окрема сторінка, web-«назад» і так іде по маршруту)
export function registerBackHandler(onBack) {
  const entry = { fn: onBack, hist: false }
  stack.push(entry)
  return () => { stack = stack.filter(e => e !== entry) }
}

export function consumeBackHandler() {
  if (stack.length === 0) return false
  stack[stack.length - 1].fn()
  return true
}

// Реєструє onClose як обробник «назад», поки active === true
export function useBackClose(active, onClose) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!active) return
    ensurePopListener()
    const entry = { fn: () => closeRef.current?.(), hist: true, popped: false }
    stack.push(entry)
    if (pendingBacks > 0) pendingBacks-- // перевикористовуємо запис щойно закритого вікна
    // зберігаємо state роутера (idx/key), щоб react-router не плутав позицію в історії
    else window.history.pushState({ ...(window.history.state || {}), modal: true }, '')
    return () => {
      stack = stack.filter(e => e !== entry)
      if (!entry.popped) { pendingBacks++; flushBacks() }
    }
  }, [active])
}
