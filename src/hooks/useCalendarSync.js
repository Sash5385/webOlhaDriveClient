import { useEffect, useState } from "react";
import { getCalendarToken, requestCalendarToken } from "../firebase/db";

// Підписка на календар уроків (.ics за секретним посиланням).
// iPhone/Mac — webcal (системний календар питає «Підписатись?»), інші — Google Календар.
export function useCalendarSync(uid, showToast) {
  const [calToken, setCalToken] = useState(null);
  const [calLoaded, setCalLoaded] = useState(false);
  const [calBusy, setCalBusy] = useState(false);
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    getCalendarToken(uid).then(t => { if (!alive) return; if (t) setCalToken(t); setCalLoaded(true); });
    return () => { alive = false; };
  }, [uid]);
  const calUrl = t => `${window.location.origin}/cal/${t}.ics`;
  const openCal = t => {
    const webcal = calUrl(t).replace(/^https?:/, "webcal:");
    if (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)) window.location.href = webcal;
    else window.open(`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`, "_blank", "noopener");
  };
  const syncCal = async (reset = false) => {
    if (calBusy) return;
    if (calToken && !reset) { openCal(calToken); return; }
    setCalBusy(true);
    try { const t = await requestCalendarToken(reset); setCalToken(t); openCal(t); }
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
  return { calToken, calLoaded, calBusy, syncCal, copyCal, resetCal };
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
