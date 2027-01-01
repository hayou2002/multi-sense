import { defineApp } from "./sdk/app-contract/server-client.js";
import {
  normalizeState,
  normalizeWeather,
  stateView, weatherAge,
} from "./lib/core.js";
import {
  appendSenseSnapshot,
  lastUserIndex,
} from './lib/injection.js';
import { weatherLocationCandidates, weatherTimeline } from './lib/weather-windows.js';
import { decide, passive, moonLine } from './lib/context.js';
import { calendarLine } from './lib/calendar.js';
import { weatherWindowLines } from './lib/weather-windows.js';
import { senseTool } from './lib/query.js';

const APP_ID = "multi-sense";
const WEATHER_REFRESH_MS = 15 * 60 * 1000;
const WEATHER_BACKGROUND_MS = 60 * 60 * 1000;
let cooldownUntil = 0;
let activeKey;
let generation = 0;

let sdk;
let cachedState;
let writeQueue = Promise.resolve();
let refreshPromise;
let warmTimer;
let backgroundTimer;
let registrations = [];
const recentErrors = [];

async function currentState(reload = false) {
  if (reload) cachedState = null;
  if (cachedState) return cachedState;
  const [stored, config] = await Promise.all([sdk.storage.global.get("reality", {}), sdk.config.getAll()]);
  cachedState = normalizeState(stored, config);
  const key = JSON.stringify([cachedState.city,cachedState.timeZone,cachedState.autoWeather,cachedState.weatherAlerts]);
  if (key !== activeKey) {
    activeKey = key;
    generation++;
    refreshPromise = null;
    cooldownUntil = 0;
  }
  return cachedState;
}

function update(mutator) {
  const operation = writeQueue.then(async () => {
    const state = await currentState();
    const next = await mutator(state);
    cachedState = next;
    await sdk.storage.global.set("reality", next);
    return next;
  });
  writeQueue = operation.catch(() => {});
  return operation;
}

async function getJson(url, timeoutMs = 8000) {
  const response = await sdk.network.fetch(url, { timeoutMs, maxResponseBytes: 262144 });
  if (!response.ok) throw new Error(`公开数据服务暂时不可用（${response.status}）`);
  return response.json();
}

async function geocodeWeatherPlace(live) {
  for (const name of weatherLocationCandidates(live).slice(0, 3)) {
    if (!name) continue;
    try {
      const geo = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=zh`, 5000);
      const place = (geo.results || []).find((entry) => entry.country_code === "CN") || geo.results?.[0];
      if (place) return place;
    } catch (error) {
      await sdk.logger.info(`[${APP_ID}] 地理编码候选 ${name} 暂不可用：${error.message}`);
    }
  }
  return null;
}

async function refreshWeather(force = false) {
  const state = await currentState();
  if (!state.autoWeather || refreshPromise) return refreshPromise || state;
  const fetchedAt = state.weather?.fetchedAt ? Date.parse(state.weather.fetchedAt) : 0;
  if (!force && (Date.now()<cooldownUntil || (Date.now() >= fetchedAt && Date.now()-fetchedAt < WEATHER_REFRESH_MS))) return state;
  const run = generation;
  refreshPromise = (async () => {
    try {
      const query = state.city ? `city=${encodeURIComponent(state.city)}` : "";
      const live = await getJson(`https://uapis.cn/api/v1/misc/weather?lang=zh&${query}`);
      let forecast = null;
      try {
        const place = await geocodeWeatherPlace(live);
        if (place) {
          forecast = await getJson(
            `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=apparent_temperature,uv_index&hourly=temperature_2m,precipitation_probability,precipitation,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset&forecast_days=2&timezone=${encodeURIComponent(state.timeZone)}`,
            12000,
          );
        }
      } catch (error) {
        recentErrors.unshift({ title: "天气趋势暂不可用", detail: error.message, at: new Date().toISOString() });
        await sdk.logger.info(`[${APP_ID}] 天气趋势暂不可用：${error.message}`);
      }
      let airQuality = null;
      if (Number.isFinite(forecast?.latitude)) {
        try {
          const air = await getJson(
            `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${forecast.latitude}&longitude=${forecast.longitude}&current=us_aqi&timezone=${encodeURIComponent(state.timeZone)}`,
            5000,
          );
          airQuality = air.current?.us_aqi ?? null;
        } catch {
          airQuality = null;
        }
      }
      if (run !== generation) return cachedState;
      const observedAt = new Date().toISOString();
      const next = await update((value) => {
        if (run !== generation) return value;
        const previous = value.weather?.city === (live.district || live.city || live.province) && weatherAge(value.weather,new Date())<7200000 ? value.weather : null;
        value.weather = {
          ...normalizeWeather(live, forecast, previous, observedAt, value.weatherAlerts),
          fetchedAt: observedAt,
        };
        value.weather.window = weatherTimeline(forecast, null, new Date(), value.timeZone);
        value.weather.window.airQuality = airQuality;

        return value;
      });
      if (run !== generation) return cachedState;
      if (forecast) recentErrors.length = 0;
      recentErrors.length = Math.min(recentErrors.length,3);
      return next;
    } catch (error) {
      if (run !== generation) return cachedState;
      cooldownUntil = Date.now()+60000;
      recentErrors.splice(2);
      recentErrors.unshift({ title: "天气暂未更新", detail: error.message, at: new Date().toISOString() });
      await sdk.logger.info(`[${APP_ID}] ${error.message}`);
      return currentState();
    } finally {
      if (run === generation) refreshPromise = null;
    }
  })();
  return refreshPromise;
}

