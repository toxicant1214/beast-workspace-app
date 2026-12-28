"""遊覽車費用：給車行看的公開連結（只讀已確認的月份定稿）"""
from services.teacher_service import supabase

FIRST_MONTH = "2026-09"


def get_link(token):
    if not token or len(token) < 32 or len(token) > 128:
        return None
    r = (
        supabase.table("bus_fee_links")
        .select("id, active")
        .eq("token", token)
        .eq("active", True)
        .limit(1)
        .execute()
    )
    return (r.data or [None])[0]


def vendor_data():
    r = (
        supabase.table("bus_fee_months")
        .select("month, snapshot, confirmed_at")
        .gte("month", FIRST_MONTH)
        .order("month")
        .execute()
    )
    pays = {
        p["month"]: p.get("paid_on")
        for p in (supabase.table("bus_fee_payments").select("month, paid_on").gte("month", FIRST_MONTH).execute().data or [])
    }
    months = []
    for row in r.data or []:
        s = row.get("snapshot") or {}
        months.append(
            {
                "month": row["month"],
                "confirmed_at": row.get("confirmed_at"),
                "paid_on": pays.get(row["month"]),
                "prices": s.get("prices") or {},
                "days": [
                    {
                        "key": d.get("key"),
                        "off": d.get("off"),
                        "trips": [
                            {"period": t.get("period"), "route": t.get("route"), "vehicle": t.get("vehicle")}
                            for t in (d.get("trips") or [])
                        ],
                        "amount": d.get("amount") or 0,
                        "edited": bool(d.get("edited")),
                        "extra": bool(d.get("extra")),
                        "note": d.get("note") or "",
                    }
                    for d in (s.get("days") or [])
                ],
                "taxis": [
                    {"day": t.get("day"), "reason": t.get("reason") or "", "amount": t.get("amount") or 0}
                    for t in (s.get("taxis") or [])
                ],
                "total": s.get("total") or 0,
                "taxi": s.get("taxi") or 0,
                "bill": s.get("bill") or 0,
            }
        )
    return {"months": months}


