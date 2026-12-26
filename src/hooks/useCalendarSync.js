import { useEffect, useRef, useState } from "react";
import { getCalendarState, requestCalendarToken } from "../firebase/db";

// Підписка на календар уроків (.ics за секретним посиланням).
// iPhone/Mac — webcal (системний календар питає «Підписатись?»), інші — Google Календар.
export const isAppleDevice = () => /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);

// prefetch — посилання отримуємо заздалегідь: тоді натискання одразу відкриває календар
// (iOS може не пустити перехід на webcal:, якщо між натисканням і переходом був запит до сервера)
export function useCalendarSync(uid, showToast, { prefetch = false } = {}) {
  const [calToken, setCalToken] = useState(null);
  const [calSubscribed, setCalSubscribed] = useState(false);
  const [calLoaded, setCalLoaded] = useState(false);
  const [calBusy, setCalBusy] = useState(false);
  const pending = useRef(null); // запит посилання, що вже йде: другий паралельний створив би інше посилання
  const askToken = reset => {
    if (pending.current && !reset) return pending.current;
    const p = requestCalendarToken(reset);
    const clear = () => { if (pending.current === p) pending.current = null; };
    pending.current = p;
    p.then(clear, clear);
    return p;
  };
  const prefetchCal = () => askToken(false).then(setCalToken).catch(() => {});
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    getCalendarState(uid).then(({ token, fetchedAt }) => {
      if (!alive) return;
      setCalSubscribed(!!fetchedAt);
      setCalLoaded(true);
      if (token) setCalToken(token);
      else if (prefetch) prefetchCal();
    });
    return () => { alive = false; };
  }, [uid, prefetch]);
  const calUrl = t => `${window.location.origin}/cal/${t}.ics`;
  const openCal = t => {
    const webcal = calUrl(t).replace(/^https?:/, "webcal:");
    if (isAppleDevice()) window.location.href = webcal;
    else window.open(`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`, "_blank", "noopener");
  };
  const syncCal = async (reset = false) => {
    if (calBusy) return;
    if (calToken && !reset) { openCal(calToken); return; }
    setCalBusy(true);
    try { const t = await askToken(reset); setCalToken(t); openCal(t); }
    catch { showToast?.("Не вдалося. Перевірте інтернет."); }
    finally { setCalBusy(false); }
  };
  const copyCal = async () => {
    try { await navigator.clipboard.writeText(calUrl(calToken)); showToast?.("Посилання скопійовано", "success"); }
    catch { showToast?.("Не вдалося скопіювати"); }
  };
  const resetCal = () => {
    if (window.confirm("Старе посилання перестане працювати — календар треба буде підписати заново. Продовжити?")) syncCal(true);
  };
  return { calToken, calSubscribed, calLoaded, calBusy, syncCal, copyCal, resetCal, prefetchCal };
}

// Підказка «Додати уроки в календар?» після запису — поки не підписався, не більше 3 разів
const HINT_KEY = "cal_hint_shown";
export function takeCalHint() {
  try {
    const n = Number(localStorage.getItem(HINT_KEY) || 0);
    if (n >= 3) return false;
    localStorage.setItem(HINT_KEY, String(n + 1));
    return true;
  } catch { return false; }
}
