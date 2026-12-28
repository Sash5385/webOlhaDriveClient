import { RAD } from "../radius.js";
import { useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { ref, push } from 'firebase/database'
import { db } from '../firebase/config'
import { registerBackHandler } from '../hooks/useBackButton'
import { TRAINER_URL } from '../utils/trainerUrl'
import { trainerVisit } from '../utils/visits'
import { dbFail } from '../errorReporter'

// 3D-тренажер екзаменаційних маршрутів (статичний файл /trainer/index.html у iframe).
// Тренажер після кожної спроби шле сюди postMessage; зберігаємо в users/{uid}/trainerRuns (лише для авторизованих),
// а коротко (скільки спроб, скільки складено) — у visits, і для гостей.
const STR = (v, n) => String(v ?? '').slice(0, n)

// Номери маршрутів ТСЦ № 8042, які є в тренажері (мають збігатися з database.rules.json).
const ROUTES = [1, 3, 4, 5, 6, 7, 9, 10, 12, 13, 14, 15, 8041.1, 8041.2, 8041.3, 8041.4, 8041.5] // 8041.N — маршрути ТСЦ № 8041

export default function Trainer({ user }) {
  const nav = useNavigate()
  const frameRef = useRef(null)

  const goBack = useCallback(() => {
    if (window.history.length > 1) nav(-1)
    else nav('/')
  }, [nav])

  useEffect(() => registerBackHandler(goBack), [goBack])

  // Android (встановлений застосунок): маніфест тримає портрет — на час тренажера дозволяємо поворот, після виходу повертаємо
  useEffect(() => {
    const o = window.screen?.orientation
    if (!o?.lock) return
    o.lock('any').catch(() => { /* браузер не дозволив — лишається як є */ })
    return () => { o.lock('portrait').catch(() => { /* без блокування */ }) }
  }, [])

  // iPhone (застосунок з іконки): iOS не дає сторінці повернути екран — пропонуємо відкрити тренажер у Safari
  const iosApp = typeof navigator !== 'undefined' && navigator.standalone === true

  useEffect(() => {
    const onMsg = (e) => {
      if (e.origin !== window.location.origin) return
      if (e.source !== frameRef.current?.contentWindow) return
      const d = e.data
      if (!d || d.type !== 'route-trainer-result' || d.v !== 1) return
      if (!ROUTES.includes(d.route)) return // невідомий номер маршруту не записуємо (раніше підмінявся на 7)
      const run = {
        route: d.route,
        mode: d.mode === 'exam' ? 'exam' : 'learn',
        passed: !!d.passed,
        reason: STR(d.reason, 160),
        time: Math.max(0, Math.min(7200, Number(d.time) || 0)),
        minor: Math.max(0, Math.min(99, Number(d.minor) || 0)),
        faults: Array.isArray(d.faults) ? d.faults.slice(0, 30).map((f) => ({
          code: STR(f.code, 40),
          severity: f.severity === 'serious' ? 'serious' : 'minor',
          message: STR(f.message, 120),
          t: Math.max(0, Math.min(7200, Number(f.t) || 0)),
        })) : [],
        at: Date.now(),
      }
      trainerVisit(run) // «глазок» адмінки: хто грає, зокрема гості
      if (!user?.uid) return
      push(ref(db, `users/${user.uid}/trainerRuns`), run).catch(dbFail('trainer:run', 'Результат тренування не збережено'))
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [user?.uid])

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg, #15171c)' }}>
      <div className="trainer-bar" style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: 'calc(8px + env(safe-area-inset-top, 0px)) 12px 8px',
        background: 'rgba(0,0,0,0.35)', color: '#fff', flex: '0 0 auto',
      }}>
        <button className="trainer-back" onClick={goBack} style={{
          background: 'rgba(255,255,255,0.12)', color: '#fff', border: 0, borderRadius: RAD.sm,
          padding: '8px 14px', fontSize: 15, fontWeight: 600, cursor: 'pointer',
        }}>← Назад</button>
        <div style={{ fontSize: 15, fontWeight: 700 }}>3D-тренажер маршрутів</div>
        {iosApp && (
          <a href={new URL(TRAINER_URL, window.location.origin).href} target="_blank" rel="noopener noreferrer" style={{
            marginLeft: 'auto', background: 'rgba(255,255,255,0.12)', color: '#fff', borderRadius: RAD.sm,
            padding: '8px 12px', fontSize: 13, fontWeight: 600, textDecoration: 'none', whiteSpace: 'nowrap',
          }}>🔄 Горизонтально — у Safari</a>
        )}
      </div>
      <iframe
        ref={frameRef}
        title="3D-тренажер маршрутів"
        src={TRAINER_URL}
        allow="autoplay"
        onLoad={() => { /* фокус у тренажер — клавіатура ПК працює одразу, без кліку по сцені */ try { frameRef.current?.focus(); frameRef.current?.contentWindow?.focus() } catch { /* без фокусу — працює після кліку */ } }}
        style={{ flex: 1, minHeight: 0, width: '100%', border: 0, display: 'block' }}
      />
    </div>
  )
}