PAGE = r"""<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>遊覽車請款</title>
<style>
body{margin:0;background:#fbf5ec;font-family:-apple-system,'PingFang TC','Noto Sans TC',sans-serif;color:#3b2f22}
.w{max-width:980px;margin:0 auto;padding:20px 14px 60px}
h1{font-size:20px;margin:0 0 4px}.sub{color:#9a8468;font-size:13px;margin-bottom:14px}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.btn{border:none;cursor:pointer;background:linear-gradient(180deg,#ffb35c,#f08a2c);color:#fff;font-weight:700;border-radius:12px;padding:9px 14px;font-size:14px;white-space:nowrap}
.btn:active{transform:scale(.95)}
.months{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.months button{border:none;cursor:pointer;padding:7px 14px;border-radius:12px;background:rgba(255,255,255,.6);font-weight:600;color:#7a6650;font-size:14px}
.months button.on{background:#fff;color:#3b2f22;box-shadow:0 3px 8px rgba(150,110,60,.15)}
.status{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;font-size:13px;font-weight:700}
.ok{color:#3c8d5a}.paid{background:#eefaf2;color:#3c8d5a;border:1.5px solid #bfe3cc;border-radius:10px;padding:3px 10px}
.unpaid{background:#fff6e6;color:#c96a10;border:1.5px solid #f0c27a;border-radius:10px;padding:3px 10px}
.sum{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px}
.sum div{background:#fff;border-radius:18px;padding:12px 14px;box-shadow:0 6px 16px rgba(150,110,60,.1)}
.sum small{color:#9a8468;font-weight:600;display:block}.sum b{font-size:22px}
.sum .bill{background:linear-gradient(160deg,#fff4e2,#ffe3bd)}.sum .bill b{color:#c96a10}
.card{background:rgba(255,255,255,.75);border-radius:20px;padding:12px 14px;margin-bottom:12px;overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:7px 6px;border-bottom:1px dashed #ecdcc6;text-align:left;vertical-align:top}
th{color:#9a8468}td.a{text-align:right;font-weight:700;color:#c96a10;white-space:nowrap}td.n{color:#d9534f}
tr.off td{color:#b0a08a}.tag{font-size:11px;background:#ffe3bd;color:#c96a10;padding:1px 6px;border-radius:8px;margin-left:4px;white-space:nowrap}
.empty{color:#9a8468;padding:30px 0;text-align:center}
.days{display:flex;flex-direction:column;gap:8px}
.day{background:#fff;border-radius:16px;padding:10px 14px;box-shadow:0 4px 12px rgba(150,110,60,.08)}
.day.off{background:#f1ece4;color:#a8977f}
.dh{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.dd{font-weight:700;font-size:15px}.da{font-weight:800;color:#c96a10;font-size:16px}.off .da{color:#b8a993}
.dg{display:grid;grid-template-columns:1fr 1fr;gap:4px 16px}
.pl{font-size:12px;color:#b59a7a;font-weight:700;margin-bottom:2px}
.ln{font-size:14px;line-height:1.55;white-space:nowrap}
.doff{font-weight:700}
@media(max-width:520px){.dg{grid-template-columns:1fr}.dp+.dp{border-top:1px dashed #ecdcc6;padding-top:4px;margin-top:2px}}
@media(max-width:600px){.sum b{font-size:17px}.sum{gap:6px}}
</style></head><body><div class="w">
<div class="top"><div><h1>倍思學院・遊覽車請款</h1></div>
<button class="btn" id="dl" hidden>⬇ 下載 Excel</button></div>
<div class="months" id="months"></div><div id="body"><div class="empty">讀取中…</div></div>
</div>
<script>
var D=null,cur=null,WD="日一二三四五六";
function el(t,c,txt){var e=document.createElement(t);if(c)e.className=c;if(txt!=null)e.textContent=txt;return e}
function money(n){return "$"+Number(n||0).toLocaleString()}
function md(k){return Number(k.slice(5,7))+"/"+Number(k.slice(8,10))}
function wd(k){return WD[new Date(k+"T12:00:00").getDay()]}
function group(list){var out=[];list.forEach(function(t){var r=out.find(function(x){return x.route===t.route});if(r)r.v.push(t.vehicle);else out.push({route:t.route,v:[t.vehicle]})});return out.map(function(r){return r.route+"："+r.v.join("＋")})}
function per(d,p){return group(d.trips.filter(function(t){return (t.period||"下午")===p}))}
function show(m){
  cur=m;document.querySelectorAll("#months button").forEach(function(b){b.classList.toggle("on",b.dataset.m===m.month)});
  var b=document.getElementById("body");b.innerHTML="";
  var c=new Date(m.confirmed_at),st=el("div","status");st.appendChild(el("span","ok","✔ "+Number(m.month.slice(5))+" 月已確認（"+(c.getMonth()+1)+"/"+c.getDate()+"）"));
  if(m.paid_on){var p=m.paid_on.split("-");st.appendChild(el("span","paid","💰 已匯款 "+Number(p[0])+"/"+Number(p[1])+"/"+Number(p[2])))}else st.appendChild(el("span","unpaid","尚未匯款"));b.appendChild(st);
  var s=el("div","sum");[["車資合計",money(m.total),""],["計程車費（扣）","−"+money(m.taxi),""],["本月請款",money(m.bill),"bill"]].forEach(function(x){var d=el("div",x[2]);d.appendChild(el("small",null,x[0]));d.appendChild(el("b",null,x[1]));s.appendChild(d)});b.appendChild(s);
  if(m.taxis.length){var tc=el("div","card");tc.appendChild(el("b",null,"計程車費"));var tt=el("table");m.taxis.forEach(function(t){var tr=el("tr");tr.appendChild(el("td",null,md(t.day)));tr.appendChild(el("td",null,t.reason));tr.appendChild(el("td","a n",money(t.amount)));tt.appendChild(tr)});tc.appendChild(tt);b.appendChild(tc)}
  var list=el("div","days");
  m.days.forEach(function(d){var c=el("div","day"+(d.off?" off":""));var hd=el("div","dh");var dt=el("span","dd",md(d.key)+"（"+wd(d.key)+"）");
    if(d.note)dt.appendChild(el("span","tag",d.note));else if(d.edited)dt.appendChild(el("span","tag","有調整"));
    hd.appendChild(dt);hd.appendChild(el("span","da",d.off?"—":money(d.amount)));c.appendChild(hd);
    if(d.off){c.appendChild(el("div","doff",d.off+"・停駛"))}
    else{var g=el("div","dg");["中午","下午"].forEach(function(p){var lines=per(d,p);if(!lines.length)return;var col=el("div","dp");col.appendChild(el("div","pl",p));lines.forEach(function(line){col.appendChild(el("div","ln",line))});g.appendChild(col)});c.appendChild(g)}
    list.appendChild(c)});
  b.appendChild(list);document.getElementById("dl").hidden=false;
}
function excel(){if(!cur)return;location.href=location.pathname.replace(/\/$/,"")+"/xlsx?month="+encodeURIComponent(cur.month)}
document.getElementById("dl").onclick=excel;
fetch(location.pathname.replace(/\/$/,"")+"/data",{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){
  D=j;var box=document.getElementById("months");
  if(!j.success||!j.months.length){document.getElementById("body").innerHTML='<div class="empty">目前還沒有確認的月份</div>';return}
  j.months.forEach(function(m){var b=el("button",null,m.month.replace("-","/"));b.dataset.m=m.month;b.onclick=function(){show(m)};box.appendChild(b)});
  show(j.months[j.months.length-1]);
}).catch(function(){document.getElementById("body").innerHTML='<div class="empty">讀取失敗，請稍後再重新整理</div>'});
</script></body></html>"""