function startBackgroundRefresh() {
  stopBackgroundRefresh();
  warmTimer = setTimeout(() => {
    currentState(true).then(() => refreshWeather(true)).catch(() => {});
  }, 250);
  warmTimer.unref?.();
  backgroundTimer = setInterval(() => {
    currentState(true).then(() => refreshWeather(false)).catch(() => {});
  }, WEATHER_BACKGROUND_MS);
  backgroundTimer.unref?.();
}

function stopBackgroundRefresh() {
  if (warmTimer) {
    clearTimeout(warmTimer);
    warmTimer = undefined;
  }
  if (backgroundTimer) {
    clearInterval(backgroundTimer);
    backgroundTimer = undefined;
  }
}

/**
 * Releases the current process-local runtime. The host also tears down the
 * process on unload, but local reloads and repeated apply calls must not leave
 * old timers or registrations behind.
 */
export async function disposeRuntime() {
  generation++;
  activeKey = undefined;
  stopBackgroundRefresh();
  const pending = registrations;
  registrations = [];
  for (const receipt of pending) {
    try {
      await receipt?.disposeAsync?.();
    } catch (error) {
      try {
        await sdk?.logger?.warn?.(`多维感知清理失败：${error?.message || error}`);
      } catch {
        // Cleanup is best effort; the host still owns process teardown.
      }
    }
  }
  sdk = undefined;
  cachedState = undefined;
  refreshPromise = undefined;
  writeQueue = Promise.resolve();
  recentErrors.length = 0;
}

export const name = APP_ID;

export default defineApp(async (appSdk) => {
  await disposeRuntime();
  sdk = appSdk;
  await sdk.logger.info("多维感知已就绪：没有卡片和自定义设置页，只使用 Hana 原生应用设置。");

  registrations.push(await sdk.tools.register(senseTool(currentState,refreshWeather,getJson)));
  try {
    const hookReceipt = await sdk.hooks.onDecision("agent/pre-step", async ({ messages }) => {
      if (!Array.isArray(messages) || !messages.length || lastUserIndex(messages)!==messages.length-1) return undefined;
      const state = await currentState(true);
      const plan = decide(messages,state);
      if (!plan) return undefined;
      if (plan.weather) void refreshWeather(false).catch(()=>{});
      const snapshot = passive(state,plan,new Date());
      if (!snapshot) return undefined;
      return {messages:appendSenseSnapshot(messages,snapshot).messages};
    });
    registrations.push(hookReceipt);
  } catch (error) {
    if (!String(error?.message).includes('provides no "sessionHooks" service')) throw error;
    await sdk.logger.warn("多维感知的对话钩子需要完整 Hana 宿主；当前隔离检查未挂载 sessionHooks。");
  }

  const routeReceipt = await sdk.routes.register((router) => {
    router.get('/window',async context=>{
      const state=await currentState(true);
      const now=new Date();
      const w=state.autoWeather && weatherAge(state.weather,now)<3600000 ? state.weather : null;
      return context.json({zone:state.timeZone,city:state.city || (w?.city ? w.city+' · 网络估计' : ''),
        enabled:state.autoWeather, text:w ? w.text+' · '+w.temperature+'°C' : '',
        details:w ? weatherWindowLines(w,state.timeZone,now) : [],
        calendar:state.calendar ? calendarLine(now,state.timeZone,'农历') : '', moon:moonLine(now),
        updated:w?.fetchedAt || null});
    });
    router.get("/state", async (context) => {
      await currentState(true);
      await refreshWeather();
      return context.json({ ...stateView(await currentState()), recentErrors: recentErrors.slice(0, 3) });
    });
    router.post("/refresh", async (context) => {
      await currentState(true);
      await refreshWeather(true);
      return context.json({ ...stateView(await currentState()), recentErrors: recentErrors.slice(0, 3) });
    });
  });
  registrations.push(routeReceipt);

  startBackgroundRefresh();
});
