// Округлі піктограми погоди (замість емодзі, які на деяких телефонах виглядають квадратними).
// Усі лінії із заокругленими кінцями, хмарка — з круглих дуг.
const CLOUD = "M7.5 18.5h9a3.75 3.75 0 0 0 .55-7.46A5.25 5.25 0 0 0 7 11.2a3.65 3.65 0 0 0 .5 7.3Z";

function Sun({ cx = 12, cy = 12, r = 4.2, color = "#fbbf24" }) {
  const rays = [0, 45, 90, 135, 180, 225, 270, 315];
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={color}/>
      {rays.map(a => {
        const rad = (a * Math.PI) / 180;
        const r1 = r + 2.2, r2 = r + 4;
        return <line key={a} x1={cx + r1 * Math.cos(rad)} y1={cy + r1 * Math.sin(rad)} x2={cx + r2 * Math.cos(rad)} y2={cy + r2 * Math.sin(rad)}
          stroke={color} strokeWidth="1.8" strokeLinecap="round"/>;
      })}
    </g>
  );
}

export function WeatherIcon({ kind, size = 12 }) {
  const cloud = (fill = "#cbd5e1") => <path d={CLOUD} fill={fill} stroke="none"/>;
  let body;
  switch (kind) {
    case "sun": body = <Sun/>; break;
    case "partly": body = <><g transform="translate(-3.2 -3.4) scale(0.8)"><Sun/></g>{cloud()}</>; break;
    case "fog": body = <g stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round"><line x1="4" y1="9" x2="20" y2="9"/><line x1="6" y1="13" x2="18" y2="13"/><line x1="4" y1="17" x2="20" y2="17"/></g>; break;
    case "rain": body = <g transform="translate(0 -3)">{cloud()}<g stroke="#60a5fa" strokeWidth="1.8" strokeLinecap="round"><line x1="9" y1="21" x2="8.2" y2="23"/><line x1="12.5" y1="21" x2="11.7" y2="23"/><line x1="16" y1="21" x2="15.2" y2="23"/></g></g>; break;
    case "snow": body = <g transform="translate(0 -3)">{cloud()}<g fill="#e0f2fe"><circle cx="8.5" cy="22" r="1.2"/><circle cx="12" cy="23" r="1.2"/><circle cx="15.5" cy="22" r="1.2"/></g></g>; break;
    case "ice": body = <g transform="translate(0 -3)">{cloud()}<g stroke="#7dd3fc" strokeWidth="1.8" strokeLinecap="round"><line x1="9" y1="21" x2="8.2" y2="23"/><line x1="15.5" y1="21" x2="14.7" y2="23"/></g><circle cx="12.2" cy="22.3" r="1.2" fill="#e0f2fe"/></g>; break;
    case "storm": body = <g transform="translate(0 -3)">{cloud("#94a3b8")}<path d="M12.5 19.5 10.5 23h2.6l-1.4 3" fill="none" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></g>; break;
    case "cloud":
    default: body = cloud(); break;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      style={{ display: "inline-block", verticalAlign: "-2px", overflow: "visible", flexShrink: 0 }}>
      {body}
    </svg>
  );
}
