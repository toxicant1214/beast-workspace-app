"""寒假作業登記頁（老師專屬連結打開的頁面）。內容全部用 JS 從 API 取，畫面用 textContent 放字，不拼 HTML。"""

PAGE = r"""<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="寒假作業">
<title>寒假作業登記</title>
<style>
*{box-sizing:border-box}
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
function api(path,opt){return fetch(BASE+path,Object.assign({headers:{"Content-Type":"application/json"},cache:"no-store"},opt||{})).then(function(r){return r.json().then(function(j){if(!r.ok||j.success===false)throw new Error(j.message||"出錯了");return j})})}
function load(date){return api("/data"+(date?"?date="+encodeURIComponent(date):"")).then(function(j){S.data=j;S.date=j.date;if(S.open){var k=j.students.find(function(s){return s.id===S.open});if(!k)S.open=null}render()}).catch(function(e){document.getElementById("app").innerHTML="";document.getElementById("app").appendChild(el("div",{cls:"empty",text:e.message}))})}
function late(k){if(!k.items.length)return false;var p=pct(k.items);return p<100&&k.left<=2&&p<70}
function render(){var a=document.getElementById("app");a.innerHTML="";var d=S.data;if(!d)return;
 if(S.open){return renderKid(a)}
 a.appendChild(el("h1",{text:md(d.date)+"（"+wd(d.date)+"）寒假作業"}));
 a.appendChild(el("div",{cls:"sub",text:d.camp+"・"+d.me+"・今天 "+d.students.length+" 人"}));
 a.appendChild(el("div",{style:"height:10px"}));
 if(!d.is_today)a.appendChild(el("div",{cls:"warn",text:"今天不是營隊日，這是 "+md(d.date)+" 會來的孩子。可以先幫孩子建作業清單，登記請在當天做。"}));
 var finals=d.students.filter(function(s){return s.final});
 if(finals.length)a.appendChild(el("div",{cls:"warn",text:"🎒 今天最後一天來，記得把寒假作業帶回家："+finals.map(function(s){return s.name}).join("、")}));
 var todo=d.students.filter(function(s){return !s.logged});
 var chips=el("div",{cls:"chips"});
 chips.appendChild(el("button",{cls:S.filter==="all"?"on":"",text:"全部 "+d.students.length,onclick:function(){S.filter="all";render()}}));
 chips.appendChild(el("button",{cls:S.filter==="todo"?"on":"",text:"還沒登記 "+todo.length,onclick:function(){S.filter="todo";render()}}));
 (d.classes||[]).forEach(function(c){var n=d.students.filter(function(s){return s.cls===c}).length;chips.appendChild(el("button",{cls:S.filter==="c:"+c?"on":"",text:c+" 班 "+n,onclick:function(){S.filter="c:"+c;render()}}))});
 a.appendChild(chips);
 var list=S.filter==="todo"?todo:S.filter.slice(0,2)==="c:"?d.students.filter(function(s){return s.cls===S.filter.slice(2)}):d.students;
 if(!list.length)a.appendChild(el("div",{cls:"empty",text:d.students.length?"都登記好了 🎉":"這天沒有孩子報名"}));
 var lastCls=null;
 list.forEach(function(k){if(k.cls!==lastCls){lastCls=k.cls;var n=list.filter(function(x){return x.cls===k.cls}).length;a.appendChild(el("div",{cls:"grp",text:(k.cls?k.cls+" 班":"未分班")+"・"+n+" 人"}))}
  var p=pct(k.items);var ring=el("div",{cls:"ring",style:"background:conic-gradient(#e48b4a "+p+"%,#f1e6d8 0)"},[el("span",{text:k.items.length?(p===100?"✓":p+"%"):"—"})]);
  var info=el("div",{},[el("b",{text:k.name+(k.cls?"　"+k.cls+"班":"")}),el("small",{text:k.items.length?("剩 "+k.left+" 次來班"):"還沒建作業清單"})]);
  if(late(k))info.lastChild.appendChild(el("span",{cls:"late",text:"落後"}));
  if(k.final)info.lastChild.appendChild(el("span",{cls:"late",style:"background:#fff3d6;color:#7a5200",text:"最後一天"}));
  a.appendChild(el("button",{cls:"kid",onclick:function(){openKid(k.id)}},[ring,info,el("span",{cls:"st "+(k.logged?"ok":"no"),text:k.logged?"✓ "+k.logged_by.join("、"):"還沒登記"})]))});
}
function openKid(id){S.open=id;var k=S.data.students.find(function(s){return s.id===id});
 S.draft={items:k.items.map(function(i){return Object.assign({},i)}),editing:!k.items.length,copy:null,pick:null,to:"",ret:false,note:""};render();window.scrollTo(0,0);
 api("/copy-from?student_id="+encodeURIComponent(id)).then(function(j){if(S.open===id){S.draft.copy=j.list||[];render()}}).catch(function(){})}
function prog(i){if(i.unit==="check")return i.done?"✓ 完成":"未完成";return (i.unit==="page"?"p."+(i.done||0):(i.done||0))+"／"+(i.total||"?")+(i.unit==="page"?"":" 篇")}
function recText(c){if(c.nohw)return "沒帶作業";if("returned" in c)return c.item+(c.returned?" 🎒 發回":" 取消發回");
 if(c.unit==="check")return c.item+(c.to?" 完成":" 未完成");if(c.unit==="page")return c.item+" p."+c.from+" → p."+c.to+(c.total&&c.to>=c.total?"（寫完）":"");return c.item+" "+c.from+" → "+c.to+(c.total?"／"+c.total:"")}
function renderKid(a){var d=S.data;var k=d.students.find(function(s){return s.id===S.open});var D=S.draft;
 a.appendChild(el("button",{cls:"back",text:"‹ 回名單",onclick:function(){S.open=null;render()}}));
 a.appendChild(el("h1",{text:k.name}));
 a.appendChild(el("div",{cls:"sub",text:(k.cls?k.cls+" 班・":"")+md(d.date)+"（"+wd(d.date)+"）・之後還會來 "+k.left+" 次"}));
 if(k.final)a.appendChild(el("div",{cls:"warn",style:"margin-top:10px",text:"🎒 今天是他最後一天來，記得把寒假作業發回、帶回家。"}));
 // ① 作業清單
 var card=el("div",{cls:"card",style:"margin-top:10px"});
 card.appendChild(el("div",{cls:"ct"},[el("b",{text:"作業清單"}),el("button",{cls:"link",text:D.editing?"完成":"編輯清單",onclick:function(){if(D.editing){saveList(k)}else{D.editing=true;render()}}})]));
 if(!D.items.filter(function(i){return !i.delete}).length)card.appendChild(el("div",{cls:"lbl",text:"還沒有作業清單。看孩子的作業本，一項一項加進來。"}));
 D.items.forEach(function(i){if(i.delete)return;var t=i.unit==="check"?1:(i.total||0);
  var row=el("div",{cls:"li"+(i.returned?" ret":"")},[el("b",{text:i.name}),el("div",{cls:"pb sm"},[el("i",{style:"width:"+(t?Math.min(100,Math.round((i.done||0)/t*100)):0)+"%"})]),el("span",{cls:"pg",text:i.returned?"🎒 已發回":prog(i)})]);
  if(D.editing){if(i.unit!=="check")row.appendChild(el("button",{cls:"totb",text:"改總數",onclick:function(){var v=prompt("「"+i.name+"」總共幾"+(i.unit==="page"?"頁":"篇")+"？",String(i.total||""));var n=parseInt(v,10);if(n>0){i.total=n;if(i.done>n)i.done=n;render()}}}));
   if(i.returned)row.appendChild(el("button",{cls:"totb",text:"取消發回",onclick:function(){i.returned=false;render()}}));
   row.appendChild(el("button",{cls:"del",text:"×",onclick:function(){if(confirm("刪掉「"+i.name+"」這項？")){i.delete=true;render()}}}))}
  card.appendChild(row)});
 if(D.editing){var nm=el("input",{placeholder:"作業名稱：例如 數學習作",maxlength:"40"});var unit=el("select",{},[el("option",{value:"page",text:"頁"}),el("option",{value:"count",text:"篇／張"}),el("option",{value:"check",text:"打勾"})]);
  var tot=el("input",{type:"number",inputmode:"numeric",placeholder:"總共幾頁／幾篇",min:"1"});unit.addEventListener("change",function(){tot.style.display=unit.value==="check"?"none":""});
  card.appendChild(el("div",{cls:"add"},[nm,unit,tot,el("button",{cls:"soft",text:"＋ 加入這項",onclick:function(){var n=nm.value.trim();if(!n)return toast("請輸入作業名稱");if(D.items.some(function(x){return !x.delete&&x.name===n}))return toast("已經有「"+n+"」了");if(unit.value!=="check"&&!(parseInt(tot.value,10)>0))return toast("請輸入總共幾頁／幾篇");D.items.push({name:n,unit:unit.value,total:unit.value==="check"?1:parseInt(tot.value,10),done:0});render()}})]));
  if(D.copy&&D.copy.length){var c=el("div",{cls:"copy"},[el("span",{cls:"lbl",text:"從同校同年級複製清單："})]);D.copy.forEach(function(m){c.appendChild(el("button",{text:m.name,onclick:function(){api("/copy",{method:"POST",body:JSON.stringify({from_id:m.id,to_id:k.id,date:d.date})}).then(function(j){toast("已複製 "+j.added+" 項");return load(d.date)}).then(function(){openKid(k.id)}).catch(function(e){toast(e.message)})}}))});card.appendChild(c)}
  card.appendChild(el("button",{cls:"soft2",text:"儲存清單",onclick:function(){saveList(k)}}))}
 else if(!D.items.length){}
 else card.appendChild(el("button",{cls:"link",style:"margin-top:6px",text:"＋ 新增作業項目",onclick:function(){D.editing=true;render()}}));
 a.appendChild(card);
 // ② 登記
 var f=el("div",{cls:"card"});f.appendChild(el("div",{cls:"ct"},[el("b",{text:"✏️ 登記（"+d.me+"）"})]));
 var canGo=d.is_today||d.is_admin;
 if(!d.is_today)f.appendChild(el("div",{cls:"warn",style:"margin:4px 0 0",text:d.is_admin?"測試中：你是主管，可以先走一次流程，紀錄會記在 "+md(d.date)+"，試完記得在下面刪掉。":"現在先看看怎麼登記；營隊當天（"+md(d.date)+"）才能真的送出。"}));
 if(!k.items.length){f.appendChild(el("div",{cls:"lbl",text:"先建作業清單才能登記；孩子沒帶作業可以直接按下面。"}));
  f.appendChild(el("div",{cls:"chips"},[el("button",{cls:D.pick==="nohw"?"on":"",text:"沒帶作業",onclick:function(){D.pick="nohw";render()}})]))}
 else{f.appendChild(el("div",{cls:"lbl",text:"① 選作業"}));var ch=el("div",{cls:"chips"});
  k.items.filter(function(i){return !i.returned}).forEach(function(i){ch.appendChild(el("button",{cls:D.pick===i.id?"on":"",text:i.name,onclick:function(){D.pick=i.id;D.to=String(i.done||0);D.ret=false;render()}}))});
  ch.appendChild(el("button",{cls:D.pick==="nohw"?"on":"",text:"沒帶作業",onclick:function(){D.pick="nohw";render()}}));f.appendChild(ch)}
 var it=k.items.find(function(i){return i.id===D.pick});
 if(it){f.appendChild(el("div",{cls:"lbl",text:"② 完成到哪裡"}));
  if(it.unit==="check"){f.appendChild(el("div",{cls:"chips"},[el("button",{cls:D.to==="1"?"on":"",text:"✓ 完成",onclick:function(){D.to="1";render()}}),el("button",{cls:D.to==="0"?"on":"",text:"還沒完成",onclick:function(){D.to="0";render()}})]))}
  else{var inp=el("input",{type:"number",inputmode:"numeric",min:"0",cls:"big",value:D.to});inp.addEventListener("input",function(){D.to=inp.value});
   f.appendChild(el("div",{cls:"row"},[el("span",{text:it.unit==="page"?"寫到 p.":"完成"}),inp,el("span",{text:"／"+(it.total||"?")+(it.unit==="page"?"":" 篇")}),el("button",{cls:"q",text:"寫完了",onclick:function(){D.to=String(it.total||0);render()}})]))}
  var full=(parseInt(D.to,10)||0)>=(it.unit==="check"?1:(it.total||999));
  if(full||k.final)f.appendChild(el("label",{cls:"retChk"},[(function(){var c=el("input",{type:"checkbox"});c.checked=D.ret;c.addEventListener("change",function(){D.ret=c.checked});return c})(),el("span",{text:full?" 寫完了，同時發回給孩子":" 今天最後一天，同時發回給孩子"})]))}
 if(D.pick){f.appendChild(el("div",{cls:"lbl",text:(it?"③":"②")+" 備註（可不寫）"}));var nt=el("textarea",{placeholder:"例如 p.20 應用題不會，要再教",maxlength:"500"});nt.value=D.note;nt.addEventListener("input",function(){D.note=nt.value});f.appendChild(nt);
  f.appendChild(canGo?el("button",{cls:"btnMain",text:d.is_today?"登記這一筆":"登記這一筆（測試）",onclick:function(e){addRecord(k,e.target)}}):el("button",{cls:"btnMain",disabled:"disabled",style:"opacity:.45",text:"營隊當天（"+md(d.date)+"）才能登記"}))}
 a.appendChild(f);
 // ③ 紀錄
 var r=el("div",{cls:"card"});r.appendChild(el("div",{cls:"ct"},[el("b",{text:"📋 登記紀錄"})]));
 if(!k.records.length)r.appendChild(el("div",{cls:"lbl",text:"還沒有紀錄"}));
 k.records.forEach(function(x){var txt=x.changes.map(function(c,j){var p=x.changes[j-1];if("returned" in c&&p&&p.item===c.item)return c.returned?"🎒 發回":"取消發回";return recText(c)}).join("・")||"（沒有變化）";
  var row=el("div",{cls:"rec"+(x.date===d.date?" today":"")},[el("div",{cls:"rd",text:md(x.date)+"\n"+(x.time||"")}),el("div",{style:"flex:1"},[el("b",{text:txt}),el("small",{text:x.by+(x.note?"・"+x.note:"")})])]);
  if(x.mine||d.is_admin)row.appendChild(el("button",{cls:"del",title:"刪掉這筆",text:"×",onclick:function(){if(!confirm("刪掉這筆登記？這筆造成的進度會改回去。"))return;api("/record/delete",{method:"POST",body:JSON.stringify({id:x.id})}).then(function(){toast("已刪除");return load(S.date)}).then(function(){openKid(k.id)}).catch(function(e){toast(e.message)})}}));
  r.appendChild(row)});
 a.appendChild(r);
}
function saveList(k){var D=S.draft;api("/save",{method:"POST",body:JSON.stringify({date:S.date,student_id:k.id,items:D.items,log:false})}).then(function(){toast("清單已儲存");return load(S.date)}).then(function(){openKid(k.id);S.draft.editing=false;render()}).catch(function(e){toast(e.message)})}
function addRecord(k,btn){var D=S.draft;btn.disabled=true;
 api("/record",{method:"POST",body:JSON.stringify({date:S.date,student_id:k.id,item_id:D.pick,to:D.to,returned:D.ret,note:D.note})}).then(function(){toast("已登記 ✓");return load(S.date)}).then(function(){openKid(k.id)}).catch(function(e){toast(e.message);btn.disabled=false})}
load();
})();
</script></body></html>"""
