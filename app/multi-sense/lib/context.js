import { SENSE_START, SENSE_END, timeInfo, weatherAge, isWeatherPrompt, fullWeatherLines } from './core.js';
import { calendarLine } from './calendar.js';
import { holidays } from './holidays.js';
import { conversationGap } from './rhythm.js';
import { messageText, isUserRole } from './injection.js';

const calendar = /农历|节日|节气|假期|放假|补班|调休|什么节|什么日子|春节|中秋|元旦|端午|国庆|周末上班|\bholiday\b/i;
const time = /几点|现在时间|当前时间|日期|几号|星期几|周几|几月几|今天是(?:哪天|哪一[天日])|今天明天|[今明]天.{0,5}(安排|计划)|今晚.{0,5}(安排|计划)|\bwhat (?:time|day|date)\b/i;
const ignore = /```|只输出|只返回|原样|逐字|翻译|润色|改写|写一[篇首]|写个故事|代码|脚本|插件|扩展|拓展|函数|组件|接口|正则|数据库|调试|编译|报错|修复|按钮|样式|提示词|模型参数|日期格式|时间格式|\bcron\b|\b(?:api|bug|css|json|html|python|javascript|typescript|sql|git|translate)\b/i;
const outdoors = /出门|出行|通勤|跑步|穿什么|散步|骑车|露营|遛狗/;
const resume = /^(继续(吧|之前|刚才|上次)?|接着|我回来了|恢复进度|接上|进度怎么样|到哪了|continue\b)/i;
const gapRequest = /过了多久|隔了多久|离开多久|距上次|相隔多久/;

// Mean synodic month, referenced to the 2000-01-06 18:14 UTC new moon.
export function moonLine(now) {
  const cycles = (now.getTime()-Date.UTC(2000,0,6,18,14))/86400000/29.530588853;
  const phase = ['新月','娥眉月','上弦月','盈凸月','满月','亏凸月','下弦月','残月'][Math.round((cycles-Math.floor(cycles))*8)%8];
  return '月相约为'+phase+'（平均朔望月估算）';
}

const visiblePrompt = content => messageText(content).replace(/\[hana_(reference|context)\][\s\S]*?\[\/hana_\1\]/g,'').trim();

export function decide(messages, state) {
  const last = messages.at(-1);
  if (!isUserRole(last?.role)) return null;
  const prompt = visiblePrompt(last.content);
  if (!prompt || prompt.includes(SENSE_START) || ignore.test(prompt) || prompt.length>600) return null;
  const rich = state.mode==='rich';
  const quiet = state.mode==='quiet';
  // Ignore host-only messages and avoid repeating the hint during active chat.
  const hello = !quiet && /^(?:你好|您好|早安|早上好|早|午安|中午好|下午好|晚上好|晚安|嗨嗨?|哈[喽啰罗]|hi|hello|hey)[呀啊哇啦哟哦呢～~！!。,.，\s👋😊☺️]*$/iu.test(prompt) &&
    (!messages.some(m=>m!==last && isUserRole(m?.role) && visiblePrompt(m.content)) || Boolean(conversationGap(messages,state.timeZone)));
  const gap = gapRequest.test(prompt) || (!quiet && resume.test(prompt)) ? conversationGap(messages,state.timeZone) : '';
  const outside = outdoors.test(prompt);
  const explicit = isWeatherPrompt(prompt.replace(/出门|出行|通勤|跑步|穿什么/g,'')) || /预警|空气污染|日照|降水|带不带伞/.test(prompt);
  const weather = state.autoWeather && (explicit || (!quiet && outside));
  const clock = time.test(prompt) && (!quiet || !/安排|计划/.test(prompt)) || /^(现在|当地).{0,4}时间/.test(prompt) || (!quiet && /^(今晚|明早|今天|明天).{0,10}(适合|做什么|怎么学)/.test(prompt));
  const almanac = state.calendar && (calendar.test(prompt) || (!quiet && /今天|明天/.test(prompt) && /上班吗|休息吗/.test(prompt)));
  const moon = /月相|满月|月亮|新月|moon phase/i.test(prompt);
  if (!(hello || clock || almanac || moon || gap || weather)) return null;
  return {prompt,hello,clock,almanac,moon,gap,weather,rich,explicit};
}

export function passive(state, plan, now) {
  if (!plan) return '';
  const t = timeInfo(now,state.timeZone);
  const fields = [];
  const date = new Date(t.date+'T12:00:00Z');
  const offset = /前天/.test(plan.prompt) ? -2 : /昨天|昨日|昨晚/.test(plan.prompt) ? -1 : /后天/.test(plan.prompt) ? 2 : /明天|明日|明早|明晚/.test(plan.prompt) ? 1 : 0;
  date.setUTCDate(date.getUTCDate()+offset);
  const label = ['前天','昨日','今日','明日','后天'][offset+2];
  if (plan.clock) fields.push(offset ? label+'：'+date.toISOString().slice(0,10)+' 星期'+'日一二三四五六'[date.getUTCDay()]+' '+t.timeZone : `${t.date} ${t.weekday} ${t.time} ${t.timeZone}`);
  else if (plan.hello) fields.push(t.phase+' '+t.time+'（本地，仅问候，无需调用工具或报时）');
  if (plan.gap) fields.push(plan.gap);
  if (plan.almanac || (plan.hello && plan.rich && state.calendar)) {
    const line = calendarLine(date,'UTC',plan.almanac?'农历':'').replace('今日历法',label+'历法');
    const iso = date.toISOString().slice(0,10);
    if (plan.almanac && /放假|补班|调休|上班|休息|假期/.test(plan.prompt) && !holidays[iso]) {
      fields.push(/^202[67]/.test(iso) ? label+'无统一调休记录，星期'+'日一二三四五六'[date.getUTCDay()] : '该年份无内置调休数据');
    }
    if (line) fields.push(line);
  }
  if (plan.moon) fields.push(moonLine(now));
  if (state.autoWeather && (plan.weather || (plan.hello && plan.rich))) {
    const w = state.weather;
    const named = plan.prompt.match(/^(?:请问|帮我查(?:一下)?|查询|查一下)?([\u4e00-\u9fa5]{2,9}?)(?:市|县|区)?(?:今天|明天|今晚|现在)?(?:的)?(?:天气|气温|会下雨)/)?.[1];
    if (named && !/^(?:现在|当地|本地|这边|今天|明天|今晚|明日|最近|目前|此刻|今天的|看看|今日|这儿|这里|我这边)$/.test(named) && ![state.city,w?.city].some(x=>x?.includes(named))) return '';
    if (weatherAge(w,now)<3600000) {
      const lines = fullWeatherLines(state,w,now);
      const [place,live,...rest] = lines;
      if (plan.hello) fields.push(state.city ? live : '网络估计：'+live);
      else {
        const selected = rest.filter (x=>!x.startsWith('天气数据时间') && !x.startsWith('仅有获取时间'));
        const targeted = selected.filter(s =>
          (/日出|日落|日照/.test(plan.prompt) && /日出|日落/.test(s)) ||
          (/空气|aqi/i.test(plan.prompt) && s.includes('AQI')) ||
          (/防晒|紫外线/.test(plan.prompt) && s.includes('紫外线')) ||
          (/明天|明日/.test(plan.prompt) && s.startsWith('明日：')) ||
          (/伞|雨|降水/.test(plan.prompt) && s.includes('降水')) ||
          (/预警/.test(plan.prompt) && s.startsWith('天气留意')));
        fields.push(place);
        if (!targeted.length || plan.rich || /天气|气温|带伞|通勤|下雨/.test(plan.prompt)) fields.push(live);
        fields.push(...targeted);
        if (!targeted.length || plan.rich || /伞|降雨|下雨/.test(plan.prompt)) fields.push(...selected.filter(s=>plan.rich || /降水|体感|天气留意|温度变化|气温变化/.test(s)));
      }
    } else if (plan.explicit) fields.push(w?'天气已过期':'暂无可靠天气');
  }
  const budget = plan.rich ? 300 : 180;
  let body='';
  for (const item of new Set(fields)) {
    if (!item) continue;
    const next = item.replace(/[\r\n【】]/g,' ').trim();
    if (next.length+body.length+1<=budget) body += (body?' · ':'')+next;
  }
  return body ? `${SENSE_START}\n环境参考：${body}\n${SENSE_END}` : '';
}
