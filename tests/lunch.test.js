// Обід конкретного дня в клієнті (src/utils/lunch.js): той самий порядок, що в адмінці —
// обід на дату (dateOverrides) → розклад дня тижня → загальні налаштування.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lunchForDate, isBlockedByLunchOn } from '../src/utils/lunch.js'

// 2026-12-15 — вівторок (dow 1)
const base = {
  lunchEnabled: true, lunchStart: 12, lunchEnd: 13,
  weekSchedule: [
    { enabled: true, start: 9, end: 18, lunchEnabled: true, lunchStart: 12, lunchEnd: 13 },
    { enabled: true, start: 9, end: 18, lunchEnabled: true, lunchStart: 13, lunchEnd: 14 },
  ],
}

test('обід на дату (перетягнутий в адмінці) має пріоритет', () => {
  const s = { ...base, dateOverrides: [{ date: '2026-12-15', type: 'custom', lunchEnabled: true, lunchStart: 15, lunchEnd: 16 }] }
  assert.deepEqual(lunchForDate(s, '2026-12-15'), { lunchEnabled: true, lunchStart: 15, lunchEnd: 16 })
  assert.equal(isBlockedByLunchOn(s, '2026-12-15', '15:00', 1), true)
  assert.equal(isBlockedByLunchOn(s, '2026-12-15', '12:00', 1), false) // загальний обід цього дня не діє
  assert.equal(isBlockedByLunchOn(s, '2026-12-15', '13:00', 1), false) // і обід з розкладу вівторка теж
  assert.equal(isBlockedByLunchOn(s, '2026-12-15', '14:00', 2), true)  // 2-год урок заходить на обід
})

test('обід на дату не чіпає інших днів', () => {
  const s = { ...base, dateOverrides: [{ date: '2026-12-15', type: 'custom', lunchEnabled: true, lunchStart: 15, lunchEnd: 16 }] }
  assert.equal(isBlockedByLunchOn(s, '2026-12-22', '13:00', 1), true)  // інший вівторок — з розкладу
  assert.equal(isBlockedByLunchOn(s, '2026-12-22', '15:00', 1), false)
})

test('без обіду на дату — розклад дня тижня, а не загальний', () => {
  assert.equal(isBlockedByLunchOn(base, '2026-12-15', '13:00', 1), true)
  assert.equal(isBlockedByLunchOn(base, '2026-12-15', '12:00', 1), false)
  assert.equal(isBlockedByLunchOn(base, '2026-12-14', '12:00', 1), true) // понеділок
})

test('override лише з годинами роботи бере обід з розкладу дня', () => {
  const s = { ...base, dateOverrides: [{ date: '2026-12-15', type: 'custom', start: 10, end: 16 }] }
  assert.deepEqual(lunchForDate(s, '2026-12-15'), { lunchEnabled: true, lunchStart: 13, lunchEnd: 14 })
})

test('обід вимкнено на дату', () => {
  const s = { ...base, dateOverrides: [{ date: '2026-12-15', type: 'custom', lunchEnabled: false }] }
  assert.equal(isBlockedByLunchOn(s, '2026-12-15', '13:00', 1), false)
})

test('закритий override не дає обіду — далі розклад/загальний', () => {
  const s = { ...base, dateOverrides: [{ date: '2026-12-15', type: 'closed', lunchStart: 15, lunchEnd: 16 }] }
  assert.equal(lunchForDate(s, '2026-12-15').lunchStart, 13)
})

test('без розкладу і без дати — загальні налаштування', () => {
  const s = { lunchEnabled: true, lunchStart: 12.5, lunchEnd: 13.5 }
  assert.equal(isBlockedByLunchOn(s, '2026-12-15', '13:00', 1), true)
  assert.equal(isBlockedByLunchOn(s, null, '11:00', 1), false)
  assert.equal(isBlockedByLunchOn(s, null, '12:00', 1), true)
  assert.equal(isBlockedByLunchOn(s, null, '11:30', 1), false) // 11:30–12:30 впритул до 12:30
  assert.equal(isBlockedByLunchOn({}, '2026-12-15', '12:00', 1), true) // дефолт адмінки 12–13
})

test('урок впритул до обіду не блокується', () => {
  assert.equal(isBlockedByLunchOn(base, '2026-12-14', '11:00', 1), false)
  assert.equal(isBlockedByLunchOn(base, '2026-12-14', '13:00', 1), false)
})
