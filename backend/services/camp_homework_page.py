"""寒假作業登記頁（老師專屬連結打開的頁面）。內容全部用 JS 從 API 取，畫面用 textContent 放字，不拼 HTML。"""

PAGE = r"""<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="寒假作業">
<title>寒假作業登記</title>
<style>
*{box-sizing:border-box}button,select,.kid{cursor:pointer}button:disabled{cursor:default}button:active{transform:scale(.97)}
body{margin:0;font-family:-apple-system,"PingFang TC","Noto Sans TC",sans-serif;background:linear-gradient(160deg,#fbe9e4,#fdf3e4 45%,#f3efe8);color:#433426;-webkit-text-size-adjust:100%;min-height:100vh}
.wrap{max-width:520px;margin:0 auto;padding:18px 14px calc(120px + env(safe-area-inset-bottom))}
h1{font-size:21px;margin:0}.sub{font-size:13px;color:#8a7a6c;margin-top:3px}
.days{display:flex;gap:6px;overflow-x:auto;margin:12px -14px 10px;padding:2px 14px 6px;scrollbar-width:none}
.days button{flex:none;border:0;background:#fff;border-radius:12px;padding:6px 10px;font-size:13px;color:#6b5a4a;box-shadow:0 2px 6px rgba(150,110,70,.12)}
.days button.on{background:#93592f;color:#fff;font-weight:700}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.chips button{border:0;background:#fff;border-radius:99px;padding:6px 12px;font-size:13px;color:#6b5a4a;box-shadow:0 2px 6px rgba(150,110,70,.1)}
.chips button.on{background:#93592f;color:#fff;font-weight:700}
.warn{background:#fff3d6;color:#7a5200;border-radius:14px;padding:10px 12px;font-size:13px;margin-bottom:10px;line-height:1.5}
.kid{display:flex;align-items:center;gap:12px;width:100%;border:0;text-align:left;background:#fff;border-radius:18px;padding:11px 13px;margin-bottom:8px;box-shadow:0 3px 10px rgba(150,110,70,.1);font:inherit;color:inherit}
.ring{flex:none;width:42px;height:42px;border-radius:50%;display:grid;place-items:center;position:relative;font-size:11px;font-weight:800}
.ring:after{content:"";position:absolute;inset:5px;background:#fff;border-radius:50%}.ring span{position:relative;z-index:1}
.kid b{font-size:16px;display:block}.kid small{font-size:12px;color:#8a7a6c}
.st{margin-left:auto;font-size:12px;border-radius:99px;padding:3px 9px;white-space:nowrap}.st.ok{background:#dff0dc;color:#2f6a33}.st.no{background:#fde0da;color:#c2410c}
.late{font-size:11px;border-radius:99px;padding:1px 7px;background:#fde0da;color:#c2410c;margin-left:4px}
.back{border:0;background:none;color:#a0571f;font-size:15px;padding:0;margin-bottom:8px}
.card{background:#fff;border-radius:18px;padding:12px 14px;margin-bottom:10px;box-shadow:0 3px 10px rgba(150,110,70,.1)}
.msg{background:#fff7ea;border-left:3px solid #e9a25b;border-radius:10px;padding:9px 11px;font-size:14px;line-height:1.55;white-space:pre-wrap}
.it{padding:10px 0;border-top:1px dashed #eadfcf}.it:first-child{border-top:0}
.ih{display:flex;align-items:center;gap:8px}.ih b{flex:1;font-size:15px}
.num{display:flex;align-items:center;gap:6px;font-size:13px;color:#8a7a6c}
.num input{width:56px;height:36px;border:1px solid #edd6b8;border-radius:10px;background:#fff8ee;font-size:16px;text-align:center;color:#433426}
.step{width:32px;height:32px;border:0;border-radius:10px;background:#fdf1e4;color:#a0571f;font-size:18px;font-weight:700}
.pb{height:7px;border-radius:99px;background:#f1e6d8;overflow:hidden;margin-top:7px}.pb i{display:block;height:100%;background:linear-gradient(90deg,#f0a868,#e48b4a)}
.chk{border:0;border-radius:99px;padding:6px 12px;font-size:13px;background:#f1e6d8;color:#6b5a4a}.chk.on{background:#dff0dc;color:#2f6a33;font-weight:700}
.del{border:0;background:none;color:#c9a27c;font-size:18px;padding:0 4px}
.totb{border:0;background:none;color:#8a7a6c;font-size:13px;padding:0 2px;text-decoration:underline dotted}
.back2{display:block;width:100%;margin-top:8px;border:0;border-radius:12px;height:38px;background:#e8f4e5;color:#2f6a33;font-weight:800;font-size:14px}
.it.ret b{color:#9a8b7d}.retTag{font-size:12px;border-radius:99px;padding:3px 9px;background:#dff0dc;color:#2f6a33;white-space:nowrap}
.add{display:grid;grid-template-columns:1fr 90px;gap:8px;margin-top:8px}
.add input,.add select,textarea{width:100%;height:40px;border:1px solid #e3d6c6;border-radius:12px;background:#fffaf3;font-size:16px;padding:0 10px;color:#433426}
textarea{height:70px;padding:8px 10px;resize:vertical;font-family:inherit}
.add .tot{grid-column:1/2}.add button{grid-column:1/-1}
.soft{border:0;background:#fdf1e4;color:#a0571f;border-radius:12px;height:40px;font-size:14px;font-weight:700}
.copy{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.copy button{border:0;background:#fff4e6;border-radius:99px;padding:5px 11px;font-size:13px;color:#a0571f}
.bar{position:fixed;left:0;right:0;bottom:0;padding:12px 14px calc(12px + env(safe-area-inset-bottom));background:linear-gradient(transparent,#f6efe6 35%)}
.bar button{display:block;width:100%;max-width:492px;margin:0 auto;height:52px;font-size:17px;font-weight:800;border:0;border-radius:16px;background:#93592f;color:#fff;box-shadow:0 6px 16px rgba(147,89,47,.3)}
.toast{position:fixed;left:50%;top:16px;transform:translateX(-50%);background:#433426;color:#fff;border-radius:12px;padding:10px 16px;font-size:14px;z-index:9;display:none}
.empty{text-align:center;color:#8a7a6c;padding:30px 10px;font-size:14px}
.lbl{font-size:12px;color:#8a7a6c;margin:4px 0 6px}
.grp{font-size:13px;font-weight:800;color:#93592f;margin:14px 4px 6px}
.ct{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}.ct b{font-size:14px;color:#93592f}
.link{border:0;background:none;color:#a0571f;font-size:13px;padding:0}
.li{display:flex;align-items:center;gap:8px;padding:7px 0;font-size:14px;border-top:1px dashed #f1e6d8}.li:first-of-type{border-top:0}.li b{flex:1;font-weight:700}.li .pg{color:#8a7a6c;font-size:13px;white-space:nowrap}.li.ret b{color:#9a8b7d}
.pb.sm{width:70px;margin-top:0}
.soft2{display:block;width:100%;margin-top:8px;border:0;border-radius:12px;height:40px;background:#93592f;color:#fff;font-weight:800}
.row{display:flex;align-items:center;gap:8px;font-size:15px}.big{width:80px;height:44px;border:1.5px solid #e48b4a;border-radius:12px;background:#fff8ee;font-size:20px;font-weight:800;text-align:center;color:#433426}
.q{border:0;background:#fdf1e4;color:#a0571f;border-radius:10px;padding:9px 12px;font-size:14px;font-weight:700}
.retChk{display:flex;align-items:center;gap:6px;margin-top:10px;font-size:14px;color:#2f6a33;font-weight:700}.retChk input{width:20px;height:20px}
.btnMain{display:block;width:100%;margin-top:12px;border:0;border-radius:14px;height:48px;background:#93592f;color:#fff;font-size:16px;font-weight:800;box-shadow:0 6px 14px rgba(147,89,47,.25)}
.rec{display:flex;gap:10px;padding:9px 6px;border-top:1px dashed #eadfcf;font-size:14px}.rec:first-of-type{border-top:0}.rec.today{background:#fff7ea;border-radius:10px}
.rd{width:44px;color:#8a7a6c;font-size:12px;line-height:1.35;white-space:pre-line;flex:none}.rec b{font-weight:700}.rec small{display:block;color:#8a7a6c;font-size:12px;margin-top:2px}
.chips button{font-size:14px;padding:8px 13px}
.hd{display:flex;align-items:baseline;gap:8px}.hd .sub{margin:0}
.info{background:#fff7ea;border-radius:12px;padding:9px 12px;font-size:13.5px;color:#7a5a3a;margin:8px 0 10px;line-height:1.5}
.tops{display:flex;gap:8px;margin-bottom:10px}.dash{border:1.5px dashed #e3c9a8;background:#fff;border-radius:12px;padding:8px 12px;font-size:14px;color:#a0571f;font-weight:700}.dash.on{border-style:solid;background:#fff1e0}
.itc .ih b{font-size:16px}.utag{font-size:12px;background:#f1e6d8;color:#7a6a5a;border-radius:99px;padding:2px 8px;white-space:nowrap}
.itc.ch{outline:2px solid #e48b4a}.itc.ret{opacity:.75}
.who{font-size:11.5px;color:#9a8b7d;margin-top:2px}
.pb2{height:9px;border-radius:99px;background:#f1e6d8;position:relative;margin:9px 0 5px;overflow:hidden}.pb2 i{position:absolute;left:0;top:0;bottom:0;border-radius:99px;background:linear-gradient(90deg,#f0a868,#e48b4a)}.pb2 i.now{background:#f7c9a2}
.nums{font-size:13px;color:#7a6a5a;display:flex;justify-content:space-between;gap:8px}
.tl{font-size:12px;color:#8a7a6c;margin:7px 0 2px;line-height:1.6;background:#faf6f0;border-radius:10px;padding:5px 9px}
.ent{display:flex;align-items:center;gap:6px;margin-top:9px;flex-wrap:wrap}.ent .big{width:64px;height:42px;font-size:19px}
.stp{width:38px;height:42px;border:0;border-radius:11px;background:#fdf1e4;color:#a0571f;font-size:20px;font-weight:800}
.q.g{background:#e8f4e5;color:#2f6a33}.q.on{outline:2px solid #5b8f4e}
.plus{font-size:12.5px;color:#c2410c;font-weight:800;margin-left:auto}
.retb{display:block;margin-top:9px;border:1.5px dashed #b9d8b3;background:#fff;color:#2f6a33;border-radius:12px;padding:8px 12px;font-size:14px;font-weight:700}.retb.on{border-style:solid;background:#e8f4e5}
.retd{margin-top:6px;font-size:13.5px;color:#2f6a33;font-weight:700}
.edit{display:grid;gap:6px;margin-top:8px}.edit input{height:40px;border:1px solid #e3d6c6;border-radius:12px;background:#fffaf3;font-size:16px;padding:0 10px}
.ebtn{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:4px}.ebtn .soft{padding:0 14px}.soft.red{background:#fde0da;color:#c2410c}
.add{grid-template-columns:1fr 1fr}.add input:first-child{grid-column:1/-1}
.rec.lst b{font-weight:500;color:#6b5a4a}
.bar button:disabled{opacity:.5;box-shadow:none}
.addrow{display:flex;gap:8px;align-items:center;margin-top:8px}.addrow input,.addrow select{height:44px;border:1px solid #e3d6c6;border-radius:12px;background:#fffaf3;font-size:16px;padding:0 10px;color:#433426}
.addrow .nm{flex:1;min-width:0;width:100%}.addrow .n{width:70px;text-align:center}.addrow select{width:96px;flex:none;padding:0 6px}.addrow span{font-size:15px;color:#6b5a4a}
.addbtn{display:block;width:100%;margin-top:10px;border:0;border-radius:12px;height:44px;background:#93592f;color:#fff;font-size:15px;font-weight:800}
.cpy{background:#fff7ea;border-radius:14px;padding:10px 12px;margin-bottom:10px}.cpy .copy{margin-top:6px}
.tln{margin-top:9px;border-top:1px dashed #eadfcf;padding-top:6px}
.tr{display:flex;gap:8px;align-items:baseline;font-size:13.5px;padding:3px 0}.tr .d{width:46px;flex:none;color:#8a7a6c;font-size:12.5px}.tr .w{flex:1}.tr .b{color:#9a8b7d;font-size:12.5px;white-space:nowrap}
.tr.none .w{color:#c2410c}.tr.missing .w{color:#b08968;font-style:italic}.tr.nohw .w{color:#a0571f}.tr.write .w b{color:#2f6a33}
.more{border:0;background:none;color:#a0571f;font-size:13px;padding:4px 0 0}
</style></head><body><div class="wrap" id="app"><div class="empty">讀取中…</div></div><div class="toast" id="toast"></div>
<script>
(function(){
var BASE = location.pathname.replace(/\/$/,"");
var S = {data:null, date:null, filter:"all", open:null, draft:null};
function el(tag, attrs, kids){var e=document.createElement(tag);attrs=attrs||{};for(var k in attrs){if(k==="text")e.textContent=attrs[k];else if(k==="cls")e.className=attrs[k];else if(k.slice(0,2)==="on")e.addEventListener(k.slice(2),attrs[k]);else e.setAttribute(k,attrs[k]);}(kids||[]).forEach(function(c){if(c)e.appendChild(c)});return e}
function toast(t){var x=document.getElementById("toast");x.textContent=t;x.style.display="block";clearTimeout(toast.t);toast.t=setTimeout(function(){x.style.display="none"},2200)}
function md(d){var p=d.split("-");return (+p[1])+"/"+(+p[2])}
function wd(d){var p=d.split("-");return "日一二三四五六"[new Date(+p[0],+p[1]-1,+p[2]).getDay()]}
function pct(items){if(!items.length)return 0;var s=0;items.forEach(function(i){var t=i.unit==="check"?1:(i.total||0);s+=t?Math.min(1,(i.done||0)/t):0});return Math.round(s/items.length*100)}
function api(path,opt){return fetch(BASE+path,Object.assign({headers:{"Content-Type":"application/json"},cache:"no-store"},opt||{})).catch(function(){throw new Error("網路不穩，請再按一次")}).then(function(r){return r.text().then(function(t){var j;try{j=JSON.parse(t)}catch(e){throw new Error(r.status>=500?"伺服器忙碌中，請等幾秒再按一次":"讀取失敗，請重新整理")}if(!r.ok||j.success===false)throw new Error(j.message||"出錯了");return j})})}
function load(date){return api("/data"+(date?"?date="+encodeURIComponent(date):"")).then(function(j){S.data=j;S.date=j.date;if(S.open){var k=j.students.find(function(s){return s.id===S.open});if(!k)S.open=null}render()}).catch(function(e){document.getElementById("app").innerHTML="";document.getElementById("app").appendChild(el("div",{cls:"empty",text:e.message}))})}
var UL={page:"頁",piece:"篇",sheet:"張",q:"題",count:"篇",check:""};
function tot(i){return i.unit==="check"?1:(i.total||0)}
function ut(i,n){return i.unit==="check"?(n?"✓ 完成":"未完成"):n+" "+UL[i.unit]}
function render(){var a=document.getElementById("app");a.innerHTML="";var d=S.data;if(!d)return;
 if(S.open){return renderKid(a)}
 var pre=d.mode==="pre";
 a.appendChild(el("h1",{text:pre?"寒假作業清單":md(d.date)+"（"+wd(d.date)+"）寒假作業"}));
 a.appendChild(el("div",{cls:"sub",text:d.camp+"・"+d.me+"・"+(pre?"報名的孩子 ":"今天 ")+d.students.length+" 位"}));
 a.appendChild(el("div",{style:"height:10px"}));
 if(pre)a.appendChild(el("div",{cls:"warn",text:"營隊 "+md(d.first_day)+" 開始前，先幫孩子建好作業清單（有哪些作業、各幾頁）。營隊開始後，每天在這裡登記寫到哪裡。"}));
 else if(!d.is_today)a.appendChild(el("div",{cls:"warn",text:"今天不是營隊日，這是 "+md(d.date)+" 會來的孩子。"}));
 var finals=d.students.filter(function(s){return s.final});
 if(finals.length)a.appendChild(el("div",{cls:"warn",text:"🎒 今天最後一天來，記得把寒假作業發回、帶回家："+finals.map(function(s){return s.name}).join("、")}));
 var todo=d.students.filter(function(s){return pre?!s.items.length:!s.logged});
 var chips=el("div",{cls:"chips"});
 chips.appendChild(el("button",{cls:S.filter==="all"?"on":"",text:"全部 "+d.students.length,onclick:function(){S.filter="all";render()}}));
 chips.appendChild(el("button",{cls:S.filter==="todo"?"on":"",text:(pre?"還沒建清單 ":"還沒登記 ")+todo.length,onclick:function(){S.filter="todo";render()}}));
 (d.classes||[]).forEach(function(c){var n=d.students.filter(function(s){return s.cls===c}).length;chips.appendChild(el("button",{cls:S.filter==="c:"+c?"on":"",text:c+" 班 "+n,onclick:function(){S.filter="c:"+c;render()}}))});
 var un=d.students.filter(function(s){return !s.cls}).length;
 if(un)chips.appendChild(el("button",{cls:S.filter==="c:"?"on":"",text:"未分班 "+un,onclick:function(){S.filter="c:";render()}}));
 a.appendChild(chips);
 var isTodo=function(s){return pre?!s.items.length:!s.logged};
 var list=S.filter==="todo"?todo:S.filter.slice(0,2)==="c:"?d.students.filter(function(s){return (s.cls||"")===S.filter.slice(2)}):d.students;
 if(!list.length)a.appendChild(el("div",{cls:"empty",text:d.students.length?(pre?"都建好清單了 🎉":"都登記好了 🎉"):"沒有孩子"}));
 list=list.slice().sort(function(x,y){return (x.cls||"~").localeCompare(y.cls||"~")||(isTodo(y)-isTodo(x))||0});
 var lastCls=null;
 list.forEach(function(k){if(k.cls!==lastCls){lastCls=k.cls;var n=list.filter(function(x){return x.cls===k.cls}).length;a.appendChild(el("div",{cls:"grp",text:(k.cls?k.cls+" 班":"未分班")+"・"+n+" 位"}))}
  var p=pct(k.items);var ring=el("div",{cls:"ring",style:"background:conic-gradient("+(p===100?"#5b8f4e":"#e48b4a")+" "+p+"%,#f1e6d8 0)"},[el("span",{text:k.items.length?(p===100?"✓":p+"%"):"—"})]);
  var who=[];k.items.forEach(function(i){if(i.created_by&&who.indexOf(i.created_by)<0)who.push(i.created_by)});
  var sub=k.items.length?(k.items.length+" 項作業"+(who.length?"・"+who.join("、")+" 建立":"")):"還沒建作業清单".replace("单","單");
  if(!pre)sub=k.items.length?("之後還來 "+k.left+" 天"):"還沒建作業清單";
  var info=el("div",{style:"min-width:0"},[el("b",{text:k.name}),el("small",{text:sub})]);
  if(k.final)info.firstChild.appendChild(el("span",{cls:"late",style:"background:#e7e2ff;color:#4b3fa0",text:"最後一天"}));
  var st=pre?el("span",{cls:"st "+(k.items.length?"ok":"no"),text:k.items.length?"✓ 已建":"還沒建"}):el("span",{cls:"st "+(k.logged?"ok":"no"),text:k.logged?"✓ "+k.logged_by.join("、"):"還沒登記"});
  a.appendChild(el("button",{cls:"kid",onclick:function(){openKid(k.id)}},[ring,info,st]))});
}
function openKid(id){S.open=id;S.draft={to:{},ret:{},nohw:false,note:"",adding:false,edit:null,copy:null};render();window.scrollTo(0,0);
 api("/copy-from?student_id="+encodeURIComponent(id)).then(function(j){if(S.open===id){S.draft.copy=j.list||[];render()}}).catch(function(){})}
function recText(c){if(c.nohw)return "🎒 沒帶作業";if(c.list)return "📝 "+c.item+"："+c.list;if("returned" in c)return c.item+(c.returned?" 🎒 發回":" 取消發回");
 if(c.unit==="check")return c.item+(c.to?" ✓ 完成":" 改成未完成");return c.item+" "+c.from+" → "+c.to+(c.total?"／"+c.total:"")+(c.total&&c.to>=c.total?"（寫完）":"")}
function sugg(k,i){var t=tot(i);if(!t||i.done>=t)return null;var n=Math.max(1,k.left+1);return Math.min(t,i.done+Math.ceil((t-i.done)/n))}
function pending(D){var n=0;for(var x in D.to)n++;for(var y in D.ret)if(D.ret[y])n++;return n}
function saveItems(k,items,msg){return api("/save",{method:"POST",body:JSON.stringify({date:S.date,student_id:k.id,items:items})}).then(function(){toast(msg||"已儲存");return load(S.date)})}
function itemsPayload(k){return k.items.map(function(i){return {id:i.id,name:i.name,unit:i.unit,total:i.total,done:i.done,returned:i.returned}})}
function copyBox(k,D){if(!D.copy||!D.copy.length)return null;var c=el("div",{cls:"copy"});D.copy.forEach(function(m){c.appendChild(el("button",{text:"跟 "+m.name+" 一樣",onclick:function(){api("/copy",{method:"POST",body:JSON.stringify({from_id:m.id,to_id:k.id,date:S.date})}).then(function(j){toast("已複製 "+j.added+" 項，記得核對頁數");D.adding=false;return load(S.date)}).catch(function(e){toast(e.message)})}}))});
 return el("div",{cls:"cpy"},[el("div",{cls:"lbl",style:"margin:0",text:"同校同年級的同學已經建好清單，可以直接套用："}),c])}
function addForm(k,D){var f=el("div",{cls:"card"});
 if(k.items.length)f.appendChild(el("div",{cls:"ct"},[el("b",{text:"新增一項作業"}),el("button",{cls:"link",text:"取消",onclick:function(){D.adding=false;render()}})]));
 else f.appendChild(el("div",{cls:"ct"},[el("b",{text:"第一項作業"})]));
 var nm=el("input",{cls:"nm",placeholder:"作業名稱，例如 寒假作業本",maxlength:"40"});
 var t=el("input",{cls:"n",type:"number",inputmode:"numeric",placeholder:"幾",min:"1"});
 var unit=el("select",{"aria-label":"單位"},[["page","頁"],["sheet","張"],["piece","篇"],["q","題"],["check","只勾完成"]].map(function(o){return el("option",{value:o[0],text:o[1]})}));
 var cnt=el("span",{text:"共"});
 unit.addEventListener("change",function(){var c=unit.value==="check";t.style.display=c?"none":"";cnt.style.display=c?"none":""});
 f.appendChild(el("div",{cls:"addrow"},[nm]));
 f.appendChild(el("div",{cls:"addrow"},[cnt,t,unit,el("span",{cls:"lbl",style:"margin:0;flex:1",text:"頁＝一面"})]));
 f.appendChild(el("button",{cls:"addbtn",text:"加入",onclick:function(e){var n=nm.value.trim();if(!n)return toast("請輸入作業名稱");if(k.items.some(function(x){return x.name===n}))return toast("已經有「"+n+"」了");
  var u=unit.value,T=u==="check"?1:parseInt(t.value,10);if(!(T>0))return toast("請輸入總共幾"+UL[u]);
  e.target.disabled=true;var items=itemsPayload(k);items.push({name:n,unit:u,total:T,done:0});saveItems(k,items,"已加入「"+n+"」").then(function(){D.adding=false;render()}).catch(function(x){toast(x.message);e.target.disabled=false})}}));
 return f}
function editForm(k,i,D){var f=el("div",{cls:"edit"});var nm=el("input",{value:i.name,maxlength:"40"});var t=el("input",{type:"number",inputmode:"numeric",min:"1",value:String(i.total||"")});
 var dn=el("input",{type:"number",inputmode:"numeric",min:"0",value:String(i.done||0)});var preM=S.data.mode==="pre";
 var row=[el("label",{cls:"lbl",text:"名稱"}),nm];if(i.unit!=="check"){row.push(el("label",{cls:"lbl",text:"總共幾"+UL[i.unit]}));row.push(t);if(preM){row.push(el("label",{cls:"lbl",text:"放寒假前已經寫到（沒有就 0）"}));row.push(dn)}}
 row.forEach(function(x){f.appendChild(x)});
 var btns=el("div",{cls:"ebtn"},[el("button",{cls:"soft",text:"儲存",onclick:function(){var n=nm.value.trim();if(!n)return toast("請輸入名稱");if(n!==i.name&&k.items.some(function(x){return x.name===n}))return toast("已經有「"+n+"」了");
  var items=itemsPayload(k).map(function(x){if(x.id!==i.id)return x;var T=i.unit==="check"?1:parseInt(t.value,10);var tt=T>0?T:x.total;var o={name:n,total:tt};if(preM&&i.unit!=="check")o.done=Math.max(0,Math.min(tt,parseInt(dn.value,10)||0));return Object.assign({},x,o)});saveItems(k,items).then(function(){D.edit=null;render()}).catch(function(e){toast(e.message)})}}),
  i.returned?el("button",{cls:"soft",text:"取消發回",onclick:function(){var items=itemsPayload(k).map(function(x){return x.id===i.id?Object.assign({},x,{returned:false}):x});saveItems(k,items,"已取消發回").then(function(){D.edit=null;render()}).catch(function(e){toast(e.message)})}}):null,
  el("button",{cls:"soft red",text:"刪除這項",onclick:function(){if(!confirm("刪掉「"+i.name+"」這項作業？"))return;var items=itemsPayload(k).map(function(x){return x.id===i.id?Object.assign({},x,{delete:true}):x});saveItems(k,items,"已刪除").then(function(){D.edit=null;render()}).catch(function(e){toast(e.message)})}}),
  el("button",{cls:"link",text:"取消",onclick:function(){D.edit=null;render()}})]);
 f.appendChild(btns);return f}
function itemCard(k,i,D,d){var pre=d.mode==="pre";var t=tot(i);var has=Object.prototype.hasOwnProperty.call(D.to,i.id);var v=has?D.to[i.id]:i.done;
 var c=el("div",{cls:"card itc"+(has||D.ret[i.id]?" ch":"")+(i.returned?" ret":"")});
 var head=el("div",{cls:"ih"},[el("b",{text:i.name}),el("span",{cls:"utag",text:i.unit==="check"?"勾選":t+" "+UL[i.unit]}),i.returned?null:el("button",{cls:"link",text:"編輯",onclick:function(){D.edit=D.edit===i.id?null:i.id;render()}})]);
 c.appendChild(head);
 c.appendChild(el("div",{cls:"who",text:(i.created_by?i.created_by+" 建立":"")+(i.created_on?"・"+md(i.created_on):"")}));
 if(D.edit===i.id){c.appendChild(editForm(k,i,D));return c}
 if(i.returned){c.appendChild(el("div",{cls:"retd",text:"🎒 已發回給孩子"+(i.returned_by?"（"+i.returned_by+"・"+md(i.returned_on)+"）":"")+"・"+ut(i,i.done)+(i.unit==="check"?"":"／"+t)}));return c}
 if(i.unit!=="check"){var pb=el("div",{cls:"pb2"},[el("i",{cls:"now",style:"width:"+(t?Math.min(100,v/t*100):0)+"%"}),el("i",{style:"width:"+(t?Math.min(100,i.done/t*100):0)+"%"})]);c.appendChild(pb);
  var s=pre?null:sugg(k,i);
  c.appendChild(el("div",{cls:"nums"},[el("span",{text:(has&&v!==i.done?i.done+" → "+v:v)+" / "+t+" "+UL[i.unit]+(v>=t?"　✓ 寫完":"")}),el("span",{text:s&&v<t?"今天建議寫到 "+s:""})]))}
 var tlist=i.timeline||[];
 if(tlist.length){var box=el("div",{cls:"tln"});var showAll=D.all&&D.all[i.id];
  (showAll?tlist:tlist.slice(0,3)).forEach(function(h){var w;
   if(h.kind==="write"){var diff=(h.to||0)-(h.from||0);w=el("span",{cls:"w"},[document.createTextNode(i.unit==="check"?(h.to?"完成 ":"改成未完成 "):h.from+" → "+h.to+" "+UL[i.unit]+" "),el("b",{text:i.unit==="check"?"":(diff>0?"+"+diff:String(diff))})])}
   else w=el("span",{cls:"w",text:h.kind==="none"?"沒寫":h.kind==="nohw"?"沒帶作業":(h.date===S.date?"今天還沒登記":"沒有人登記")});
   box.appendChild(el("div",{cls:"tr "+h.kind},[el("span",{cls:"d",text:md(h.date)}),w,el("span",{cls:"b",text:h.by||""})]))});
  if(tlist.length>3)box.appendChild(el("button",{cls:"more",text:showAll?"收起":"看全部 "+tlist.length+" 天",onclick:function(){D.all=D.all||{};D.all[i.id]=!showAll;render()}}));
  c.appendChild(box)}
 if(pre){if(i.done&&i.unit!=="check")c.appendChild(el("div",{cls:"lbl",text:"寒假前已經寫到 "+i.done}));return c}
 var setv=function(n){n=Math.max(0,Math.min(t,n));if(n===i.done)delete D.to[i.id];else D.to[i.id]=n;render()};
 if(i.unit==="check"){c.appendChild(el("div",{cls:"ent"},[el("button",{cls:"q"+(v?" g on":""),text:v?"✓ 完成":"☐ 完成",onclick:function(){setv(v?0:1)}})]))}
 else{var inp=el("input",{type:"number",inputmode:"numeric",min:"0",cls:"big",value:String(v)});inp.addEventListener("change",function(){setv(parseInt(inp.value,10)||0)});
  var s2=sugg(k,i);c.appendChild(el("div",{cls:"ent"},[el("button",{cls:"stp",text:"−",onclick:function(){setv(v-1)}}),inp,el("button",{cls:"stp",text:"＋",onclick:function(){setv(v+1)}}),
   s2&&v<s2?el("button",{cls:"q",text:"今天份 →"+s2,onclick:function(){setv(s2)}}):null,v<t?el("button",{cls:"q g",text:"寫完了",onclick:function(){setv(t)}}):null,has?el("span",{cls:"plus",text:"今天 "+(v-i.done>0?"+":"")+(v-i.done)}):null]))}
 if(v>=t||k.final)c.appendChild(el("button",{cls:"retb"+(D.ret[i.id]?" on":""),text:(D.ret[i.id]?"✓ ":"")+"🎒 同時發回給孩子",onclick:function(){D.ret[i.id]=!D.ret[i.id];render()}}));
 return c}
function renderKid(a){var d=S.data;var k=d.students.find(function(s){return s.id===S.open});var D=S.draft;var pre=d.mode==="pre";
 a.appendChild(el("button",{cls:"back",text:"‹ 回名單",onclick:function(){if(pending(D)&&!confirm("還沒登記的進度會不見，確定離開？"))return;S.open=null;render()}}));
 a.appendChild(el("div",{cls:"hd"},[el("h1",{text:k.name}),el("span",{cls:"sub",text:k.cls?k.cls+" 班":"未分班"})]));
 var ds=(k.later_days||[]).map(md).join("、");
 a.appendChild(el("div",{cls:"info",text:pre?("營隊會來 "+k.left+" 天"+(ds?"（"+ds+"）":"")+"。先把作業清單建好，營隊開始後每天登記進度。"):(k.final?"🎒 今天是他最後一天來，記得把寒假作業發回、帶回家。":"今天是他第 "+k.nth+" 次來，之後還來 "+k.left+" 天"+(ds?"（"+ds+"）":""))}));
 var top=el("div",{cls:"tops"});
 if(!pre)top.appendChild(el("button",{cls:"dash"+(D.nohw?" on":""),text:(D.nohw?"✓ ":"")+"🎒 今天沒帶作業",onclick:function(){D.nohw=!D.nohw;render()}}));
 if(k.items.length&&!D.adding)top.appendChild(el("button",{cls:"dash",text:"＋ 新增作業",onclick:function(){D.adding=true;render()}}));
 if(top.childNodes.length)a.appendChild(top);
 if(!k.items.length){var cb=copyBox(k,D);if(cb)a.appendChild(cb)}
 k.items.forEach(function(i){a.appendChild(itemCard(k,i,D,d))});
 if(D.adding||!k.items.length)a.appendChild(addForm(k,D));
 if(!pre&&(k.items.length||D.nohw)){var nt=el("textarea",{placeholder:"備註（可不寫）：例如 p.20 應用題不會，要再教",maxlength:"500"});nt.value=D.note;nt.addEventListener("input",function(){D.note=nt.value;bar()});a.appendChild(el("div",{cls:"card"},[nt]))}
 var r=el("div",{cls:"card"});r.appendChild(el("div",{cls:"ct"},[el("b",{text:"📋 全部登記紀錄（"+k.records.length+"）"}),k.records.length?el("button",{cls:"link",text:D.recs?"收起":"打開",onclick:function(){D.recs=!D.recs;render()}}):null]));
 if(!k.records.length)r.appendChild(el("div",{cls:"lbl",text:"還沒有紀錄"}));
 (D.recs?k.records:[]).forEach(function(x){var txt=x.changes.map(recText).join("・")||"（只寫了備註）";
  var row=el("div",{cls:"rec"+(x.kind==="list"?" lst":"")},[el("div",{cls:"rd",text:md(x.date)+"\n"+(x.time||"")}),el("div",{style:"flex:1"},[el("b",{text:txt}),el("small",{text:x.by+(x.note?"・"+x.note:"")})])]);
  if(x.kind!=="list"&&(x.mine||d.is_admin))row.appendChild(el("button",{cls:"del",title:"刪掉這筆",text:"×",onclick:function(){if(!confirm("刪掉這筆登記？這筆造成的進度會改回去。"))return;api("/record/delete",{method:"POST",body:JSON.stringify({id:x.id})}).then(function(){toast("已刪除");return load(S.date)}).catch(function(e){toast(e.message)})}}));
  r.appendChild(row)});
 a.appendChild(r);
 if(!pre){var b=el("div",{cls:"bar",id:"bar"});a.appendChild(b);bar()}
 function bar(){var b=document.getElementById("bar");if(!b)return;b.innerHTML="";var n=pending(D)+(D.nohw?1:0);var can=d.is_today||d.is_admin;
  var btn=el("button",{text:!can?"營隊當天（"+md(d.date)+"）才能登記":(n||D.note.trim()?"登記今天的進度"+(n?"（"+n+" 項）":""):"還沒有要登記的")+(can&&!d.is_today?"（測試）":"")});
  if(!can||!(n||D.note.trim()))btn.disabled=true;
  btn.addEventListener("click",function(){btn.disabled=true;var ch=[];for(var id in D.to)ch.push({item_id:id,to:D.to[id]});var ret=[];for(var y in D.ret)if(D.ret[y])ret.push(y);
   api("/record",{method:"POST",body:JSON.stringify({date:S.date,student_id:k.id,nohw:D.nohw,changes:ch,returned:ret,note:D.note})}).then(function(){toast("已登記 ✓");S.draft={to:{},ret:{},nohw:false,note:"",adding:false,edit:null,copy:D.copy};return load(S.date)}).catch(function(e){toast(e.message);btn.disabled=false})});
  b.appendChild(btn)}
}
load();
})();
</script></body></html>"""
