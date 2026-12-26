// Номер телефону в полях входу й анкети: код країни та «0» на початку прибираються, а не обрізається кінець
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nationalDigits } from '../src/phoneCountries.js'

test('український номер у будь-якому записі — ті самі 9 цифр', () => {
  for (const v of ['671234567', '0671234567', '380671234567', '+380 67 123 45 67', '00380671234567']) assert.equal(nationalDigits(v, 'UA'), '671234567', v)
})

test('набір по одній цифрі з «0» або з коду країни дає той самий номер', () => {
  for (const typed of ['0671234567', '380671234567']) {
    let v = ''
    for (const ch of typed) v = nationalDigits(v + ch, 'UA')
    assert.equal(v, '671234567', typed)
  }
})

test('інші країни: код прибирається лише тоді, коли цифр більше, ніж у номері', () => {
  assert.equal(nationalDigits('+48 512 345 678', 'PL'), '512345678')
  assert.equal(nationalDigits('4812345678', 'DE'), '4812345678')
  assert.equal(nationalDigits('+1 (212) 555-01-23', 'US'), '2125550123')
  assert.equal(nationalDigits(null, 'UA'), '')
})
