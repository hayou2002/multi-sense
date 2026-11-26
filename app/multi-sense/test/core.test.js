import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSenseSnapshot,
  isWeatherPrompt,
  normalizeState,
  normalizeWeather,
  timeInfo,
} from "../lib/core.js";
import { weatherLocationCandidates, weatherTimeline } from "../lib/weather-windows.js";

const sampleWeather = {
  city: "鹤峰县",
  text: "晴",
  temperature: 9,
  humidity: 95,
  wind: "西风 3-4",
  observedAt: "2026-11-26 22:00:00",
  tomorrow: { text: "雨", min: 5, max: 12 },
  alerts: ["明日转雨，可留意带伞"],
  window: {
    upcoming: [{ time: "23:00", temperature: 8, precipitationProbability: 70 }],
    rainAt: "2026-11-26T23:00",
    sunset: "2026-11-26T17:02",
    airQuality: 42,
  },
};

test("时刻来自真实时区，并带日期、星期和昼夜", () => {
  const time = timeInfo(new Date("2026-11-26T14:37:12Z"), "Asia/Shanghai");
  assert.equal(time.time, "22:37");
  assert.equal(time.second, "12");
  assert.equal(time.weekday, "星期四");
  assert.equal(time.phase, "夜晚");
});

test("没有有效时区配置时回落到上海时区", () => {
  const state = normalizeState({}, {});
  assert.equal(state.timeZone, "Asia/Shanghai");
});

test("首轮注入完整天气、未来窗口和 UTC 时间", () => {
  const state = normalizeState({ city: "鹤峰县", weather: sampleWeather });
  const snapshot = buildSenseSnapshot(state, "你好", new Date("2026-11-26T14:37:12Z"), { firstTurn: true });
  assert.match(snapshot, /当前时间：2026-11-26 22:37:12/);
  assert.match(snapshot, /UTC 时间：2026-11-26 14:37:12/);
  assert.match(snapshot, /天气：晴，9°C/);
  assert.match(snapshot, /23:00 前后有降水/);
  assert.match(snapshot, /明日转雨/);
});

test("无关技术对话只保留时间，不附带天气与城市", () => {
  const state = normalizeState({ city: "鹤峰县", weather: sampleWeather });
  const snapshot = buildSenseSnapshot(state, "解释 JavaScript 的闭包", new Date("2026-11-26T14:37:12Z"));
  assert.match(snapshot, /当前时间/);
  assert.doesNotMatch(snapshot, /城市：|天气：|明日：/);
});

test("天气话题和日常出行话题会带上天气趋势", () => {
  const state = normalizeState({ city: "鹤峰县", weather: sampleWeather });
  const weather = buildSenseSnapshot(state, "明天出门要带伞吗", new Date("2026-11-26T14:37:12Z"));
  assert.match(weather, /天气：晴，9°C/);
  assert.match(weather, /23:00 前后有降水/);
  assert.equal(isWeatherPrompt("今天通勤穿什么"), true);
});

test("没有命中天气词时，只注入新的天气变化提醒", () => {
  const state = normalizeState({ city: "鹤峰县", weather: sampleWeather });
  const snapshot = buildSenseSnapshot(state, "继续写代码", new Date("2026-11-26T14:37:12Z"), {
    weatherMode: "alerts",
    pendingAlerts: ["明日最高温降 8°C"],
  });
  assert.match(snapshot, /天气变化：明日最高温降 8°C/);
  assert.doesNotMatch(snapshot, /天气：晴/);
});

test("关闭天气感知后只保留时间", () => {
  const state = normalizeState({ city: "鹤峰县", weather: sampleWeather, autoWeather: false });
  const snapshot = buildSenseSnapshot(state, "今天天气", new Date("2026-11-26T14:37:12Z"), { firstTurn: true });
  assert.doesNotMatch(snapshot, /天气：|城市：/);
});

test("天气变化与预报转成有来源的提醒", () => {
  const weather = normalizeWeather(
    { city: "上海", weather: "晴", temperature: 20, wind_power: "3级" },
    {
      daily: {
        time: ["a", "b"],
        weather_code: [1, 61],
        temperature_2m_max: [20, 12],
        temperature_2m_min: [10, 5],
      },
    },
    { temperature: 20, text: "晴", windLevel: 3 },
    "now",
  );
  assert.equal(weather.tomorrow.text, "雨");
  assert.ok(weather.alerts.some((alert) => alert.includes("明日最高温降8°C")));
  assert.ok(weather.alerts.some((alert) => alert.includes("明日转雨")));
});

test("天气时间窗给出临近降水、日落和空气质量，不虚构未来", () => {
  const result = weatherTimeline(
    {
      hourly: {
        time: ["2026-11-26T22:00", "2026-11-26T23:00", "2026-11-27T00:00"],
        temperature_2m: [9, 8, 7],
        precipitation_probability: [10, 70, 90],
        precipitation: [0, 0.2, 0.8],
        weather_code: [0, 61, 61],
      },
      daily: { sunset: ["2026-11-26T17:02"] },
    },
    { current: { us_aqi: 38 } },
    new Date("2026-11-26T14:00:00Z"),
  );
  assert.equal(result.rainAt, "2026-11-26T23:00");
  assert.equal(result.sunset, "2026-11-26T17:02");
  assert.equal(result.airQuality, 38);
});

test("县级名称找不到坐标时回退到上级城市名", () => {
  assert.deepEqual(weatherLocationCandidates({ province: "湖北省", city: "恩施土家族苗族自治州", district: "鹤峰县" }), [
    "鹤峰县",
    "鹤峰",
    "恩施土家族苗族自治州",
    "恩施",
    "恩施土",
    "恩施土家族苗族",
  ]);
});
