import { localMinute, weatherWindowLines } from './weather-windows.js';

export const SENSE_START = "【多维感知·现实快照】";
export const SENSE_END = "【/多维感知·现实快照】";

export const DEFAULT_STATE = {
  city: "",
  timeZone: "Asia/Shanghai",
  autoWeather: true,
  weatherAlerts: true,
  weather: null,
  location: null,
};

const WEATHER_WORDS = /(天气|气象|下雨|降雨|有雨|阵雨|雨天|雨伞|下雪|降雪|气温|体感|湿度|刮风|风力|风速|带伞|雷电|晴天|阴天|多云|大雾|冷暖|热不热|冷不冷|出门|出行|通勤|日出|日落|紫外线|防晒|空气质量|穿什么|跑步|降温|下不下雨|\b(?:weather|rain(?:ing)?|snow|temperature|humidity|wind|forecast|sunrise|sunset|aqi)\b)/i;

export function isWeatherPrompt(value) {
  return WEATHER_WORDS.test(String(value || ""));
}

export function validTimeZone(zone) {
  if (typeof zone !== "string" || !zone.trim()) return false;
  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone: zone }).format();
    return true;
  } catch {
    return false;
  }
}

function partsMap(parts) {
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}

function weekdayName(value) {
  return {
    周一: "星期一",
    周二: "星期二",
    周三: "星期三",
    周四: "星期四",
    周五: "星期五",
    周六: "星期六",
    周日: "星期日",
  }[value] || value;
}

export function timeInfo(now = new Date(), timeZone = "Asia/Shanghai") {
  const safeZone = validTimeZone(timeZone) ? timeZone : "Asia/Shanghai";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: safeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const values = partsMap(parts);
  const hour = Number(values.hour) % 24;
  const phase = hour < 5 ? "夜深了" : hour < 8 ? "清晨" : hour < 11 ? "上午" : hour < 13 ? "午间" : hour < 18 ? "下午" : hour < 23 ? "夜晚" : "夜深了";
  return {
    iso: now.toISOString(),
    epoch: now.getTime(),
    timeZone: safeZone,
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
    second: values.second,
    weekday: weekdayName(values.weekday),
    hour,
    phase,
    daylight: hour >= 6 && hour < 18 ? "日间" : "夜间",
  };
}

export function normalizeState(value, config = {}) {
  const input = value && typeof value === "object" ? value : {};
  const zone = typeof config.timeZone === "string" && config.timeZone ? config.timeZone : input.timeZone;
  const city = String(config.city ?? (input.location?.source==='network' ? '' : input.city) ?? '').trim().slice(0,80);
  const timeZone = validTimeZone(zone) ? zone : 'Asia/Shanghai';
  const changed = city !== (input.city || '') || timeZone !== (input.timeZone || 'Asia/Shanghai');
  return {
    ...DEFAULT_STATE, ...input, city, timeZone,
    mode: ['quiet','natural','rich'].includes(config.mode) ? config.mode : 'natural',
    calendar: config.calendar ?? input.calendar ?? true,
    weather: changed ? null : input.weather ?? null,
    location: {source: city ? 'user' : 'network'},
    autoWeather: config.autoWeather ?? input.autoWeather ?? true,
    weatherAlerts: config.weatherAlerts ?? input.weatherAlerts ?? true,
  };
}

function observedText(value, timeZone) {
  if (!value) return '未知';
  if (/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?$/.test(value)) return value+'（来源当地时间）';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '未知' : date.toLocaleString('zh-CN',{timeZone,hour12:false});
}

export function weatherAge(weather, now) {
  const fetched = Date.parse(weather?.fetchedAt);
  const report = String(weather?.observedAt || '').replace(' ','T');
  // UApi returns mainland local station time without an offset.
  const observed = Date.parse(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(report) ? report+'+08:00' : report);
  const ages = [observed,fetched].filter(Number.isFinite).map(t => now.getTime()-t);
  return !ages.length || Math.min(...ages)<-300000 ? Infinity : Math.max(...ages);
}

function citySource(state, weather) {
  if (state.location?.source === "network") return "网络大致定位，仅供参考";
  if (state.location?.source === "user" || state.city) return "已确认";
  return weather?.city ? "天气服务返回" : "未确认";
}

