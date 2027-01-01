import { calendarLine } from './calendar.js';
import { moonLine } from './context.js';
import { fullWeatherLines, timeInfo, validTimeZone, weatherCode } from './core.js';
import { weatherTimeline, weatherWindowLines } from './weather-windows.js';

const placeLabel = p => [...new Set([p.country,p.admin1,p.admin2,p.name].filter(Boolean))].join('·');
const reply = text => ({content:[{type:'text',text}]});

export async function lookupPlace(topic, input, getJson) {
  const name = String(input || '').trim();
  if (!/^[\p{L}\p{M}0-9 ,，.'·-]{1,55}$/u.test(name)) return '请只提供城市或区县名，可用逗号补充省份。';
  const url = 'https://geocoding-api.open-meteo.com/v1/search?count=5&language=zh&name='+encodeURIComponent(name.replace('，',','));
  const results = (await getJson(url,4500)).results || [];
  const places = results.filter(p => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && validTimeZone(p.timezone));
  if (!places.length) return '未找到可靠地点，请换用城市名或补充省份。';
  if (topic==='place' || places.length>1) return '地点候选（未保存）'+(places.length>1?'，请确认地区再查询':'')+'：\n'+places.map(p=>placeLabel(p)+' '+p.timezone).join('\n');
  const p = places[0];
  const vars = 'temperature_2m,apparent_temperature,weather_code,uv_index';
  const forecast = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&timezone=${encodeURIComponent(p.timezone)}&current=${vars}&hourly=precipitation,precipitation_probability,temperature_2m&daily=sunrise,sunset&forecast_days=2`,6500);
  const now = new Date();
  const current = forecast.current;
  const stamp = Date.parse(current?.time+'Z')-forecast.utc_offset_seconds*1000;
  if (!Number.isFinite(stamp) || Math.abs(now-stamp)>3600000 || !Number.isFinite(current?.temperature_2m)) return '没有新鲜的当地预报。';
  const window = weatherTimeline(forecast,null,now,p.timezone);
  return [placeLabel(p),current.time+' '+p.timezone,Number.isFinite(current.weather_code)?weatherCode(current.weather_code):'',current.temperature_2m+'°C',...weatherWindowLines({window},p.timezone,now),'来源：Open-Meteo 模型估算，未改变常住地。'].filter(Boolean).join(' ');
}

export function senseTool(load,refresh,getJson) {
  return {
    name:'sense_query',
    description:'仅在环境参考不足或明确要求更新时查询时间、今日历法、月相、天气或地名。问候无需查。地点不保存。',
    parameters:{type:'object',properties:{topic:{type:'string',enum:['time','calendar','moon','weather','place']},city:{type:'string',description:'仅城市名或区县名，可在逗号后补省名；不传地址或对话。',maxLength:55}},required:['topic'],additionalProperties:false},
    sessionPermission:{readOnly:true},timeoutMs:18000,
    async execute(args) {
      const state = await load(true);
      const {topic,city} = args;
      const now = new Date();
      if (topic==='time') {
        const t=timeInfo(now,state.timeZone);
        return reply(`${t.date} ${t.weekday} ${t.time}:${t.second} ${t.timeZone}`);
      }
      if (topic==='calendar') return reply(state.calendar ? calendarLine(now,state.timeZone,'农历') || '当地历法不可用' : '历法已关闭');
      if (topic==='moon') return reply(moonLine(now));
      if (!['place','weather'].includes(topic)) return reply('不支持此查询类型');
      if (!state.autoWeather) return reply('天气与地点联网查询已关闭');
      try {
        if (topic==='place' || city) return reply(await lookupPlace(topic,city,getJson));
        let timer;
        try {
          await Promise.race([refresh(false),new Promise(resolve=>{timer=setTimeout(resolve,12000);})]);
        } finally {clearTimeout(timer);}
        const fresh = await load(true);
        return reply(fresh.autoWeather?fullWeatherLines(fresh,fresh.weather,new Date()).join('\n'):'天气已关闭');
      } catch {return reply('公开天气或地点服务暂不可用。');}
    }
  };
}
