const fixed = { '01-01': '元旦', '03-08': '妇女节', '05-01': '劳动节', '05-04': '青年节', '06-01': '儿童节', '08-01': '建军节', '09-10': '教师节', '10-01': '国庆节' };
const traditional = { 正月1: '春节', 正月15: '元宵节', 二月2: '龙抬头', 五月5: '端午节', 七月7: '七夕节', 七月15: '中元节', 八月15: '中秋节', 九月9: '重阳节', 腊月8: '腊八节' };
const terms = '春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至 小寒 大寒 立春 雨水 惊蛰'.split(' ');
const related = /农历|阴历|阳历|公历|日历|历法|节气|节日|佳节|节假|放假|调休|补班|什么节|过节|什么日子|几月几|几号|初几|除夕|过年|春节|元宵|端午|中秋|七夕|重阳|清明|国庆|元旦|冬至|夏至|\b(lunar|festival|holiday|solar terms?)\b/i;
import { holidays } from './holidays.js';
const dayMs = 86400000;

// Meeus, Astronomical Algorithms ch. 25: low-precision apparent solar longitude.
// Use a modern-date TT offset approximation. Omit crossings within 20 minutes
// of midnight (the ~0.01 degree approximation can shift the time by ~15 min).
function longitude(ms) {
  const t = ((ms + 70000) / dayMs - 10957.5) / 36525;
  const sin = deg => Math.sin(deg * Math.PI / 180);
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const mean = 280.46646 + t * (36000.76983 + 0.0003032 * t);
  return mean + (1.914602 - t * (0.004817 + 0.000014 * t)) * sin(m)
    + (0.019993 - 0.000101 * t) * sin(2 * m) + 0.000289 * sin(3 * m)
    - 0.00569 - 0.00478 * sin(125.04 - 1934.136 * t);
}

// Chinese calendar labels follow the selected civil date, using Beijing
// midnight for the Chinese almanac, not the host's local timezone.
function solarTerm(date) {
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2050) return '';
  const start = date.getTime() - 8 * 3600000;
  const margin = 20 * 60000;
  const index = Math.ceil(longitude(start + margin) / 15);
  return index * 15 <= longitude(start + dayMs - margin) ? terms[index % 24] : '';
}

function lunarDate(date) {
  try {
    const fmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
      timeZone: 'UTC', month: 'long', day: 'numeric'
    });
    if (fmt.resolvedOptions().calendar !== 'chinese') return null;
    function parts(value) {
      const fields = fmt.formatToParts(value);
      return [fields.find(p => p.type === 'month')?.value, Number(fields.find(p => p.type === 'day')?.value)];
    }
    const [month, day] = parts(date);
    if (!/^闰?[正一二三四五六七八九十冬腊]{1,2}月$/.test(month) || !(day >= 1 && day <= 30)) return null;
    const digits = '一二三四五六七八九十';
    const name = day === 20 ? '二十' : day === 30 ? '三十' : '初十廿'[Math.floor((day - 1) / 10)] + digits[(day - 1) % 10];
    let festival = traditional[month + day]; // Leap months have distinct keys.
    if (day >= 29 && parts(date.getTime() + dayMs).join('') === '正月1') festival = '除夕';
    return { label: `农历${month}${name}`, festival };
  } catch {
    return null; // Missing ICU calendar support must not invent a lunar date.
  }
}

export function calendarLine(now = new Date(), timeZone = 'Asia/Shanghai', prompt = '') {
  if (now == null) return '';
  let iso;
  try {
    const fields = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date(now));
    iso = ['year', 'month', 'day'].map(key => fields.find(p => p.type === key).value).join('-');
  } catch {
    return '';
  }
  const date = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return '';
  const lunar = lunarDate(date);
  const term = solarTerm(date);
  const schedule = holidays[iso] ? '中国大陆统一安排：'+holidays[iso] : '';
  const events = [schedule, fixed[iso.slice(5)], lunar?.festival, term === '清明' ? '清明节' : term].filter(Boolean);
  if (!events.length && !related.test(prompt) && !terms.some(term => !['雨水', '小雪', '大雪'].includes(term) && String(prompt).includes(term))
      && !Object.values(traditional).some(name => String(prompt).includes(name))
      && !Object.values(fixed).some(name => String(prompt).includes(name))) return '';
  return `今日历法：${[iso, lunar?.label, ...events].filter(Boolean).join('，')}。`;
}
