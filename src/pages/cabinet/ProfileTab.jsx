import { useEffect, useState } from "react";
import { getCalendarToken, requestCalendarToken } from "../../firebase/db";
import { useTheme, UI_SCALES, readScale, setUiScale } from "../../hooks/useTheme";
import { useToast } from "../../hooks/useToast";
import { getInitials, formatPhone } from "../../utils/format";
import { APP_VERSION } from "../../version.js";
import "./ProfileTab.css";

const STUDENT_TYPE_LABELS = {
  school: "Автошкола",
  private: "Приватний урок",
};

const EXPERIENCE_LABELS = {
  no_license: "Не маю посвідчення, збираюсь складати іспит",
  has_license: "Маю посвідчення, не маю досвіду водіння",
  novice: "Початківець",
  basic: "Базовий",
  licensed: "З правами",
};

export default function ProfileTab({ user, profile, bookingsData, onProfileUpdate }) {
  const { theme, setTheme } = useTheme();
  const { showToast, ToastEl } = useToast();
  const [uiScale, setUiScaleLocal] = useState(readScale);

  const forceUpdate = async () => {
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
      await Promise.all(regs.map(r => r.unregister()));
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } finally {
      window.location.reload();
    }
  };

  // Підписка на календар: iPhone/Mac — webcal (системний календар питає «Підписатись?»), інші — Google Календар
  const [calToken, setCalToken] = useState(null);
  const [calBusy, setCalBusy] = useState(false);
  useEffect(() => { if (user?.uid) getCalendarToken(user.uid).then(t => { if (t) setCalToken(t); }); }, [user?.uid]);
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
    catch { showToast("Не вдалося. Перевірте інтернет."); }
    finally { setCalBusy(false); }
  };
  const copyCal = async () => {
    try { await navigator.clipboard.writeText(calUrl(calToken)); showToast("Посилання скопійовано", "success"); }
    catch { showToast("Не вдалося скопіювати"); }
  };
  const resetCal = () => {
    if (window.confirm("Старе посилання перестане працювати — календар треба буде підписати заново. Продовжити?")) syncCal(true);
  };
  if (!profile) {
    return (
      <div style={{ padding: 40, textAlign: "center", color: "var(--dim)" }}>
        Завантаження профілю...
      </div>
    );
  }

  return (
    <div className="profile-tab">
      <div className="profile-banner">
        <div className="profile-avatar">{getInitials(profile.name)}</div>
        <div className="profile-name">{profile.name}</div>
        <div className="profile-phone">{formatPhone(profile.phone || user?.phoneNumber)}</div>
      </div>

      <div className="profile-section">
        <div className="section-head">
          <div className="section-title">Анкета</div>
        </div>

        <div className="profile-row">
          <span className="key">Імʼя</span>
          <span className="val">{profile.name || "—"}</span>
        </div>
        <div className="profile-row">
          <span className="key">Тип учня</span>
          <span className="val">{STUDENT_TYPE_LABELS[profile.studentType] || "—"}</span>
        </div>
        {profile.studentType === "private" && (
          <div className="profile-row">
            <span className="key">Досвід</span>
            <span className="val">{EXPERIENCE_LABELS[profile.experience] || profile.experience || "—"}</span>
          </div>
        )}
        <div className="profile-row">
          <span className="key">Зйомка відео/аудіо для реклами</span>
          <span className="val">{profile.filmingConsent ? "Так" : "Ні"}</span>
        </div>
      </div>


      {(profile?.studentType || 'school') === 'school' && (() => {
        const hours = Math.max(0, Number(bookingsData?.schoolHours) || 0)
        const done = hours >= 40
        const shown = Math.min(hours, 40)
        const pct = Math.round((shown / 40) * 100)
        const fmtH = (n) => (Number.isInteger(n) ? n : Math.round(n * 10) / 10)
        return (
          <div className="profile-section">
            <div className="section-title">🎓 Прогрес автошколи</div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:8}}>
              <div style={{fontSize:22,fontWeight:900,color: done ? '#34d399' : 'var(--text, inherit)'}}>
                {fmtH(shown)} <span style={{fontSize:14,fontWeight:700,color:"var(--dim)"}}>/ 40 год</span>
              </div>
              <div style={{fontSize:13,fontWeight:800,color: done ? '#34d399' : '#fbbf24'}}>{pct}%</div>
            </div>
            <div style={{height:10,borderRadius:6,background:"rgba(255,255,255,0.10)",overflow:"hidden"}}>
              <div style={{width:`${pct}%`,height:"100%",borderRadius:6,background: done ? 'linear-gradient(90deg,#34d399,#10b981)' : 'linear-gradient(90deg,#fbbf24,#f59e0b)',transition:"width .4s ease"}}/>
            </div>
            <div style={{fontSize:12,color:"var(--dim)",marginTop:8,lineHeight:1.5}}>
              {done
                ? '✅ 40 годин автошколи пройдено — переходимо на приватні уроки.'
                : `Залишилось ${fmtH(40 - shown)} год до 40 годин — після них перейдемо на приватні уроки.`}
            </div>
          </div>
        )
      })()}

      <div className="profile-section">
        <div className="section-title">Контакти інструктора</div>
        <div className="contact-phone-block">
          <div className="contact-btns">
            <a href="tel:+380633855305" className="contact-btn contact-btn--call" aria-label="Зателефонувати">
              <svg viewBox="0 0 24 24" fill="currentColor"><path d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.61 21 3 13.39 3 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.57a1 1 0 01-.24 1.01l-2.21 2.21z"/></svg>
            </a>
            <a href="https://t.me/+380633855305" target="_blank" rel="noopener noreferrer" className="contact-btn contact-btn--tg" aria-label="Telegram">
              <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8l-1.7 8c-.12.57-.46.71-.93.44l-2.58-1.9-1.24 1.19c-.14.14-.25.25-.51.25l.18-2.62 4.72-4.26c.2-.18-.05-.28-.32-.1L7.6 14.47l-2.54-.79c-.55-.17-.56-.55.12-.82l9.93-3.83c.46-.17.86.11.53.77z"/></svg>
            </a>
            <a href="viber://chat?number=%2B380633855305" target="_blank" rel="noopener noreferrer" className="contact-btn contact-btn--viber" aria-label="Viber">
              <svg viewBox="0 0 24 24" fill="currentColor"><path d="M11.4 1.5C7.5 1.7 4 4.4 3.2 8.2c-.4 2-.3 3.9.4 5.7.5 1.3 1.4 2.5 2.4 3.5l.3 3.3c.1.6.8.8 1.2.4l2.4-2.1c.6.1 1.2.2 1.8.2 4.3 0 7.9-3.2 8.3-7.4.5-4.8-3-9.6-8.6-10.3zm4.5 13.2c-.4.4-1 .7-1.6.8-.3.1-.7.1-1 0-.9-.2-1.7-.6-2.5-1.1-1.5-1-2.8-2.3-3.6-3.9-.4-.8-.7-1.6-.7-2.5 0-.6.2-1.2.6-1.6.3-.4.8-.6 1.3-.6.2 0 .4 0 .5.1.2.1.3.2.4.4l1.3 1.8c.1.2.2.4.2.6 0 .2-.1.4-.3.6l-.4.4c-.1.1-.2.2-.2.3s0 .2.1.3c.4.7 1 1.3 1.6 1.8.3.2.5.2.7 0l.4-.4c.2-.2.4-.3.6-.3.2 0 .4.1.6.2l1.8 1.2c.2.1.3.3.4.5.1.4-.1.8-.2 1.4z"/></svg>
            </a>
            <a href="https://wa.me/380633855305" target="_blank" rel="noopener noreferrer" className="contact-btn contact-btn--wa" aria-label="WhatsApp">
              <svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.47 14.38c-.28-.14-1.64-.81-1.9-.9-.25-.1-.44-.14-.62.14-.18.28-.72.9-.88 1.09-.16.19-.32.21-.6.07-.28-.14-1.18-.44-2.25-1.39-.83-.74-1.39-1.66-1.56-1.94-.16-.28-.02-.43.12-.57.13-.12.28-.32.42-.48.14-.16.18-.28.28-.46.09-.18.05-.34-.02-.48-.07-.14-.62-1.5-.85-2.05-.22-.54-.45-.47-.62-.47-.16 0-.35-.02-.53-.02s-.48.07-.73.34c-.25.28-.96.94-.96 2.3 0 1.35.98 2.66 1.12 2.84.14.18 1.93 2.94 4.67 4.13.65.28 1.16.45 1.56.57.65.21 1.25.18 1.72.11.52-.08 1.64-.67 1.87-1.32.23-.65.23-1.2.16-1.32-.07-.12-.25-.19-.53-.33z"/><path d="M12.04 2C6.48 2 2 6.48 2 12.04c0 1.85.5 3.58 1.37 5.06L2 22l5.08-1.33A10.02 10.02 0 0012.04 22C17.6 22 22 17.52 22 12.04 22 6.48 17.6 2 12.04 2zm0 18.16c-1.7 0-3.28-.46-4.64-1.26l-.33-.2-3.42.9.91-3.34-.22-.34a8.15 8.15 0 01-1.28-4.38c0-4.5 3.66-8.16 8.16-8.16 4.5 0 8.16 3.66 8.16 8.16 0 4.5-3.66 8.16-8.16 8.16z"/></svg>
            </a>
          </div>
        </div>
        <a
          href="https://maps.google.com/?q=Київ,+вул.+Верховинна,+44"
          target="_blank"
          rel="noopener noreferrer"
          className="contact-link"
        >
          <div className="ico">📍</div>
          <div className="info">
            <div className="lbl">Адреса</div>
            <div className="val">Київ, Верховинна 44</div>
          </div>
        </a>
        <button type="button" className="contact-link cal-sync" data-testid="cal-sync" onClick={() => syncCal()} disabled={calBusy}>
          <div className="ico">📅</div>
          <div className="info">
            <div className="lbl">Мої уроки в календарі телефону</div>
            <div className="val">{calBusy ? "Зачекайте…" : "Синхронізувати з календарем"}</div>
          </div>
        </button>
        {calToken && (
          <div className="cal-actions">
            <button type="button" onClick={copyCal}>Скопіювати посилання</button>
            <span>·</span>
            <button type="button" onClick={resetCal} data-testid="cal-reset">Відкликати посилання</button>
          </div>
        )}
      </div>

      <div onClick={forceUpdate} style={{textAlign:"center",padding:"12px 0 4px",color:"#5a5c62",fontSize:13,fontWeight:600,letterSpacing:0.5,cursor:"pointer"}}>
        {APP_VERSION}
      </div>

      <div className="profile-section">
        <div className="section-title">🔎 Розмір інтерфейсу</div>
        <div className="edit-tiles">
          {UI_SCALES.map(sc => (
            <button key={sc.id} type="button" className={`edit-tile${uiScale === sc.id ? " selected" : ""}`} onClick={() => { setUiScale(sc.id); setUiScaleLocal(sc.id); }}>
              <span style={{display:"block",fontWeight:800,fontSize:sc.id === "s" ? 13 : sc.id === "l" ? 20 : 16,marginBottom:2}}>Аа</span>
              {sc.name}
            </button>
          ))}
        </div>
      </div>

      {ToastEl}
    </div>
  );
}
