import { getMessaging, getToken, onMessage } from 'firebase/messaging'
import { app } from './config'
import { ref, set, remove } from 'firebase/database'
import { db } from './config'

// ⚠️ ЗГЕНЕРУЙ VAPID KEY В Firebase Console:
// Project Settings → Cloud Messaging → Web Push certificates → Generate key pair
const VAPID_KEY = 'BJzB84MYVCjYxFGRJa1t2hTyMjlyYhCfDBz_wgD8VCX84rUA1ircVYMkCEe8gYrKkceaM6Mweup8AW9DoFUyncY'

let messaging = null

// Стабільний id цього браузера/пристрою — щоб токени з різних пристроїв
// (ПК і телефон одного учня) не перезаписували один одного в БД.
function getDeviceId() {
  const KEY = 'id4_device_id'
  try {
    let id = localStorage.getItem(KEY)
    if (!id) {
      id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
      localStorage.setItem(KEY, id)
    }
    return id
  } catch {
    return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
  }
}

export async function getFirebaseSwReg() {
  if (!('serviceWorker' in navigator)) return undefined
  const regs = await navigator.serviceWorker.getRegistrations()
  // Use a unique scope to avoid conflict with VitePWA's sw.js (both default to scope /)
  // Without a unique scope, Firebase SW stays in "waiting" and push events go to VitePWA SW
  const reg = regs.find(r => r.scope?.includes('firebase-push'))
    || await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/firebase-push/' })
  // Підписатись на push можна лише з активним воркером: одразу після реєстрації він ще встановлюється,
  // getToken падав, і сповіщень не було аж до наступного запуску застосунку
  const sw = !reg.active && (reg.installing || reg.waiting)
  if (sw) await new Promise(resolve => {
    const done = () => { if (sw.state === 'activated' || sw.state === 'redundant') resolve() }
    sw.addEventListener('statechange', done)
    done()
    setTimeout(resolve, 10000)
  })
  return reg
}

// iPhone/iPad (iPadOS 13+ видає себе за Mac, тому ще перевіряємо тач).
export function isIOS() {
  const ua = navigator.userAgent || ''
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true
}

// Стан сповіщень для банера в кабінеті:
// 'ios-browser' — iPhone у Safari: Web Push працює лише з іконки на початковому екрані (iOS 16.4+);
// 'unsupported' — браузер не вміє; інакше — Notification.permission ('default' | 'granted' | 'denied').
export function pushSupportState() {
  const supported = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
  if (!supported) return isIOS() && !isStandalone() ? 'ios-browser' : 'unsupported'
  return Notification.permission
}

export function initMessaging() {
  if (!('Notification' in window)) {
    console.warn('Браузер не підтримує сповіщення')
    return null
  }
  if (!messaging) {
    messaging = getMessaging(app)
  }
  return messaging
}

// interactive=true — виклик з натискання кнопки. iOS показує запит дозволу ЛИШЕ
// у відповідь на дію користувача: автоматичний запит після входу там ігнорується,
// тому без кнопки учні на айфоні не отримували пушів зовсім. Тут requestPermission()
// має бути першим await — інакше iOS вважає, що «жест» уже минув.
export async function requestNotificationPermission(uid, { interactive = false } = {}) {
  const msg = initMessaging()
  if (!msg) return null

  if (!interactive && Notification.permission !== 'granted' && isIOS()) return null

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission()
  if (permission !== 'granted') return null

  try {
    const swReg = await getFirebaseSwReg()
    const token = await getToken(msg, { vapidKey: VAPID_KEY, ...(swReg ? { serviceWorkerRegistration: swReg } : {}) })
    if (token && uid) {
      const deviceId = getDeviceId()
      await set(ref(db, `users/${uid}/fcmTokens/${deviceId}`), token)
      await set(ref(db, `studentTokens/${uid}/${deviceId}`), token)
    }
    return token
  } catch (e) {
    console.error('FCM token error:', e)
    return null
  }
}

// Вихід з акаунту: цей пристрій більше не отримує сповіщення цього учня
export async function removePushToken(uid) {
  if (!uid) return
  const id = getDeviceId()
  await Promise.race([
    Promise.all([remove(ref(db, `users/${uid}/fcmTokens/${id}`)), remove(ref(db, `studentTokens/${uid}/${id}`))]),
    new Promise(r => setTimeout(r, 3000)), // без мережі вихід не блокуємо
  ]).catch(() => {})
}

export function onForegroundMessage(callback) {
  const msg = initMessaging()
  if (!msg) return () => {}
  return onMessage(msg, callback)
}
