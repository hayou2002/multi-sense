import { hana } from './assets/sdk.js';
const el = id=>document.getElementById(id);
let busy=false,zone;
const button=el('refresh');
function tick(){
  if(!zone)return;
  const now=new Date();
  el('clock').textContent=now.toLocaleTimeString('zh-CN',{timeZone:zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
  el('date').textContent=now.toLocaleDateString('zh-CN',{timeZone:zone,month:'long',day:'numeric',weekday:'short'});
}
async function load(force=false){
  if(busy)return;
  busy=true;button.disabled=true;
  if(force)button.textContent='更新中…';
  try{
    if(force){const res=await hana.api.fetch('/refresh',{method:'POST'});if(!res.ok)throw Error();}
    const res=await hana.api.fetch('/window');if(!res.ok)throw Error();
    const d=await res.json();zone=d.zone;tick();
    button.hidden=!d.enabled;
    el('city').textContent=d.enabled?(d.city||'当地天气'):'多维感知';
    el('weather').textContent=d.enabled?d.text||'暂无新鲜天气':'天气感知已关闭';
    el('details').textContent=d.details.join('\n');
    el('status').textContent=d.updated?'最近获取 '+new Date(d.updated).toLocaleTimeString('zh-CN',{timeZone:zone,hour:'2-digit',minute:'2-digit'}):d.enabled?'可重新获取，或在应用设置中填写城市。':'';
    el('cal').textContent=d.calendar;el('moon').textContent=d.moon;
    el('foot').textContent=zone+(d.text?' · UApi / Open-Meteo · CAMS':'');
  }catch{el('weather').textContent='暂时无法读取';el('details').textContent='';el('status').textContent='请稍后重试';button.hidden=false;}
  finally{button.disabled=false;button.textContent='更新天气';busy=false;}
}
button.onclick=()=>load(true);
hana.ready();
load();setInterval(()=>{if(!document.hidden)tick();},10000);setInterval(()=>{if(!document.hidden)load();},60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)load();});