# ── 總校主管（檢視帳號）：開關權限、填匯款日期 ──
def _boss_viewer_id():
    rows = supabase.table("line_recipients").select("viewer_id").eq("key", "boss").limit(1).execute().data or []
    return rows[0].get("viewer_id") if rows else None


def boss_access(enabled=None):
    viewer_id = _boss_viewer_id()
    if not viewer_id:
        return {"success": False, "message": "總校主管還沒連結檢視帳號"}, 400
    if enabled is not None:
        existing = (
            supabase.table("workspace_viewer_permissions").select("id")
            .eq("viewer_id", viewer_id).eq("module_key", "bus_fee").limit(1).execute().data or []
        )
        if existing:
            supabase.table("workspace_viewer_permissions").update({"can_view": bool(enabled)}).eq("id", existing[0]["id"]).execute()
        elif enabled:
            supabase.table("workspace_viewer_permissions").insert({"viewer_id": viewer_id, "module_key": "bus_fee", "can_view": True}).execute()
    perm = (
        supabase.table("workspace_viewer_permissions").select("can_view")
        .eq("viewer_id", viewer_id).eq("module_key", "bus_fee").limit(1).execute().data or []
    )
    viewer = supabase.table("workspace_viewers").select("display_name, username").eq("id", viewer_id).limit(1).execute().data or [{}]
    return {
        "success": True,
        "enabled": bool(perm and perm[0].get("can_view")),
        "name": viewer[0].get("display_name"),
        "username": viewer[0].get("username"),
    }, 200


def viewer_from_token(token):
    """回傳有遊覽車費用權限的檢視帳號；沒有就 None"""
    try:
        user = getattr(supabase.auth.get_user(token), "user", None)
    except Exception:  # noqa: BLE001
        user = None
    if not user:
        return None
    viewers = (
        supabase.table("workspace_viewers").select("id, display_name, is_active")
        .eq("auth_user_id", user.id).limit(1).execute().data or []
    )
    if not viewers or not viewers[0].get("is_active"):
        return None
    perm = (
        supabase.table("workspace_viewer_permissions").select("can_view")
        .eq("viewer_id", viewers[0]["id"]).eq("module_key", "bus_fee").limit(1).execute().data or []
    )
    if not perm or not perm[0].get("can_view"):
        return None
    return viewers[0]


def report_payment(month, paid_on, who="總校主管"):
    import re
    from datetime import date as _date

    if not re.fullmatch(r"\d{4}-\d{2}", month or ""):
        return {"success": False, "message": "月份不正確"}, 400
    value = None
    if paid_on:
        try:
            value = _date.fromisoformat(str(paid_on)).isoformat()
        except ValueError:
            return {"success": False, "message": "日期不正確"}, 400
    old = supabase.table("bus_fee_payments").select("paid_on").eq("month", month).limit(1).execute().data or []
    supabase.table("bus_fee_payments").upsert(
        {"month": month, "paid_on": value, "reported_by": who, "updated_at": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()}
    ).execute()
    if (old[0].get("paid_on") if old else None) != value:
        try:
            from services.line_service import send_line_message_to_user
            import os

            admin = os.getenv("ADMIN_LINE_USER_ID")
            m = int(month[5:])
            if admin:
                if value:
                    d = _date.fromisoformat(value)
                    text = f"🚌 {who}回報 {m} 月遊覽車費用：{d.month}/{d.day} 已匯款"
                else:
                    text = f"🚌 {who}把 {m} 月遊覽車費用改回未匯款"
                send_line_message_to_user(admin, text)
        except Exception as e:  # noqa: BLE001
            print("bus fee notify failed:", e)
    return {"success": True}, 200


