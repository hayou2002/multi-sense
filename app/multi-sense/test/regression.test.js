import { decide, passive } from '../lib/context.js';
function buildSenseSnapshot(state, prompt, now) {
  return passive(state,decide([{role:'user',content:prompt}],state),now);
}
import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarLine } from '../lib/calendar.js';
import { conversationGap } from '../lib/rhythm.js';
import { weatherTimeline,weatherWindowLines } from '../lib/weather-windows.js';
import { isWeatherPrompt,normalizeState,weatherCode } from '../lib/core.js';
const now = new Date('2026-12-30T17:30:00+08:00');
const zone='Asia/Shanghai';
test('过期小时、过期缓存不得提示未来降雨',()=>{
  const rainAt='2026-11-27T00:00';
  const w=weatherTimeline({hourly:{time:[rainAt],precipitation:[1]}},null,now);
  assert.equal(w.rainAt,null);
  assert.deepEqual(weatherWindowLines({window:{rainAt}},zone,now),[]);
  const snapshot=buildSenseSnapshot({timeZone:zone,autoWeather:true,weather:{observedAt:'2026-11-26 23:00:00',fetchedAt:now.toISOString(),window:{rainAt}}},'下雨吗',now);
  assert.match(snapshot,/过期/); assert.doesNotMatch(snapshot,/预计/);
});
test('日落判断精确到分钟，保留零值紫外线及体感',()=>{
  const window=weatherTimeline({daily:{sunset:['2026-12-30T17:05','2026-12-31T17:06'],sunrise:['2026-12-31T06:00']},current:{uv_index:0,apparent_temperature:0}},null,now);
  const lines=weatherWindowLines({window},zone,now).join('');
  assert.match(lines,/明日日出/);assert.match(lines,/明日日落/);assert.match(lines,/紫外线指数 0/);assert.match(lines,/体感约 0/);
});
test('中文时间词、英文子串不触发天气',()=>{
  for(const s of ['Windows','training','今天修 bug','明天开会','阴影']) assert.equal(isWeatherPrompt(s),false);
  assert.ok(isWeatherPrompt('要带伞吗'));assert.equal(weatherCode(63),'雨');
});
test('更换、清空城市或更换时区不沿用旧天气',()=>{
  for(const config of [{city:'杭州'},{city:''},{timeZone:'UTC'}])assert.equal(normalizeState({city:'上海',weather:{}},config).weather,null);
});
test('补班与放假分开，历法允许关闭',()=>{
  assert.match(calendarLine(new Date('2027-01-31T01:00Z'),zone,''),/补班/);
  assert.match(calendarLine(new Date('2026-10-01T01:00Z'),zone,''),/放假/);
  assert.doesNotMatch(buildSenseSnapshot({calendar:false,timeZone:zone},'农历',now),/今日历法/);
});
test('仅用本会话两个可信时间戳计算跨日间隔',()=>{
  const messages=['2025-01-01T23:50+08:00','2025-01-02T00:30+08:00'].map(timestamp=>({role:'user',timestamp}));
  assert.match(conversationGap(messages,zone),/40分钟（已跨日）/);
  assert.equal(conversationGap([...messages,{role:'user'}],zone),'');
});
