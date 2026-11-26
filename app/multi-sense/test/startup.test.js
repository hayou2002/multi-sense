import test from "node:test";
import assert from "node:assert/strict";
import app, { disposeRuntime } from "../index.js";

function receipt() {
  return { ready: Promise.resolve(), disposeAsync: async () => {} };
}

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function mockHost(overrides = {}) {
  const routes = { get: {}, post: {} };
  const decisions = new Map();
  let stored = {};
  const settings = {
    city: "上海市",
    timeZone: "Asia/Shanghai",
    autoWeather: true,
    weatherAlerts: true,
    ...overrides,
  };
  const context = {
    dataDir: "./tmp/multi-sense",
    bus: { request: async () => ({}), subscribe: () => receipt() },
    logger: { info: async () => {}, warn: async () => {}, error: async () => {} },
    config: {
      getAll: async () => ({ ...settings }),
      get: async (key) => settings[key],
      set: async (key, value) => { settings[key] = value; },
      setMany: async (patch) => { Object.assign(settings, patch); },
    },
    storage: {
      global: {
        get: async (key, fallback) => stored[key] ?? fallback,
        set: async (key, value) => { stored[key] = value; },
      },
      agent: () => ({ get: async () => null, set: async () => {} }),
    },
    tools: { register: () => receipt() },
    commands: { register: () => receipt(), listOwn: async () => [] },
    hooks: {
      onDecision: (word, fn) => { decisions.set(word, fn); return receipt(); },
      on: () => receipt(),
    },
    routes: {
      register: (registrar) => {
        registrar({
          get: (path, handler) => { routes.get[path] = handler; },
          post: (path, handler) => { routes.post[path] = handler; },
        });
        return receipt();
      },
    },
    network: {
      fetch: async (url) => {
        if (url.includes("uapis.cn")) {
          return response({
            province: "上海市",
            city: "上海",
            district: "浦东新区",
            weather: "多云",
            temperature: 14,
            humidity: 70,
            wind_direction: "东风",
            wind_power: "2级",
            report_time: "2026-11-26 23:00:00",
          });
        }
        if (url.includes("geocoding-api")) return response({ results: [{ country_code: "CN", latitude: 31.23, longitude: 121.47 }] });
        if (url.includes("air-quality")) return response({ current: { us_aqi: 38 } });
        if (url.includes("api.open-meteo.com")) {
          return response({
            latitude: 31.23,
            longitude: 121.47,
            hourly: {
              time: ["2026-11-26T23:00", "2026-11-27T00:00"],
              temperature_2m: [14, 10],
              precipitation_probability: [20, 70],
              precipitation: [0, 0.2],
              weather_code: [2, 61],
            },
            daily: {
              time: ["2026-11-26", "2026-11-27"],
              weather_code: [2, 61],
              temperature_2m_max: [16, 12],
              temperature_2m_min: [8, 5],
              sunset: ["2026-11-26T17:02", "2026-11-27T17:02"],
            },
          });
        }
        throw new Error(`unexpected url ${url}`);
      },
    },
    models: {},
    media: {},
    providers: {},
  };
  return { context, routes, decisions };
}

test("应用启动注册 pre-step 钩子，不注册卡片或工具", async () => {
  const host = mockHost();
  await app.apply(host.context);
  assert.ok(host.decisions.has("agent/pre-step"));
  assert.equal(host.decisions.has("agent/before-start"), false);
  assert.equal(Object.keys(host.routes.get).includes("/state"), true);
  assert.equal(Object.keys(host.routes.post).includes("/refresh"), true);
});

test("状态接口返回天气窗口和对话预览", async () => {
  const host = mockHost();
  await app.apply(host.context);
  const result = await host.routes.get["/state"]({ json: (value) => value });
  assert.equal(result.city, "上海市");
  assert.equal(result.weather.text, "多云");
  assert.equal(result.weather.window.rainAt, "2026-11-27T00:00");
  assert.match(result.contextPreview, /当前时间/);
});

test("首轮注入时间与完整天气，后续无关回合只保留时间", async () => {
  const host = mockHost();
  await app.apply(host.context);
  await host.routes.get["/state"]({ json: (value) => value });
  const preStep = host.decisions.get("agent/pre-step");
  const first = await preStep({ messages: [{ role: "user", content: "你好" }] });
  const firstText = first.messages[0].content;
  assert.match(firstText, /当前时间：/);
  assert.match(firstText, /天气：多云，14°C/);
  assert.equal((firstText.match(/【多维感知·现实快照】/g) || []).length, 1);
  const second = await preStep({
    messages: [
      { role: "user", content: firstText },
      { role: "assistant", content: "你好" },
      { role: "user", content: "解释 JavaScript 的闭包" },
    ],
  });
  const secondText = second.messages[2].content;
  assert.match(secondText, /当前时间：/);
  assert.doesNotMatch(secondText, /天气：多云/);
  assert.equal((secondText.match(/【多维感知·现实快照】/g) || []).length, 1);
});

test("后续天气话题仍注入完整天气", async () => {
  const host = mockHost();
  await app.apply(host.context);
  await host.routes.get["/state"]({ json: (value) => value });
  const preStep = host.decisions.get("agent/pre-step");
  await preStep({ messages: [{ role: "user", content: "你好" }] });
  const result = await preStep({
    messages: [
      { role: "user", content: "你好" },
      { role: "assistant", content: "你好" },
      { role: "user", content: "明天出门要带伞吗？" },
    ],
  });
  assert.match(result.messages[2].content, /天气：多云，14°C/);
  assert.match(result.messages[2].content, /预计 \d{2}:\d{2} 前后有降水/);
});

test("关闭天气感知后不发起天气请求，只保留时间", async () => {
  const host = mockHost({ autoWeather: false });
  await app.apply(host.context);
  const preStep = host.decisions.get("agent/pre-step");
  const result = await preStep({ messages: [{ role: "user", content: "今天天气怎么样" }] });
  const text = result.messages[0].content;
  assert.match(text, /当前时间：/);
  assert.doesNotMatch(text, /天气：|城市：/);
});

test("重复加载会释放上一实例的后台定时器与注册", async () => {
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  const activeIntervals = new Set();
  globalThis.setInterval = (callback, delay) => {
    const timer = originalSetInterval(callback, delay);
    activeIntervals.add(timer);
    return timer;
  };
  globalThis.clearInterval = (timer) => {
    activeIntervals.delete(timer);
    return originalClearInterval(timer);
  };

  try {
    await app.apply(mockHost().context);
    assert.equal(activeIntervals.size, 1);
    await app.apply(mockHost().context);
    assert.equal(activeIntervals.size, 1);
  } finally {
    await disposeRuntime();
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
  assert.equal(activeIntervals.size, 0);
});
