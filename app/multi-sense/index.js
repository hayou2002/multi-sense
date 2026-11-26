import { defineApp } from "./sdk/app-contract/server-client.js";
import {
  buildSenseSnapshot,
  isWeatherPrompt,
  normalizeState,
  normalizeWeather,
  stateView,
} from "./lib/core.js";
import {
  applySenseSnapshot,
  countUserMessages,
  lastUserIndex,
  messageText,
} from "./lib/injection.js";
import { weatherLocationCandidates, weatherTimeline } from "./lib/weather-windows.js";

const APP_ID = "multi-sense";
const WEATHER_REFRESH_MS = 15 * 60 * 1000;
const WEATHER_BACKGROUND_MS = 60 * 60 * 1000;
const WEATHER_HOOK_WAIT_MS = 3200;

let sdk;
let cachedState;
let writeQueue = Promise.resolve();
let refreshPromise;
let warmTimer;
let backgroundTimer;
let registrations = [];
let pendingAlerts = [];
const seenAlerts = new Set();
const recentErrors = [];

async function currentState(reload = false) {
  if (reload) cachedState = null;
  if (cachedState) return cachedState;
  const [stored, config] = await Promise.all([sdk.storage.global.get("reality", {}), sdk.config.getAll()]);
  cachedState = normalizeState(stored, config);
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

function alertSignature(alert, now = new Date()) {
  return `${now.toISOString().slice(0, 10)}|${alert}`;
}

async function refreshWeather(force = false) {
  const state = await currentState();
  if (!state.autoWeather || refreshPromise) return refreshPromise || state;
  const fetchedAt = state.weather?.fetchedAt ? Date.parse(state.weather.fetchedAt) : 0;
  const hasWindow = (state.weather?.window?.upcoming || []).length > 0;
  if (!force && hasWindow && Date.now() - fetchedAt < WEATHER_REFRESH_MS) return state;
  refreshPromise = (async () => {
    try {
      const query = state.city ? `city=${encodeURIComponent(state.city)}` : "";
      const live = await getJson(`https://uapis.cn/api/v1/misc/weather?lang=zh&${query}`);
      let forecast = null;
      try {
        const place = await geocodeWeatherPlace(live);
        if (place) {
          forecast = await getJson(
            `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&hourly=temperature_2m,precipitation_probability,precipitation,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,sunset&forecast_days=2&forecast_hours=24&timezone=${encodeURIComponent(state.timeZone)}`,
            12000,
          );
        }
      } catch (error) {
        recentErrors.unshift({ title: "天气趋势暂不可用", detail: error.message, at: new Date().toISOString() });
        await sdk.logger.info(`[${APP_ID}] 天气趋势暂不可用：${error.message}`);
      }
      let airQuality = null;
      if (forecast?.latitude) {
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
      const observedAt = new Date().toISOString();
      const next = await update((value) => {
        const previous = value.weather;
        value.weather = {
          ...normalizeWeather(live, forecast, previous, observedAt, value.weatherAlerts),
          fetchedAt: observedAt,
        };
        value.weather.window = weatherTimeline(forecast, null, new Date(), value.timeZone);
        value.weather.window.airQuality = airQuality;
        if (!value.city && value.weather.city) {
          value.city = value.weather.city;
          value.location = { source: "network", label: "网络大致定位 · 仅供参考", updatedAt: observedAt };
        }
        return value;
      });
      if (next.weatherAlerts) {
        const fresh = next.weather.alerts.filter((alert) => {
          const signature = alertSignature(alert);
          if (seenAlerts.has(signature)) return false;
          seenAlerts.add(signature);
          return true;
        });
        pendingAlerts = [...new Set([...fresh, ...pendingAlerts])].slice(0, 3);
      }
      recentErrors.length = 0;
      return next;
    } catch (error) {
      recentErrors.unshift({ title: "天气暂未更新", detail: error.message, at: new Date().toISOString() });
      await sdk.logger.info(`[${APP_ID}] ${error.message}`);
      return currentState();
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function refreshBeforeStep(force = false) {
  const operation = refreshWeather(force).catch((error) => {
    recentErrors.unshift({ title: "天气暂未更新", detail: error.message, at: new Date().toISOString() });
    return currentState();
  });
  await Promise.race([operation, new Promise((resolve) => setTimeout(resolve, WEATHER_HOOK_WAIT_MS))]);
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
  pendingAlerts = [];
  seenAlerts.clear();
  recentErrors.length = 0;
}

export const name = APP_ID;

export default defineApp(async (appSdk) => {
  await disposeRuntime();
  sdk = appSdk;
  await sdk.logger.info("多维感知已就绪：没有卡片和自定义设置页，只使用 Hana 原生应用设置。");

  try {
    const hookReceipt = await sdk.hooks.onDecision("agent/pre-step", async ({ messages }) => {
      const state = await currentState(true);
      const index = lastUserIndex(messages);
      if (index < 0) return undefined;
      const prompt = messageText(messages[index].content);
      const firstTurn = countUserMessages(messages) <= 1;
      const weatherPrompt = isWeatherPrompt(prompt);
      if (state.autoWeather && (firstTurn || weatherPrompt) && !state.weather) {
        await refreshBeforeStep(true);
      } else if (state.autoWeather && (firstTurn || weatherPrompt)) {
        void refreshWeather(false);
      }
      const fresh = await currentState();
      const includeFullWeather = fresh.autoWeather && (firstTurn || weatherPrompt);
      const alerts = includeFullWeather || !fresh.weatherAlerts ? [] : pendingAlerts.slice();
      const snapshot = buildSenseSnapshot(fresh, prompt, new Date(), {
        firstTurn,
        weatherMode: includeFullWeather ? "full" : alerts.length ? "alerts" : "none",
        pendingAlerts: alerts,
      });
      const result = applySenseSnapshot(messages, snapshot);
      if (result.injected && includeFullWeather) pendingAlerts = [];
      else if (result.injected && alerts.length) pendingAlerts = pendingAlerts.filter((alert) => !alerts.includes(alert));
      return result.changed ? { messages: result.messages } : undefined;
    });
    registrations.push(hookReceipt);
  } catch (error) {
    if (!String(error?.message).includes('provides no "sessionHooks" service')) throw error;
    await sdk.logger.warn("多维感知的对话钩子需要完整 Hana 宿主；当前隔离检查未挂载 sessionHooks。");
  }

  const routeReceipt = await sdk.routes.register((router) => {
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
