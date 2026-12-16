"""
安全措施（由 run_scheduled_jobs.py 每 5 分鐘呼叫）

1. 每日備份：每天凌晨 3 點，把整個資料庫匯出成一個壓縮檔，放到 Supabase 私人儲存空間 db-backups，
   保留最近 30 天；失敗會 LINE 通知主管。
2. 異常通知：
   - 同一個人 10 分鐘內刪掉 30 筆以上資料 → LINE 主管（列出刪了哪些表、幾筆）
   - 有人被設成主管 → 立刻 LINE 主管
   刪掉的資料原本長什麼樣子都存在 audit_events，需要時可以救回來（保留 90 天）。
"""
import gzip
import json
import os
from collections import Counter, defaultdict
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from services.teacher_service import supabase
from services.line_service import send_line_message_to_user

ADMIN_LINE_USER_ID = os.getenv("ADMIN_LINE_USER_ID")
TAIPEI_TZ = ZoneInfo("Asia/Taipei")
BUCKET = "db-backups"
KEEP_DAYS = 30
AUDIT_KEEP_DAYS = 90
MASS_DELETE = 30
WINDOW_MINUTES = 10
# 儲存時會「整份刪掉再寫回」的表，刪除不算大量刪除（例：營隊分班按儲存）
REWRITE_ON_SAVE_TABLES = {"camp_class_students"}


def _notify(text):
    if not ADMIN_LINE_USER_ID:
        return
    try:
        send_line_message_to_user(ADMIN_LINE_USER_ID, text)
    except Exception as error:  # noqa: BLE001
        print("安全通知失敗：", error)


def run_daily_backup(now):
    name = f"{now.date().isoformat()}.json.gz"
    storage = supabase.storage.from_(BUCKET)
    try:
        existing = storage.list() or []
    except Exception as error:  # noqa: BLE001
        existing = []
        print("讀取備份清單失敗：", error)
    names = [f.get("name") for f in existing if f.get("name") and f.get("name").endswith(".json.gz")]
    # 凌晨 3 點做；如果一份備份都還沒有，就馬上先做第一份
    if names and now.hour != 3:
        return {"due": False}
    if name in names:
        return {"due": False, "exists": True}
    try:
        dump = supabase.rpc("backup_dump").execute().data
        raw = json.dumps(dump, ensure_ascii=False, default=str).encode("utf-8")
        packed = gzip.compress(raw)
        storage.upload(name, packed, {"content-type": "application/gzip", "upsert": "true"})
    except Exception as error:  # noqa: BLE001
        _notify(f"⚠️ 系統備份失敗（{now.date().isoformat()}）\n{str(error)[:200]}\n明天凌晨會再試一次。")
        return {"error": str(error)}

    # 只留最近 30 天
    cutoff = (now.date() - timedelta(days=KEEP_DAYS)).isoformat()
    old = [n for n in names if n.endswith(".json.gz") and n[:10] < cutoff]
    if old:
        try:
            storage.remove(old)
        except Exception as error:  # noqa: BLE001
            print("刪除舊備份失敗：", error)

    # 操作紀錄只留 90 天
    try:
        supabase.table("audit_events").delete().lt("at", (now - timedelta(days=AUDIT_KEEP_DAYS)).isoformat()).execute()
    except Exception as error:  # noqa: BLE001
        print("清理操作紀錄失敗：", error)

    return {"saved": name, "kb": round(len(packed) / 1024), "removed": len(old)}


def _actor_names(ids):
    ids = [i for i in ids if i]
    if not ids:
        return {}
    rows = supabase.table("teachers").select("auth_user_id, chinese_name").in_("auth_user_id", ids).execute().data or []
    return {r["auth_user_id"]: r["chinese_name"] for r in rows}


def check_security_alerts(now):
    since = (now - timedelta(minutes=WINDOW_MINUTES)).isoformat()
    rows = (
        supabase.table("audit_events")
        .select("id, at, actor, table_name, op, row_id, old_row")
        .eq("alerted", False)
        .gte("at", since)
        .order("at")
        .limit(5000)
        .execute()
    ).data or []
    if not rows:
        return {"alerts": 0}

    alerts = 0
    handled = []

    grants = [r for r in rows if r["op"] == "GRANT_ADMIN"]
    deletes = defaultdict(list)
    for r in rows:
        if r["op"] == "DELETE" and r.get("actor") and r.get("table_name") not in REWRITE_ON_SAVE_TABLES:
            deletes[r["actor"]].append(r)

    names = _actor_names(list({r.get("actor") for r in rows}))

    for g in grants:
        who = (g.get("old_row") or {}).get("chinese_name") or "某位老師"
        by = names.get(g.get("actor")) or ("系統" if not g.get("actor") else "未知帳號")
        _notify(f"🔐 有人被設成主管\n{who} 現在是主管權限（操作者：{by}）\n如果不是你做的，請馬上到老師管理把權限改回來。")
        handled.append(g["id"])
        alerts += 1

    for actor, items in deletes.items():
        if len(items) < MASS_DELETE:
            continue
        counts = Counter(r["table_name"] for r in items)
        lines = "\n".join(f"・{t}：{n} 筆" for t, n in counts.most_common(8))
        who = names.get(actor) or "未知帳號"
        _notify(
            f"⚠️ 大量刪除資料\n{who} 在 {WINDOW_MINUTES} 分鐘內刪了 {len(items)} 筆：\n{lines}\n\n"
            "如果是你自己操作（例如刪除營隊）可以忽略；不是的話跟 Claude 說，刪掉的資料都還救得回來。"
        )
        handled.extend(r["id"] for r in items)
        alerts += 1

    if handled:
        for i in range(0, len(handled), 500):
            supabase.table("audit_events").update({"alerted": True}).in_("id", handled[i : i + 500]).execute()
    return {"alerts": alerts}


def process_security(now):
    result = {}
    for name, fn in (("backup", run_daily_backup), ("alerts", check_security_alerts)):
        try:
            result[name] = fn(now)
        except Exception as error:  # noqa: BLE001
            result[name] = {"error": str(error)}
    return result
