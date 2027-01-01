import { localMinute } from './weather-windows.js';

// Only use timestamps present in the current conversation. Never track across sessions.
export function conversationGap(messages, zone) {
  const times = [];
  for (let i=messages.length-1; i>=0 && times.length<2; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    const raw = m.timestamp;
    const ms = typeof raw === 'number' ? raw : typeof raw === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? Date.parse(raw) : NaN;
    if (!(ms >= 1e12 && ms <= Date.now()+300000)) return '';
    times.push(ms);
  }
  const mins = Math.floor((times[0]-times[1])/60000);
  if (!(mins >= 30)) return '';
  const crossed = localMinute(times[0],zone).slice(0,10)!==localMinute(times[1],zone).slice(0,10);
  const duration = mins>=1440 ? Math.floor(mins/1440)+'天' : mins>=60 ? Math.floor(mins/60)+'小时'+(mins%60 || 0)+'分钟' : mins+'分钟';
  return '本会话最近两条用户消息相隔约'+duration+(crossed?'（已跨日）':'')+'。';
}
