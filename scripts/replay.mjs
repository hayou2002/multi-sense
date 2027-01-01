// Extract the 1.7.0 zip into work/baseline17 before running this comparison.
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import * as old from '../work/baseline17/index.js';
import * as next from '../app/multi-sense/index.js';
const turns = [
  ['你好',1],['做一个天气组件',0],['用 TypeScript 写接口',0],['Windows 下怎么编译',0],['阴影浅一点',0],['把按钮放左边',0],['今天修 bug',0],['training 日志呢',0],['翻译：明天会下雨吗',0],['只返回 JSON：天气',0],['继续吧',0],['我回来了，继续吧',1,185],['现在几点',1],['外面下雨吗',1],['获取天气完成',0,1,'toolResult'],['把天气接口换成缓存',0],['明天开会',0],['今天农历几号',1],['今晚月相如何',1],['测试结果怎么样',0],['把说明改成中文',0],['继续',1,480],['今天星期几',1],['现在出门带伞吗',1],['打包吧',0],['谢谢',0]
];
const day=Date.parse('2026-12-30T15:00:00+08:00');
mock.timers.enable({apis:['Date'],now:day});
async function replay(app) {
  let hook;
  const receipt = ()=>({ready:Promise.resolve(),disposeAsync:async()=>{}});
  const config={city:'上海市',timeZone:'Asia/Shanghai',autoWeather:true,weatherAlerts:true};
  const host={models:{},media:{},providers:{},commands:{register:receipt,listOwn:async()=>[]},dataDir:'./tmp',bus:{request:async()=>({}),subscribe:receipt},logger:{info:async()=>{}},config:{getAll:async()=>config},storage:{global:{get:async()=>({...config,weather:{city:'上海市',temperature:12,text:'多云',humidity:60,observedAt:new Date().toISOString(),fetchedAt:new Date().toISOString(),alerts:[],window:{upcoming:[{}],apparent:10,airQuality:34}}})}},tools:{register:receipt},routes:{register:receipt},hooks:{onDecision:(_,fn)=>{hook=fn;return receipt()}},network:{fetch:async()=>{throw Error('offline fixture')}}};
  if(app)await app.default.apply(host);
  const messages=[];
  let timestamp=day,extra=0,irrelevant=0,relevant=0;
  for(const [content,wanted,minutes=1,role='user'] of turns){
    timestamp+=minutes*60000; mock.timers.setTime(timestamp);
    messages.push({role,content,timestamp});
    const input=structuredClone(messages);
    const out=await hook?.({messages:input});
    assert.deepEqual(input,messages);
    const addition=(out?.messages||messages).reduce((n,m,i)=>n+m.content.length-messages[i].content.length,0);
    if(app===next)assert.equal(addition>0,!!wanted,content);
    extra+=addition;
    if(addition>0)wanted?relevant++:irrelevant++;
    messages.push({role:'assistant',content:'已收到。',timestamp});
  }
  await app?.disposeRuntime();
  return {turns:turns.length,extra,irrelevant,relevant};
}
try {for(const app of [null,old,next]){mock.timers.setTime(day);console.log(app===old?'1.7':app?'current':'off',await replay(app));}}finally{mock.timers.reset()}
