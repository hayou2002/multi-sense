import test from "node:test";
import assert from "node:assert/strict";
import app, { disposeRuntime } from "../index.js";

import { mock } from 'node:test';
import { beforeEach, afterEach } from 'node:test';
beforeEach(() => mock.timers.enable({apis:['Date'], now:Date.parse('2026-11-26T23:15:00+08:00')}));
afterEach(() => mock.timers.reset());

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
    tools: { register: tool => { routes.tool=tool; return receipt(); } },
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

test('应用注册 pre-step 和一个只读感知工具', async () => {
  const host = mockHost();
  await app.apply(host.context);
  assert.ok(host.decisions.has('agent/pre-step'));
  assert.equal(host.routes.tool.name,'sense_query');
  assert.equal(host.routes.tool.sessionPermission.readOnly,true);
  assert.match((await host.routes.tool.execute({topic:'time'})).content[0].text,/Asia\/Shanghai/);
  assert.equal(host.decisions.has("agent/before-start"), false);
  assert.equal(Object.keys(host.routes.get).includes("/state"), true);
  assert.equal(Object.keys(host.routes.post).includes("/refresh"), true);
});

test('卡片读取不联网，手动更新返回天气与当地历法，关闭后隐藏天气', async () => {
  const host = mockHost();
  await app.apply(host.context);
  const ctx = {json: value=>value};
  const read = ()=>host.routes.get['/window'](ctx);
  assert.equal((await read()).text,'');
  await host.routes.post['/refresh'](ctx);
  const result=await read();
  assert.match(result.text,/多云 · 14°C/);
  assert.ok(Array.isArray(result.details));
  assert.match(result.calendar,/2026-11-26/);
  await host.context.config.set('autoWeather',false);
  assert.equal((await read()).text,'');
});

test("状态接口返回天气窗口和当前模式", async () => {
  const host = mockHost();
  await app.apply(host.context);
  const result = await host.routes.get["/state"]({ json: (value) => value });
  assert.equal(result.city, "上海市");
  assert.equal(result.weather.text, "多云");
  assert.equal(result.weather.window.rainAt, "2026-11-27T00:00");
  assert.equal(result.mode,'natural');
});

test('口语招呼单轮提示，不调用网络或模型，不重复注入',async()=>{
  const host=mockHost(); let calls=0;
  host.context.network.fetch=host.context.models.utility=host.context.models.stream=()=>{calls++;throw Error('unexpected call')};
  await app.apply(host.context);
  const hook=host.decisions.get('agent/pre-step');
  for(const text of ['你好呀','你好啊～','晚上好呀！','哈喽👋','晚安','Hi!']){
    const messages=[{role:'user',content:'[hana_context]工具变化[/hana_context]'},{role:'user',content:[{type:'text',text}]}];
    const out=await hook({messages});
    assert.match(out.messages[1].content[0].text,/23:15.*无需调用工具/);
    assert.equal(messages[1].content[0].text,text);
    assert.equal(await hook(out),undefined);
  }
  const pair=minutes=>[minutes,0].map(n=>({role:'user',content:'你好呀',timestamp:Date.now()-n*60000}));
  assert.equal(await hook({messages:pair(1)}),undefined);
  assert.ok(await hook({messages:pair(30)}));
  assert.equal(calls,0);
});

test('纯问候附带本地时间和简短指引，无关回合不改动', async () => {
  const host = mockHost();
  await app.apply(host.context);
  await host.routes.get["/state"]({ json: (value) => value });
  const preStep = host.decisions.get("agent/pre-step");
  const first = await preStep({ messages: [{ role: "user", content: "你好" }] });
  const firstText = first.messages[0].content;
  assert.match(firstText,/环境参考：夜深了 23:15.*无需调用工具/);
  assert.doesNotMatch(firstText,/UTC|天气：/);
  assert.equal((firstText.match(/【多维感知·现实快照】/g) || []).length, 1);
  const second = await preStep({
    messages: [
      { role: "user", content: firstText },
      { role: "assistant", content: "你好" },
      { role: "user", content: "解释 JavaScript 的闭包" },
    ],
  });
  assert.equal(second,undefined);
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
  assert.match(result.messages[2].content, /预计 明日\d{2}:\d{2} 前后有降水/);
});

test('关闭天气后不注入天气，不发起联网请求', async () => {
  const host = mockHost({autoWeather:false});
  let requests=0;
  host.context.network.fetch=async()=>{requests++;throw new Error()};
  await app.apply(host.context);
  const preStep = host.decisions.get("agent/pre-step");
  const result = await preStep({ messages: [{ role: "user", content: "今天天气怎么样" }] });
  assert.equal(result,undefined);
  assert.match((await host.routes.tool.execute({topic:'weather'})).content[0].text,/关闭/);
  assert.equal(requests,0);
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
