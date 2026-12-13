// The streamer's OBS browser-source overlay (canvas board C2b): one self-contained, transparent
// 1920 by 1080 document, served by app/overlay/stream/[key]/route.ts outside every layout (as the
// event overlay, lib/overlay/overlayPage). It holds no data: its script fetches
// /api/overlay/stream/<key> (lib/streamTools/rules overlayPayload, ETag'd) and listens on the push
// socket (push/server.ts, ?streamOverlay=<key>) for a nudge each time the streamer's tally moves.
// With no socket it polls every few seconds. Everything from the payload goes on the page with
// textContent / setAttribute, never as markup; the CSP allows only this page's nonce'd script, its
// own API and socket, and same-origin images.
//
// Layout follows the board: PB splits top left, the event board top right, the ticker along the
// bottom, a drop toast above the ticker. Each is drawn only when its layer is on.

import { scriptJson } from '@/lib/overlay/overlayPage';

/** With the push socket up the page still checks in now and then; without it, it polls this often. */
export const STREAM_OVERLAY_POLL_MS = 5_000;
export const STREAM_OVERLAY_LIVE_POLL_MS = 60_000;

export function streamOverlayHtml(key: string, layersParam: string | null, nonce: string): string {
  const cfg = scriptJson({ key, layers: (layersParam ?? '').replace(/[^a-z,]/g, '').slice(0, 60), poll: STREAM_OVERLAY_POLL_MS, livePoll: STREAM_OVERLAY_LIVE_POLL_MS });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<title>Anvil stream overlay</title>
<style>
html,body{margin:0;padding:0;background:transparent;overflow:hidden;width:1920px;height:1080px}
body{position:relative;font-family:"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;color:#fff;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
.card{position:absolute;box-sizing:border-box;border-radius:14px;background:rgba(16,13,12,.86);color:#fff}
#splits{left:32px;top:74px;width:360px;padding:14px 16px;display:none}
#splits .top{display:flex;align-items:baseline;gap:10px}
#splits .boss{font-size:17px;font-weight:600}
#splits .time{margin-left:auto;font-size:29px;font-weight:600}
.sg{display:grid;grid-template-columns:1fr 70px 70px 70px;gap:10px;align-items:center}
.sg.h{margin-top:8px;font-size:14px;color:#a89b86;text-transform:uppercase;letter-spacing:.08em}
.sg.r{padding:8px 0;border-top:1px solid #332a22;font-size:16px}
.sg span:not(:first-child){text-align:right}
.sg .pb{color:#a89b86}
.sg .d{font-weight:600}
.ahead{color:#7fd18b}.behind{color:#f0a35c}
#board{right:32px;top:74px;width:315px;padding:13px;display:none}
#board .top{display:flex;align-items:center;gap:8px;font-size:16px;font-weight:600}
#board .dot{width:11px;height:11px;border-radius:50%}
#board .n{margin-left:auto;color:#e0aa1e}
#board .grid{margin-top:10px;display:grid;gap:5px}
.cell{display:flex;height:48px;align-items:center;justify-content:center;border-radius:7px;border:1px solid #3b3025;background:#241d17;overflow:hidden}
.cell.done{border-color:#332a22}
.cell img{width:32px;height:32px;object-fit:contain;image-rendering:pixelated;opacity:.4}
.cell.done img{opacity:1}
.cell .l{font-size:9px;font-weight:600;text-align:center;padding:2px;opacity:.5;line-height:1.1;max-height:100%;overflow:hidden}
.cell.done .l{opacity:1}
#ticker{position:absolute;left:0;right:0;bottom:0;height:54px;display:none;align-items:center;gap:36px;background:rgba(16,13,12,.9);padding:0 32px;font-size:19px;white-space:nowrap;overflow:hidden}
#ticker .brand{font-size:15px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#e0aa1e}
#ticker b{font-weight:700}
#ticker .tail{margin-left:auto;color:rgba(255,255,255,.75)}
#toast{position:absolute;left:50%;bottom:84px;transform:translateX(-50%);display:none;align-items:center;gap:12px;padding:12px 22px;border-radius:14px;background:rgba(16,13,12,.9);box-shadow:0 0 0 2px #e0aa1e;font-size:21px;font-weight:600}
#toast img{width:36px;height:36px;object-fit:contain;image-rendering:pixelated}
#toast .k{font-size:13px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#e0aa1e}
#toast.in{display:flex;animation:pop .5s cubic-bezier(.2,1.6,.4,1)}
@keyframes pop{from{opacity:0;transform:translateX(-50%) scale(.7)}to{opacity:1;transform:translateX(-50%)}}
#gone{position:absolute;left:32px;top:32px;display:none;font-size:18px;padding:10px 14px}
</style>
</head>
<body>
<div id="splits" class="card"></div>
<div id="board" class="card"></div>
<div id="ticker"></div>
<div id="toast" aria-live="polite"></div>
<div id="gone" class="card"></div>
<script id="cfg" type="application/json">${cfg}</script>
<script nonce="${nonce}">${CLIENT}</script>
</body>
</html>`;
}

const CLIENT = `(function(){
var cfg=JSON.parse(document.getElementById('cfg').textContent);
var url='/api/overlay/stream/'+encodeURIComponent(cfg.key)+(cfg.layers?'?layers='+encodeURIComponent(cfg.layers):'');
var chatOn=false,etag=null,shownDrop=null,first=true,dead=false,ws=null,live=false,tries=0,timer=null,busy=false;
function $(id){return document.getElementById(id);}
function el(t,c,txt){var e=document.createElement(t);if(c)e.className=c;if(txt!=null)e.textContent=txt;return e;}
function img(src){var i=document.createElement('img');i.alt='';if(src&&/^\\/img\\//.test(src))i.setAttribute('src',src);return i;}
function show(id,on,disp){$(id).style.display=on?(disp||'block'):'none';}
function splits(s){var b=$('splits');b.textContent='';if(!s){show('splits',false);return;}
 var top=el('div','top');top.appendChild(el('span','boss',s.boss));top.appendChild(el('span','time',s.last||'-'));b.appendChild(top);
 var h=el('div','sg h');['Split','Now',s.vs||'PB','Diff'].forEach(function(x){h.appendChild(el('span',null,x));});b.appendChild(h);
 s.rows.forEach(function(r){var row=el('div','sg r');row.appendChild(el('span',null,r.label));row.appendChild(el('span',null,r.now));row.appendChild(el('span','pb',r.pb));
  row.appendChild(el('span','d '+(r.ahead===true?'ahead':r.ahead===false?'behind':''),r.diff||'-'));b.appendChild(row);});
 show('splits',true);}
function board(x){var b=$('board');b.textContent='';if(!x){show('board',false);return;}
 var top=el('div','top');var d=el('span','dot');d.style.background=/^#[0-9a-fA-F]{6}$/.test(x.color)?x.color:'#e0aa1e';top.appendChild(d);top.appendChild(el('span',null,x.team));top.appendChild(el('span','n',x.done+' of '+x.total));b.appendChild(top);
 var g=el('div','grid');g.style.gridTemplateColumns='repeat('+Math.max(1,Math.min(10,x.cols|0))+',minmax(0,1fr))';
 x.cells.forEach(function(c){var cell=el('div','cell'+(c.done?' done':''));cell.title=c.label;if(c.icon)cell.appendChild(img(c.icon));else cell.appendChild(el('span','l',c.label));g.appendChild(cell);});
 b.appendChild(g);show('board',true);}
function ticker(t){var b=$('ticker');b.textContent='';if(!t){show('ticker',false);return;}
 b.appendChild(el('span','brand','Anvil'));
 function stat(k,v){var s=el('span',null,k+' ');s.appendChild(el('b',null,v));b.appendChild(s);}
 stat(t.boss?t.boss+' kills':'Kills',String(t.kills));if(t.avg)stat('Average',t.avg);if(t.best)stat('Best today',t.best);if(t.drops&&t.drops.length)stat('Drops',t.drops.join(', '));
 if(chatOn)b.appendChild(el('span','tail','!stats in chat for more'));show('ticker',true,'flex');}
var toastT=null;
function toast(d){if(!d)return;if(first){shownDrop=d.id;return;}if(d.id===shownDrop)return;shownDrop=d.id;
 var b=$('toast');b.textContent='';if(d.icon)b.appendChild(img(d.icon));var w=el('span');w.appendChild(el('span','k','Drop'));w.appendChild(document.createElement('br'));w.appendChild(document.createTextNode(d.name));b.appendChild(w);
 b.className='';void b.offsetWidth;b.className='in';clearTimeout(toastT);toastT=setTimeout(function(){b.className='';},7000);}
function draw(p){var L=p.layers||{};
 if(L.splits)splits(p.splits);else show('splits',false);
 if(L.board)board(p.board);else show('board',false);
 chatOn=!!p.chat;if(L.ticker)ticker(p.ticker);else show('ticker',false);
 if(L.drop)toast(p.drop);first=false;}
function gone(){dead=true;if(ws)ws.close();['splits','board','ticker','toast'].forEach(function(i){show(i,false);});var g=$('gone');g.textContent='This overlay link was replaced or turned off. Copy the new one from Settings, Your stream tools.';show('gone',true);}
function soon(ms){clearTimeout(timer);if(!dead)timer=setTimeout(fetchNow,ms);}
function fetchNow(){if(dead)return;if(busy)return;busy=true;var h={};if(etag)h['If-None-Match']=etag;
 fetch(url,{headers:h,cache:'no-store'}).then(function(r){if(r.status===304)return null;if(r.status===404){gone();return null;}if(!r.ok)return null;etag=r.headers.get('ETag');return r.json();})
 .then(function(p){if(p)draw(p);}).catch(function(){}).then(function(){busy=false;soon(live?cfg.livePoll:cfg.poll);});}
function connect(){if(dead)return;var s;try{s=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/api/plugin/push/ws?streamOverlay='+encodeURIComponent(cfg.key));}catch(e){return retry();}
 ws=s;s.onopen=function(){live=true;tries=0;};s.onmessage=function(m){if(typeof m.data==='string'&&m.data.indexOf('"t":"nudge"')>=0)fetchNow();};
 s.onclose=function(){if(ws===s)ws=null;var was=live;live=false;if(was)soon(cfg.poll);retry();};}
function retry(){if(dead)return;tries++;setTimeout(connect,Math.min(60000,2000*Math.pow(2,Math.min(tries,5))));}
fetchNow();connect();
})();`;