def push_month(month):
    """鎖單後推 LINE 卡片給主管和總校主管（點心綁定的那個 LINE）"""
    import os
    import re

    from services.leave_workflow_service import push_link_card, WEB_APP_URL

    if not re.fullmatch(r"\d{4}-\d{2}", month or ""):
        return {"success": False, "message": "月份不正確"}, 400
    rows = supabase.table("bus_fee_months").select("snapshot, locked").eq("month", month).limit(1).execute().data or []
    if not rows or not rows[0].get("locked"):
        return {"success": False, "message": "這個月還沒鎖單"}, 400
    s = rows[0].get("snapshot") or {}
    m = int(month[5:])
    title = f"【遊覽車請款】{m} 月"
    lines = [
        f"車資合計 ${int(s.get('total') or 0):,}",
        f"計程車費 −${int(s.get('taxi') or 0):,}",
        f"本月請款 ${int(s.get('bill') or 0):,}",
        "",
        "匯款日固定為下個月 15 日",
    ]
    url = f"{WEB_APP_URL}/?page=bus&month={month}"
    admin = os.getenv("ADMIN_LINE_USER_ID")
    boss = supabase.table("line_recipients").select("line_user_id").eq("key", "boss").limit(1).execute().data or []
    boss_id = boss[0].get("line_user_id") if boss else None
    targets = []
    if admin:
        targets.append(("me", admin))
    if boss_id and boss_id != admin:
        targets.append(("boss", boss_id))
    sent, failed = [], []
    for name, uid in targets:
        try:
            push_link_card(uid, title + "\n" + "\n".join(lines), title, lines, "打開遊覽車費用", url)
            sent.append(name)
        except Exception as e:  # noqa: BLE001
            print(f"[BUS] 推播給 {name} 失敗：", e)
            failed.append(name)
    if not sent:
        return {"success": False, "message": "LINE 傳送失敗"}, 500
    return {"success": True, "sent": sent, "failed": failed, "boss_bound": bool(boss_id)}, 200


def autofill_payment_if_due(now):
    """匯款日固定是下個月 15 日：每月 15 日起，已鎖單、還沒有人填過的月份自動記成 15 日匯款，
    LINE 告訴主管和總校主管。總校主管先填了別天、或按過「改回未匯款」的就不動。"""
    import os
    from datetime import date

    from services.leave_workflow_service import push_link_card, WEB_APP_URL
    from services.line_service import send_line_message_to_user

    if now.hour < 9:
        return {"skipped": "too early"}
    today = now.date() if hasattr(now, "date") else date.today()
    rows = supabase.table("bus_fee_months").select("month, snapshot").eq("locked", True).execute().data or []
    if not rows:
        return {"filled": []}
    has_row = {
        r["month"] for r in (
            supabase.table("bus_fee_payments").select("month").in_("month", [r["month"] for r in rows]).execute().data or []
        )
    }
    boss = supabase.table("line_recipients").select("line_user_id").eq("key", "boss").limit(1).execute().data or []
    boss_id = boss[0].get("line_user_id") if boss else None
    admin = os.getenv("ADMIN_LINE_USER_ID")
    filled = []
    for r in rows:
        if r["month"] in has_row:
            continue
        y, m = int(r["month"][:4]), int(r["month"][5:])
        pay_day = date(y + (m == 12), 1 if m == 12 else m + 1, 15)
        if today < pay_day:
            continue
        supabase.table("bus_fee_payments").upsert(
            {"month": r["month"], "paid_on": pay_day.isoformat(), "reported_by": "系統（固定 15 日）",
             "updated_at": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()}
        ).execute()
        filled.append(r["month"])
        bill = int((r.get("snapshot") or {}).get("bill") or 0)
        title = f"{m} 月遊覽車費用已記為 {pay_day.month}/{pay_day.day} 匯款"
        lines = [f"本月請款 ${bill:,}", "", "日期不對請點下方按鈕修改"]
        url = f"{WEB_APP_URL}/?page=bus&month={r['month']}"
        if boss_id:
            try:
                push_link_card(boss_id, title, title, lines, "打開遊覽車費用", url)
            except Exception as e:  # noqa: BLE001
                print("[BUS] 通知總校主管失敗：", e)
        if admin and admin != boss_id:
            try:
                send_line_message_to_user(admin, f"🚌 {title}（本月請款 ${bill:,}），已通知總校主管。")
            except Exception as e:  # noqa: BLE001
                print("[BUS] 通知主管失敗：", e)
    return {"filled": filled}
