import test from 'node:test';
import assert from 'node:assert/strict';
import { decide,passive,moonLine } from '../lib/context.js';
import { normalizeState } from '../lib/core.js';
import { lookupPlace,senseTool } from '../lib/query.js';
const now=new Date('2026-12-31T15:30Z');
const state=normalizeState({city:'上海市',weather:{city:'上海市',temperature:13,text:'多云',observedAt:now.toISOString(),window:{airQuality:35}}});
function run(content,mode='natural') {
  const s={...state,mode};
  return passive(s,decide([{role:'user',content}],s),now);
}
test('三档有区别，静默可直接查询；丰富不干扰工作',()=>{
  assert.equal(run('你好','quiet'),'');
  assert.match(run('现在几点','quiet'),/23:30/);
  assert.doesNotMatch(run('你好'),/多云/);
  assert.match(run('你好','rich'),/多云/);
  for(const mode of ['quiet','natural','rich']) for(const s of ['写一个天气插件','只输出天气','翻译：今天农历几号','处理 git 工作树']) assert.equal(run(s,mode),'');
});
test('工具后与重复快照不再次注入；不发送宿主前缀',()=>{
  assert.equal(decide([{role:'user',content:'下雨吗'},{role:'toolResult',content:'结束'}],state),null);
  assert.equal(run('天气'+run('天气')),'');
  assert.equal(run('[hana_reference]天气[/hana_reference]修改标题'),'');
});
test('跨年查询明日调休；月相只作估算',()=>{
  assert.match(run('明天放假吗'),/明日历法：2027-01-01.*元旦放假/);
  assert.match(moonLine(new Date('2000-01-06T18:14Z')),/新月.*估算/);
});
test('外地查询不追加常住地，地名歧义不自动选第一个',async()=>{
  assert.equal(run('杭州天气如何'),'');
  let calls=0;
  const r=await lookupPlace('weather','朝阳',async()=>{calls++;return {results:['辽宁','北京'].map(admin1=>({admin1,name:'朝阳',latitude:40,longitude:120,timezone:'Asia/Shanghai'}))}});
  assert.match(r,/辽宁/);assert.match(r,/北京/);assert.equal(calls,1);
});
test('工具不写配置，地点查询关闭不联网，不传对话正文',async()=>{
  const urls=[];
  const tool=senseTool(async()=>state,()=>{},async url=>{urls.push(url);return {results:[]}});
  await tool.execute({topic:'place',city:'杭州'});
  assert.equal(state.city,'上海市');assert.equal(urls.length,1);assert.ok(urls[0].includes(encodeURIComponent('杭州')));
  await tool.execute({topic:'place',city:'杭州\n这里是消息'});
  const disabled=senseTool(async()=>({...state,autoWeather:false}),()=>{},async url=>urls.push(url));
  await disabled.execute({topic:'weather',city:'杭州'});
  assert.equal(urls.length,1);
});
test('日期按当地日历跨年，格式修改和发布咨询不误触发',()=>{
  for(const mode of ['quiet','natural','rich']){
    assert.match(run('明天星期几',mode),/2027-01-01 星期五/);
    assert.match(run('昨天农历几号',mode),/昨日历法：2026-12-30/);
    for(const prompt of ['帮我改一下日期格式','今天是不是要发版','what time does the cron job run?'])assert.equal(run(prompt,mode),'');
  }
  assert.equal(run('明天有什么安排','quiet'),'');
  assert.match(run('明天有什么安排'),/2027-01-01/);
});
test('输出长度与精准字段选择',()=>{
  assert.ok(run('空气质量').length<=210);assert.match(run('空气质量'),/AQI 35/);assert.doesNotMatch(run('空气质量'),/多云/);
});