export function fullWeatherLines(state, weather, now) {
  if (!weather) return ['天气暂未取得，请如实说明，不要编造。'];
  const age = weatherAge(weather, now);
  if (age >= 7200000) return ['天气数据已过期，不可作为当前实况或未来预报。'];
  if (age >= 3600000) return ['仅有历史观测（'+observedText(weather.observedAt,state.timeZone)+'）：'+weather.text+'，'+weather.temperature+'°C，不代表当前天气。'];
  const lines = [];
  const place = state.city || weather.city || "未确认";
  const station = weather.city && weather.city !== place ? `，天气站点 ${weather.city}` : "";
  lines.push(`城市：${place}（${citySource(state, weather)}${station}）。`);
  const details = [
    weather.text || "未知天气",
    weather.temperature == null ? "温度未知" : `${weather.temperature}°C`,
  ];
  if (weather.humidity != null) details.push(`湿度 ${weather.humidity}%`);
  if (weather.wind) details.push(weather.wind);
  lines.push(`天气：${details.join("，")}。`);
  const sameDay = !weather.fetchedAt || Number.isFinite(Date.parse(weather.fetchedAt)) && localMinute(new Date(weather.fetchedAt),state.timeZone).slice(0,10) === localMinute(now,state.timeZone).slice(0,10);
  if (sameDay && weather.tomorrow) {
    lines.push(`明日：${weather.tomorrow.text}，${weather.tomorrow.min}～${weather.tomorrow.max}°C。`);
  }
  lines.push(...weatherWindowLines(weather, state.timeZone, now));
  if (sameDay && state.weatherAlerts && Array.isArray(weather.alerts)) {
    weather.alerts.slice(0, 4).forEach((alert) => lines.push(`天气留意：${alert}`));
  }
  lines.push((weather.observedAt?'天气数据时间：':'仅有获取时间：')+observedText(weather.observedAt || weather.fetchedAt,state.timeZone)+'。来源：UApi / Open-Meteo，预报为估算。');
  return lines;
}

const WMO = [
  [[0, 1], "晴"],
  [[2], "多云"],
  [[3], "阴"],
  [[45, 48], "雾"],
  [[51, 57], "毛毛雨"],
  [[61, 67], "雨"],
  [[71, 77], "雪"],
  [[80, 82], "阵雨"],
  [[85, 86], "阵雪"],
  [[95, 99], "雷暴"],
];

export function weatherCode(code) {
  if (code == null) return "天气变化";
  return WMO.find(([codes]) => codes.includes(Number(code)) || (codes.length===2 && code>codes[0] && code<codes[1]))?.[1] || '天气变化';
}

export function parseWindLevel(value) {
  const match = String(value || "").match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

function isRain(value) {
  return /雨|雪|雷/.test(String(value || ""));
}

export function normalizeWeather(live, forecast, previous, observedAt, alertsEnabled = true) {
  if (!live || live.temperature == null || String(live.temperature).trim()==='' || !Number.isFinite(Number(live.temperature))) throw new Error('天气服务未返回有效观测');
  const weather = {
    city: live.district || live.city || live.province || "",
    text: live.weather || "未知",
    temperature: Number(live.temperature),
    humidity: live.humidity ?? null,
    wind: [live.wind_direction, live.wind_power].filter(Boolean).join(" "),
    windLevel: parseWindLevel(live.wind_power),
    observedAt: live.report_time || null,
    fetchedAt: observedAt,
    tomorrow: null,
    alerts: [],
  };
  const daily = forecast?.daily;
  if (daily?.time?.length > 1 && [daily.weather_code?.[1],daily.temperature_2m_min?.[1],daily.temperature_2m_max?.[1]].every(Number.isFinite)) {
    weather.tomorrow = {
      text: weatherCode(daily.weather_code[1]),
      min: Math.round(daily.temperature_2m_min[1]),
      max: Math.round(daily.temperature_2m_max[1]),
      code: daily.weather_code[1],
    };
    if (alertsEnabled) {
      const change = daily.temperature_2m_max[1] - daily.temperature_2m_max[0];
      if (Math.abs(change) >= 6) weather.alerts.push(`明日最高温${change > 0 ? "升" : "降"}${Math.abs(Math.round(change))}°C`);
      if (daily.weather_code[0] < 51 && daily.weather_code[1] >= 51) weather.alerts.push(`明日转${weather.tomorrow.text}，可留意带伞`);
    }
  }
  if (alertsEnabled && previous?.temperature != null && Math.abs(weather.temperature - previous.temperature) >= 6) {
    weather.alerts.push(`较上次观测${weather.temperature > previous.temperature ? "升" : "降"}温${Math.abs(Math.round(weather.temperature - previous.temperature))}°C`);
  }
  if (alertsEnabled && previous?.text && !isRain(previous.text) && isRain(weather.text)) {
    weather.alerts.push(`天气转${weather.text}`);
  }
  if (alertsEnabled && previous?.windLevel != null && weather.windLevel != null && weather.windLevel - previous.windLevel >= 3) {
    weather.alerts.push(`风力升至${weather.windLevel}级（此前${previous.windLevel}级）`);
  }
  if (alertsEnabled && Array.isArray(live.alerts)) {
    live.alerts.slice(0, 3).forEach((alert) => {
      const title = typeof alert === "string" ? alert : alert?.title || "官方天气预警";
      const level = typeof alert === "object" && alert?.level ? `（${alert.level}）` : "";
      const detail = typeof alert === "object" && alert?.text ? `：${String(alert.text).replace(/\s+/g, " ").slice(0, 100)}` : "";
      weather.alerts.push(`${title}${level}${detail}`);
    });
  }
  weather.alerts = [...new Set(weather.alerts)];
  return weather;
}

export function stateView(state, now = new Date()) {
  return {
    time: timeInfo(now, state.timeZone),
    city: state.city,
    location: state.location,
    weather: state.autoWeather ? state.weather : null,
    autoWeather: state.autoWeather,
    weatherAlerts: state.weatherAlerts,
    mode: state.mode,
  };
}
