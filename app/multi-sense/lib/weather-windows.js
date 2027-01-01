function asTime(value) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value || "") ? value.slice(11, 16) : value;
}

export function weatherLocationCandidates(live) {
  const names = [];
  const add = (value) => {
    const name = String(value || "").trim();
    if (name && !names.includes(name)) names.push(name);
  };
  add(live?.district);
  add(String(live?.district || "").replace(/(自治县|县|区)$/g, ""));
  add(live?.city);
  if (/自治州$/.test(live?.city || "")) {
    add(live.city.slice(0, 2));
    add(live.city.slice(0, 3));
  }
  add(String(live?.city || "").replace(/(省|市|地区|盟|自治州|自治县|县|区)$/g, ""));
  return names;
}
export function localMinute(now, timeZone) {
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(now);
  const p = Object.fromEntries(parts.map(x => [x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
}

function within(at, stamp, hours) {
  const delta = Date.parse(at+'Z') - Date.parse(stamp+'Z');
  return delta >= 0 && delta <= hours * 3600000;
}

export function weatherTimeline(forecast, airQuality, now = new Date(), timeZone = 'Asia/Shanghai') {
  const stamp = localMinute(now,timeZone);
  const h = forecast?.hourly || {};
  const upcoming = [];
  for (const [i,at] of (h.time || []).entries()) {
    if (!within(at,stamp,12) || upcoming.length >= 12) continue;
    upcoming.push({at, time:asTime(at), temperature:h.temperature_2m?.[i], precipitationProbability:h.precipitation_probability?.[i], precipitation:h.precipitation?.[i], weather:h.weather_code?.[i]});
  }
  const daily = forecast?.daily;
  const next = values => values?.find(at => within(at,stamp,36)) || null;
  const rain = upcoming.find(x => x.precipitationProbability >= 50 || x.precipitation > 0);
  const base = upcoming[0]?.temperature;
  const change = upcoming.find(x => Number.isFinite(base) && Number.isFinite(x.temperature) && Math.abs(x.temperature-base)>=4);
  return {upcoming, sunrise:next(daily?.sunrise), sunset:next(daily?.sunset),
    apparent:forecast?.current?.apparent_temperature, uv:forecast?.current?.uv_index,
    airQuality:airQuality?.current?.us_aqi ?? null, rainAt:rain?.at || null, temperatureChangeAt:change?.at || null};
}

export function weatherWindowLines(weather, timeZone = 'Asia/Shanghai', now = new Date()) {
  const w = weather?.window || {};
  const stamp = localMinute(now,timeZone);
  const day = at => at.slice(0,10) === stamp.slice(0,10) ? '今日' : '明日';
  const lines = [];
  if (Number.isFinite(w.apparent)) lines.push('体感约 '+w.apparent+'°C。');
  if (Number.isFinite(w.uv)) lines.push('紫外线指数 '+w.uv+'。');
  if (within(w.rainAt,stamp,12)) lines.push('预计 '+day(w.rainAt)+asTime(w.rainAt)+' 前后有降水，出门可留意带伞。');
  if (within(w.temperatureChangeAt,stamp,12)) lines.push(day(w.temperatureChangeAt)+asTime(w.temperatureChangeAt)+' 前后气温变化明显。');
  for (const [at,event] of [[w.sunrise,'日出'],[w.sunset,'日落']]) {
    if (within(at,stamp,24)) lines.push(day(at)+event+'约 '+asTime(at)+'（'+timeZone+'）。');
  }
  if (Number.isFinite(w.airQuality)) lines.push('空气质量 US AQI '+w.airQuality+'（模型估算）。');
  return lines;
}
