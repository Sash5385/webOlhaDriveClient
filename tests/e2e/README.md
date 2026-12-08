# E2E-тести учня

Браузерні тести (Playwright, Chromium з емуляцією iPhone 15 Pro Max) проти справжньої збірки клієнта,
яка працює з **емулятором Realtime Database**. Firebase Auth мокається (див. нижче), реальна база та
Cloud Functions не зачіпаються.

## Запуск

```bash
npm run test:e2e                     # усі сценарії
E2E_ONLY="скасування" npm run test:e2e   # лише сценарії, у назві яких є фрагмент
CHROME_PATH=/шлях/до/chromium npm run test:e2e   # свій Chromium (локально)
```

Потрібні Java (для емулятора БД) і Chromium для Playwright (`npx playwright install chromium`).
У CI — `.github/workflows/e2e.yml`: **блокує деплой** (`deploy.yml` викликає його перед викладкою; аварійно — ручний запуск Deploy з `skip_e2e`).

## Як це працює

1. `run.cjs` збирає клієнт у `dist-e2e/` із `VITE_FIREBASE_DATABASE_URL=http://127.0.0.1:9000/?ns=demo-e2e-default-rtdb`
   (SDK сам розпізнає localhost як емулятор) і фейковим apiKey.
2. `firebase emulators:exec` (firebase-tools@13) піднімає емулятор БД зі **справжніми правилами**
   (`database.rules.json` — копія з адмін-репозиторію) і запускає `booking.e2e.cjs`.
   Сід і читання бази — від імені `owner` (повз правила), дії в браузері — під правилами.
3. Тест запускає `vite preview`, на кожен сценарій чистить базу (`lib.seed()`) і відкриває нову сторінку.
4. **Мок Auth** (`lib.mockAuth`): запити `identitytoolkit`/`securetoken` перехоплюються, повертається
   непідписаний JWT (емулятор БД такі приймає). Вхід — звичайна форма Email → «Увійти».
5. Перевірки робляться і в інтерфейсі, і прямим читанням бази (`lib.read`).

> **Синхронізація правил:** при зміні `webOlhaDrive/database.rules.json` скопіюйте його в `tests/e2e/`.
> `run.cjs` попереджає, якщо поруч лежить адмін-репозиторій і копія відрізняється.

## Сценарії

| Сценарій | Що перевіряє |
|---|---|
| правила БД діють | учень читає свої записи, чужі записи й список користувачів — 401 |
| запис на урок | вибір дати/часу → запис `pending` з ціною 600 і імʼям з профілю; слот зайнято цим учнем, сусідній вільний; кнопку «Записатись» не перекриває банер встановлення |
| скасування запису | двокроковий confirm; `cancelled` + `cancelledBy=student`; слот знову вільний |
| перенесення запису | стара запис `cancelled` + `cancelledBy=reschedule`, нова на іншу дату/час; старий слот вільний, новий зайнятий |
| черга на зайняте місце | `queue/{дата_час}/entries/{uid}` зі статусом waiting + `userQueue`; чужий слот не змінюється; броні немає |
| заблокований учень | усі слоти виглядають зайнятими, у чергу/бронь нічого не пишеться |
| вікно minChangeHours | урок раніше ніж за 24 год: «Скасувати»/«Перенести» неактивні, запис і слот не змінюються |

## Додавання сценарію

Додайте функцію в обʼєкт `scenarios` у `booking.e2e.cjs`: `await L.seed()` (+ `L.seedBooking`, `L.seedTakenByOther`),
`newPage` → `login`, дії через `data-testid` (`day-YYYY-MM-DD`, `slot-HH:MM`, `book-confirm`, `cancel-btn`,
`cancel-yes`, `reschedule-btn`, `rs-day-…`, `rs-slot-…`, `reschedule-confirm`, `queue-confirm`, `success-close`,
`booking-{id}`), перевірки через `check(...)` та `L.read(path)`.
