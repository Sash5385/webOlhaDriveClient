import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut
} from 'firebase/auth'
import { auth } from './config'

let recaptchaVerifier = null
let confirmationResult = null

export const isIOSDevice = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
// In-app browsers (Viber, Telegram, Instagram) block Firebase storage
export const isInAppBrowser = () => {
  // Застосунок, встановлений на «Домівку» iPhone, теж не має «Safari/» в UA — але це не Viber
  if (navigator.standalone === true) return false
  const ua = navigator.userAgent
  return /Viber|FBAN|FBAV|Instagram|TelegramBot|Line\//.test(ua) ||
    (isIOSDevice() && !/Safari\//.test(ua) && !/CriOS/.test(ua) && !/FxiOS/.test(ua))
}

export function initRecaptcha(containerId = 'recaptcha-container', force = false, onSolved = null, onExpired = null) {
  if (recaptchaVerifier && !force) return recaptchaVerifier
  clearRecaptcha()
  recaptchaVerifier = new RecaptchaVerifier(auth, containerId, {
    size: isIOSDevice() ? 'normal' : 'invisible',
    callback: onSolved ?? (() => {}),
    'expired-callback': () => {
      clearRecaptcha() // без clear() блок лишається зайнятим, і нова перевірка не створюється
      if (onExpired) onExpired()
    },
  })
  return recaptchaVerifier
}

export function getSmsErrorMessage(code) {
  switch (code) {
    case 'auth/invalid-phone-number': return 'Невірний формат номера телефону'
    case 'auth/too-many-requests': return 'Забагато спроб. Спробуй пізніше або використай Email'
    case 'auth/quota-exceeded': return 'SMS-ліміт вичерпано. Увійди через Email'
    case 'auth/captcha-check-failed':
    case 'auth/invalid-app-credential': return 'Перевірка не пройдена. Оновіть сторінку'
    case 'auth/missing-phone-number': return 'Введи номер телефону'
    case 'auth/user-disabled': return 'Акаунт заблоковано'
    case 'auth/web-storage-unsupported': return 'Браузер блокує сховище. Відкрий у Safari або Chrome'
    case 'auth/unauthorized-domain': return 'Домен не авторизований. Зверніться до адміністратора'
    case 'auth/network-request-failed': return 'Помилка мережі. Перевір зʼєднання і спробуй ще раз'
    case 'auth/internal-error': return 'Внутрішня помилка Firebase. Спробуй Email'
    case 'auth/operation-not-allowed': return 'SMS-вхід вимкнено. Використай Email'
    default: return `Не вдалось надіслати SMS. Спробуй Email (${code ?? 'unknown'})`
  }
}

export async function renderRecaptcha(containerId = 'recaptcha-container', onSolved = null, onExpired = null) {
  const verifier = initRecaptcha(containerId, false, onSolved, onExpired)
  try { await verifier.render() } catch (e) { console.error('[reCAPTCHA render]', e.code, e.message) }
}

// containerId used for resend (different container on SMS step)
export async function sendSmsCode(phoneNumber, containerId = 'recaptcha-container') {
  const verifier = initRecaptcha(containerId)
  confirmationResult = await signInWithPhoneNumber(auth, phoneNumber, verifier)
  return confirmationResult
}

export async function verifySmsCode(code) {
  if (!confirmationResult) throw new Error('Спочатку надішли SMS код')
  const result = await confirmationResult.confirm(code)
  return result.user
}

// Прибирає лише перевірку «я не робот»; надісланий код лишається чинним
export function clearRecaptcha() {
  if (!recaptchaVerifier) return
  try { recaptchaVerifier.clear() } catch {}
  recaptchaVerifier = null
}

export function getCodeErrorMessage(code) {
  switch (code) {
    case 'auth/invalid-verification-code':
    case 'auth/missing-verification-code': return 'Невірний код'
    case 'auth/code-expired':
    case 'auth/session-expired': return 'Код застарів. Натисніть «Надіслати ще раз»'
    case 'auth/too-many-requests': return 'Забагато спроб. Спробуй пізніше або використай Email'
    case 'auth/user-disabled': return 'Акаунт заблоковано'
    default: return 'Не вдалося перевірити код. Перевірте інтернет і спробуйте ще раз'
  }
}

export async function resetRecaptcha() {
  clearRecaptcha()
  confirmationResult = null
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider()
  const result = await signInWithPopup(auth, provider)
  return result.user
}

export async function signOut() {
  await fbSignOut(auth)
  await resetRecaptcha()
}
