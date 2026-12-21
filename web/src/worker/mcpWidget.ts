// The receipt card ChatGPT shows for show_split. Self-contained HTML (no external requests), MCP
// Apps bridge first, window.openai as a fallback. Renders structuredContent from mcp.ts → viewOf.

export const WIDGET_HTML = String.raw`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--canvas:transparent;--paper:#fdfbf8;--sunken:#f3efea;--ink:#1d1714;--ink2:#7b726c;--hair:#e8e1d9;--lime:#d9431b;--limeInk:#c13c17;--credit:#187a49;--caution:#9a6205;--tooth:14px;
--mono:ui-monospace,"SF Mono",Menlo,monospace;--sans:-apple-system,system-ui,"Segoe UI",sans-serif}
@media (prefers-color-scheme:dark){:root{--paper:#1f191c;--sunken:#2a2326;--ink:#f6f0ee;--ink2:#a3989c;--hair:#3a3236;--limeInk:#ff8a5c;--credit:#6fd39a;--caution:#f5c04a}}
*{box-sizing:border-box}body{margin:0;padding:4px 2px 10px;background:var(--canvas);color:var(--ink);font:400 15px/1.4 var(--sans)}
.wrap{filter:drop-shadow(0 1px 1px rgba(0,0,0,.12)) drop-shadow(0 4px 10px rgba(0,0,0,.10))}
.receipt{background:var(--paper);border-radius:16px 16px 0 0;padding:16px 16px calc(16px + var(--tooth)/2);
-webkit-mask:conic-gradient(from -45deg at bottom,#0000,#000 1deg 89deg,#0000 90deg) 50%/var(--tooth) 100%;mask:conic-gradient(from -45deg at bottom,#0000,#000 1deg 89deg,#0000 90deg) 50%/var(--tooth) 100%}
.head{text-align:center}.venue{font-size:13px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}.when{font-size:12px;color:var(--ink2);margin-top:3px}
.perf{height:1px;margin:12px 0;background-image:linear-gradient(to right,var(--hair) 50%,transparent 50%);background-size:8px 1px}
.dbl{margin:9px 0;border-top:1px solid var(--hair);border-bottom:1px solid var(--hair);height:3px}
details{border-radius:10px}details+details{margin-top:2px}summary{list-style:none;display:flex;align-items:center;gap:10px;padding:7px 2px;cursor:pointer}summary::-webkit-details-marker{display:none}
.av{flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;color:#fff;font:600 11px var(--sans)}
.name{flex:1;font-weight:600}.amt{font-family:var(--mono);font-variant-numeric:tabular-nums;white-space:nowrap}.big{font-size:17px;font-weight:700}
.chev{color:var(--ink2);font-size:11px;transition:transform .15s}details[open] .chev{transform:rotate(90deg)}
.slip{margin:2px 0 8px 38px;padding:8px 10px;background:var(--sunken);border-radius:10px}
.leader{display:flex;align-items:baseline;gap:6px;font-size:14px}.leader+.leader{margin-top:5px}.leader .l{min-width:0}.leader .d{display:block;font-size:11px;color:var(--ink2)}
.leader .f{flex:1;min-width:10px;border-bottom:2px dotted var(--hair);transform:translateY(-4px)}.muted{color:var(--ink2)}.credit{color:var(--credit)}
.caution{color:var(--caution)}.total{display:flex;align-items:center}.total .t{flex:1;font-size:14px;font-weight:700;letter-spacing:.1em}
.foot{display:flex;gap:6px;align-items:center;font-size:13px;margin:10px 4px 0}.note{font-size:12px;color:var(--caution);margin-top:8px}
.empty{padding:20px;text-align:center;color:var(--ink2)}
</style></head><body>
<div id="root"><div class="empty">Printing the split…</div></div>
<script>
(function(){
  var PALETTE=["#3E7C6B","#5B5BD6","#B4507A","#2F6FA8","#8A5CB8","#4F8A3C","#A8662A","#6B5E57"];
  var root=document.getElementById("root");
  function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]})}
  // Indian grouping without floats: split integer paise into rupees and paise.
  function fmt(p){var neg=p<0,m=Math.abs(p),r=Math.trunc(m/100),rest=m%100;var s=String(r),last=s.slice(-3),head=s.slice(0,-3);
    if(head)last=head.replace(/\B(?=(\d{2})+(?!\d))/g,",")+","+last;var body=last+(rest?"."+String(rest).padStart(2,"0"):"");return (neg?"-₹":"₹")+body}
  function initials(n){var p=String(n).split(" ").filter(Boolean).slice(0,2).map(function(x){return x[0]});return p.length?p.join("").toUpperCase():"?"}
  function leader(title,detail,amount,cls){return '<div class="leader '+(cls||"")+'"><span class="l">'+esc(title)+(detail?'<span class="d">'+esc(detail)+'</span>':"")+'</span><span class="f"></span><span class="amt">'+fmt(amount)+'</span></div>'}
  function lineCls(l){return l.role==="discount"?"credit":l.role==="included"?"muted":""}
  function lines(list){return (list||[]).map(function(l){return leader(l.title,l.detail,l.amount,lineCls(l))}).join("")}
  function render(v){
    if(!v||!v.people){return}
    var h='<div class="wrap"><div class="receipt"><div class="head"><div class="venue">'+esc(v.venue)+'</div><div class="when">'+esc(v.meal)+' · '+esc(v.when)+'</div></div><div class="perf"></div>';
    v.people.forEach(function(p){
      h+='<details><summary><span class="av" style="background:'+PALETTE[(p.colorIndex%8+8)%8]+'">'+esc(initials(p.name))+'</span><span class="name">'+esc(p.name)+'</span><span class="amt big">'+fmt(p.total)+'</span><span class="chev">▶</span></summary>';
      h+='<div class="slip">'+(p.items.length?lines(p.items):'<div class="muted">Nothing on this bill</div>')+(p.chargeLines.length?'<div class="perf" style="margin:7px 0"></div>'+lines(p.chargeLines):"")+'</div></details>';
    });
    if(v.unassigned){
      h+='<details><summary><span class="av" style="background:transparent;color:var(--caution);border:1.5px dashed var(--caution)">?</span><span class="name caution">Unassigned</span><span class="amt big caution">'+fmt(v.unassigned.total)+'</span><span class="chev">▶</span></summary>';
      h+='<div class="slip">'+lines(v.unassigned.items)+(v.unassigned.chargeLines.length?'<div class="perf" style="margin:7px 0"></div>'+lines(v.unassigned.chargeLines):"")+'</div></details>';
    }
    var o=v.overview;
    h+='<div class="perf"></div>'+leader("Food",null,o.food);
    if(o.taxes)h+=leader("Taxes",null,o.taxes);
    if(o.includedTax)h+=leader("Tax (already in prices)",null,o.includedTax,"muted");
    if(o.service)h+=leader("Service & other charges",null,o.service);
    if(o.discounts)h+=leader("Discounts",null,o.discounts,"credit");
    if(o.adjustments)h+=leader("Adjustments",null,o.adjustments,o.adjustments<0?"credit":"");
    h+='<div class="dbl"></div><div class="total"><span class="t">GRAND TOTAL</span><span class="amt big">'+fmt(o.grandTotal)+'</span></div>';
    if(o.printedTotal!=null&&o.reconciliation)h+='<div class="when" style="margin-top:6px">Matched to the printed total of '+fmt(o.printedTotal)+'; the '+fmt(Math.abs(o.reconciliation))+' difference was shared out proportionally.</div>';
    (v.warnings||[]).forEach(function(w){h+='<div class="note">'+esc(w)+'</div>'});
    h+='</div></div><div class="foot '+(v.balanced?"credit":"caution")+'">'+(v.balanced?"✓ Everyone's totals add up to "+fmt(o.grandTotal)+" exactly.":"⚠ Totals don't reconcile — please check the bill.")+'</div>';
    root.innerHTML=h;
    notifySize();
  }

  // --- MCP Apps bridge (postMessage JSON-RPC), with window.openai as a fallback ------------------
  var nextId=1,pending={};
  function send(msg){try{window.parent.postMessage(msg,"*")}catch(e){}}
  function request(method,params){var id=nextId++;send({jsonrpc:"2.0",id:id,method:method,params:params});return new Promise(function(res,rej){pending[id]={res:res,rej:rej}})}
  function notifySize(){send({jsonrpc:"2.0",method:"ui/notifications/size-changed",params:{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight}})}
  window.addEventListener("message",function(e){
    if(e.source!==window.parent)return;var m=e.data;if(!m||m.jsonrpc!=="2.0")return;
    if(m.id!==undefined&&pending[m.id]){var p=pending[m.id];delete pending[m.id];m.error?p.rej(m.error):p.res(m.result);return}
    if(m.method==="ui/notifications/tool-result")render(m.params&&m.params.structuredContent);
  },{passive:true});
  request("ui/initialize",{protocolVersion:"2025-11-21",appInfo:{name:"ethrayi-split-card",version:"1.0.0"},appCapabilities:{}})
    .then(function(){send({jsonrpc:"2.0",method:"ui/notifications/initialized",params:{}})})["catch"](function(){});
  function fromOpenAI(){var o=window.openai;if(o&&o.toolOutput)render(o.toolOutput)}
  fromOpenAI();window.addEventListener("openai:set_globals",fromOpenAI,{passive:true});
  if(window.ResizeObserver)new ResizeObserver(notifySize).observe(document.body);
  root.addEventListener("toggle",notifySize,true);
})();
</script></body></html>`;
