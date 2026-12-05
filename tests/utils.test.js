// Юніт-тести критичних утиліт клієнта: слоти (запис/скасування) і календар.
// Запуск: npm test (node:test, без додаткових залежностей)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockRangeUpdates, restoreRangeUpdates, rangeSlotIds } from '../src/utils/slotRules.js'
import { googleCalendarLink } from '../src/utils/calendar.js'

const P = 'timeslots/2026-12-05/'

test('блокування 2-год запису: існуючий слот зайнятий, проміжний — phantom', () => {
  const day = { slot1000: { time: '10:00', available: true, durMin: 120 } }
  const u = blockRangeUpdates(day, P, 600, 120, { bookingStart: true })
  assert.equal(u[`${P}slot1000/available`], false)
  assert.equal(u[`${P}slot1000/phantom`], undefined)
  assert.equal(u[`${P}slot1000/bookingStart`], true)
  assert.equal(u[`${P}slot1030/phantom`], true)
  assert.equal(u[`${P}slot1130/available`], false)
  assert.equal(u[`${P}slot1200/available`], undefined)
})

test('скасування повертає день як був: phantom видаляється, справжній слот вільний', () => {
  const day = {
    slot1000: { time: '10:00', available: false, durMin: 120, bookedBy: 'u1', bookingStart: true },
    slot1030: { time: '10:30', available: false, phantom: true },
    slot1200: { time: '12:00', available: true },
  }
  const u = restoreRangeUpdates(day, P, 600, 120)
  assert.equal(u[`${P}slot1030`], null)
  assert.equal(u[`${P}slot1000/available`], true)
  assert.equal(u[`${P}slot1000/bookedBy`], null)
  assert.equal(u[`${P}slot1200/available`], undefined)
})

test('скасування ідемпотентне: відсутні позиції не створюються', () => {
  assert.deepEqual(restoreRangeUpdates({}, P, 600, 120), {})
})

test('rangeSlotIds', () => {
  assert.deepEqual([...rangeSlotIds(600, 90)], ['slot1000', 'slot1030', 'slot1100'])
})

test('календар: урок після опівночі переходить на наступну дату', () => {
  const url = googleCalendarLink({ date: '2026-12-31', time: '23:30', durationHours: 1.5 })
  assert.match(decodeURIComponent(url), /dates=20261231T233000\/20270101T010000/)
})

test('календар: звичайний урок', () => {
  const url = googleCalendarLink({ date: '2026-12-05', time: '09:00', durationHours: 2 })
  assert.match(decodeURIComponent(url), /dates=20261205T090000\/20261205T110000/)
})
