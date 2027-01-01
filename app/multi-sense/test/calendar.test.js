import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarLine } from '../lib/calendar.js';

const line = (date, prompt) => calendarLine(new Date(`${date}T04:00:00Z`), 'Asia/Shanghai', prompt);

test('ordinary days stay silent unless relevant; never echo prompt or infer workdays', () => {
  assert.equal(line('2025-02-07', '今天天气怎么样'), '');
  assert.match(line('2025-02-07', '农历几号？\n调休吗'), /^今日历法：2025-02-07，农历正月初十。$/);
  assert.match(line('2025-02-17', '节气'), /正月二十/);
});

test('civil date changes at selected timezone midnight', () => {
  const now = new Date('2025-01-28T16:00:00Z');
  assert.match(calendarLine(now, 'Asia/Shanghai'), /2025-01-29，农历正月初一，春节/);
  assert.match(calendarLine(now, 'UTC'), /2025-01-28，农历腊月廿九，除夕/);
  assert.match(line('2024-02-09'), /腊月三十，除夕/);
});

test('lunar festivals, leap month and coinciding holidays', () => {
  assert.match(line('2025-05-31'), /端午节/);
  assert.match(line('2025-07-25', '阴历'), /闰六月初一/);
  assert.match(line('2020-10-01'), /国庆节，中秋节/);
  assert.match(line('2026-02-17'), /春节/);
});

test('solar terms including longitude wrap and year boundary', () => {
  for (const [day, term] of [['01-05','小寒'], ['02-03','立春'], ['03-20','春分'], ['04-04','清明节'], ['06-21','夏至'], ['12-21','冬至']]) {
    assert.ok(line(`2025-${day}`).includes(term), term);
  }
  assert.doesNotMatch(line('2025-04-05', '节气'), /清明/);
});

test('invalid inputs fail quietly', () => {
  assert.equal(calendarLine(new Date(NaN), 'UTC', '农历'), '');
  assert.equal(calendarLine(new Date(), 'Invalid/City', '农历'), '');
});

test('unsupported Chinese calendar does not mislabel Gregorian dates', t => {
  const native = Intl.DateTimeFormat;
  t.mock.method(Intl, 'DateTimeFormat', function (locale, options) {
    return new native('en-CA', options);
  });
  assert.equal(line('2025-01-01'), '今日历法：2025-01-01，元旦。');
  assert.equal(line('2025-01-29'), '');
});
