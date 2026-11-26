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

export function weatherTimeline(forecast, airQuality, now = new Date(), timeZone = "Asia/Shanghai") {
  if (!forecast?.hourly?.time) return { upcoming: [], sunset: null, airQuality: null };
  const hourly = forecast.hourly;
  const currentHour = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).format(now).replace(", ", "T");
  const start = Math.max(0, hourly.time.findIndex((time) => time >= currentHour));
  const upcoming = hourly.time.slice(start, start + 12).map((time, offset) => {
    const index = start + offset;
    return { at: time, time: asTime(time), temperature: hourly.temperature_2m[index],
      precipitationProbability: hourly.precipitation_probability[index],
      precipitation: hourly.precipitation[index], weather: hourly.weather_code[index] };
  });
  const rain = upcoming.find((hour) => hour.precipitationProbability >= 50 || hour.precipitation > 0);
  const change = upcoming.find((hour) => Math.abs(hour.temperature - upcoming[0].temperature) >= 4);
  const sunset = forecast.daily?.sunset?.[0] || null;
  const air = airQuality?.current?.us_aqi ?? null;
  return { upcoming, sunset, airQuality: air, rainAt: rain?.at || null, temperatureChangeAt: change?.at || null };
}

export function weatherWindowLines(weather, timeZone = "Asia/Shanghai") {
  const lines = [];
  if (weather?.window?.rainAt) lines.push(`预计 ${asTime(weather.window.rainAt)} 前后有降水，出门可留意带伞。`);
  if (weather?.window?.temperatureChangeAt) lines.push(`未来数小时有明显温度变化，约 ${asTime(weather.window.temperatureChangeAt)} 起。`);
  if (weather?.window?.sunset) lines.push(`今日日落约 ${asTime(weather.window.sunset)}（${timeZone}）。`);
  if (weather?.window?.airQuality != null) lines.push(`空气质量 US AQI ${weather.window.airQuality}（模型估算，不是个人健康建议）。`);
  return lines;
}
