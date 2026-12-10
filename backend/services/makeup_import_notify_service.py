"""
美語課表匯入的補課：LINE 通知（由 run_scheduled_jobs.py 每 5 分鐘呼叫）

1. 匯入後：每位安親老師收到一則「美語補課（N 位）」，請他到系統按「皆可補課」或「需要商討」
   （匯入後下一次排程就發，不管幾點）
2. 老師按「需要商討」：立刻通知主管（哪個學生、什麼原因）
3. 老師一直沒回覆：隔天早上 08:30 再提醒一次（只提醒一次）
4. 到「週一 15:00（台灣時間）」還沒回覆 → 自動視同可以補課
"""
import os
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from services.teacher_service import supabase
from services.line_service import send_line_message_to_user
from services.leave_workflow_service import push_link_card, WEB_APP_URL

ADMIN_LINE_USER_ID = os.getenv("ADMIN_LINE_USER_ID")
TAIPEI_TZ = ZoneInfo("Asia/Taipei")
WEEKDAYS = "一二三四五六日"

SELECT = "id, makeup_date, start_time, end_time, notify_teacher_id, confirm_status, confirm_note, students ( chinese_name, english_name ), english_classes ( class_name )"


def _label(row):
    d = datetime.fromisoformat(str(row["makeup_date"]))
    start = str(row.get("start_time") or "")[:5]
    end = str(row.get("end_time") or "")[:5]
    student = row.get("students") or {}
    who = student.get("chinese_name") or student.get("english_name") or "學生"
    en = student.get("english_name") or ""
    cls = (row.get("english_classes") or {}).get("class_name") or ""
    extra = "・".join(x for x in [en, cls] if x)
    return f"{d.month}/{d.day}（{WEEKDAYS[d.weekday()]}）{start}–{end} {who}" + (f"（{extra}）" if extra else "")


def _teachers(ids):
    if not ids:
        return {}
    rows = (
        supabase.table("teachers").select("id, chinese_name, line_user_id, status").in_("id", list(ids)).execute()
    ).data or []
    return {t["id"]: t for t in rows if t.get("status") != "inactive"}


def _group(rows):
    out = {}
    for r in rows:
        out.setdefault(r.get("notify_teacher_id"), []).append(r)
    return out


def _quiet(now):
    return now.time() >= time(21, 30) or now.time() < time(7, 0)


def send_week_notices(now):
    rows = (
        supabase.table("makeup_classes")
        .select(SELECT)
        .not_.is_("import_batch_id", "null")
        .is_("week_notified_at", "null")
        .neq("status", "CANCELLED")
        .gte("makeup_date", now.date().isoformat())
        .order("makeup_date")
        .execute()
    ).data or []
    if not rows:
        return {"sent": 0}
    groups = _group([r for r in rows if r.get("notify_teacher_id")])
    teachers = _teachers(groups.keys())
    sent = 0
    for teacher_id, items in groups.items():
        ids = [r["id"] for r in items]
        # 先標記，避免重複發
        supabase.table("makeup_classes").update({"week_notified_at": now.isoformat()}).in_("id", ids).execute()
        t = teachers.get(teacher_id)
        if not t or not t.get("line_user_id"):
            continue
        lines = [_label(r) for r in items]
        lines.append(" ")
        lines.append("請打開系統首頁，按「皆可補課」或「需要商討」。")
        lines.append("週一下午 3 點前沒回覆，視同可以補課。")
        try:
            push_link_card(
                t["line_user_id"],
                f"美語補課 {len(items)} 位，請確認",
                f"📚 美語補課（{len(items)} 位）",
                lines,
                "確認補課",
                f"{WEB_APP_URL}/",
            )
            sent += 1
        except Exception as error:  # noqa: BLE001
            print("補課週通知失敗：", t.get("chinese_name"), error)
    # 沒有安親老師的也標記，免得每 5 分鐘一直查到
    orphan = [r["id"] for r in rows if not r.get("notify_teacher_id")]
    if orphan:
        supabase.table("makeup_classes").update({"week_notified_at": now.isoformat()}).in_("id", orphan).execute()
    return {"sent": sent}


def notify_discussions(now):
    if not ADMIN_LINE_USER_ID:
        return {"skipped": "no admin"}
    rows = (
        supabase.table("makeup_classes")
        .select(SELECT)
        .eq("confirm_status", "DISCUSS")
        .is_("discuss_notified_at", "null")
        .execute()
    ).data or []
    if not rows:
        return {"sent": 0}
    supabase.table("makeup_classes").update({"discuss_notified_at": now.isoformat()}).in_("id", [r["id"] for r in rows]).execute()
    groups = _group(rows)
    teachers = _teachers(groups.keys())
    parts = ["🗣️ 美語補課需要商討"]
    for teacher_id, items in groups.items():
        name = (teachers.get(teacher_id) or {}).get("chinese_name") or "老師"
        parts.append("")
        parts.append(f"{name}：")
        for r in items:
            parts.append(f"・{_label(r)}")
        reasons = sorted({r.get("confirm_note") for r in items if r.get("confirm_note")})
        for reason in reasons:
            parts.append(f"  原因：{reason}")
    parts.append("")
    parts.append("喬好後請到補課系統修改或取消。")
    try:
        send_line_message_to_user(ADMIN_LINE_USER_ID, "\n".join(parts))
    except Exception as error:  # noqa: BLE001
        print("補課商討通知失敗：", error)
        return {"error": str(error)}
    return {"sent": len(rows)}


def remind_unconfirmed(now):
    start = datetime.combine(now.date(), time(8, 30), tzinfo=TAIPEI_TZ)
    end = datetime.combine(now.date(), time(8, 40), tzinfo=TAIPEI_TZ)
    if not (start <= now < end):
        return {"due": False}
    today_start = datetime.combine(now.date(), time(0, 0), tzinfo=TAIPEI_TZ).isoformat()
    rows = (
        supabase.table("makeup_classes")
        .select(SELECT)
        .not_.is_("import_batch_id", "null")
        .is_("confirm_status", "null")
        .is_("confirm_reminded_at", "null")
        .lt("week_notified_at", today_start)
        .neq("status", "CANCELLED")
        .gte("makeup_date", now.date().isoformat())
        .order("makeup_date")
        .execute()
    ).data or []
    if not rows:
        return {"sent": 0}
    supabase.table("makeup_classes").update({"confirm_reminded_at": now.isoformat()}).in_("id", [r["id"] for r in rows]).execute()
    groups = _group([r for r in rows if r.get("notify_teacher_id")])
    teachers = _teachers(groups.keys())
    sent = 0
    for teacher_id, items in groups.items():
        t = teachers.get(teacher_id)
        if not t or not t.get("line_user_id"):
            continue
        lines = [_label(r) for r in items]
        lines.append(" ")
        lines.append("還沒回覆喔！請到系統首頁按「皆可補課」或「需要商討」。")
        lines.append("週一下午 3 點前沒回覆，視同可以補課。")
        try:
            push_link_card(
                t["line_user_id"],
                "美語補課還沒確認",
                f"⏰ 美語補課還沒確認（{len(items)} 位）",
                lines,
                "確認補課",
                f"{WEB_APP_URL}/",
            )
            sent += 1
        except Exception as error:  # noqa: BLE001
            print("補課確認提醒失敗：", t.get("chinese_name"), error)
    return {"sent": sent}


def last_monday_deadline(now):
    """最近一次已經過去的「週一 15:00」（台灣時間）"""
    monday = now.date() - timedelta(days=now.weekday())
    deadline = datetime.combine(monday, time(15, 0), tzinfo=TAIPEI_TZ)
    if now < deadline:
        deadline -= timedelta(days=7)
    return deadline


def auto_confirm_overdue(now):
    deadline = last_monday_deadline(now)
    rows = (
        supabase.table("makeup_classes")
        .select("id")
        .not_.is_("import_batch_id", "null")
        .is_("confirm_status", "null")
        .lt("week_notified_at", deadline.isoformat())
        .neq("status", "CANCELLED")
        .execute()
    ).data or []
    if not rows:
        return {"auto": 0}
    supabase.table("makeup_classes").update(
        {"confirm_status": "OK", "confirm_note": "逾時未回覆，自動視同可以補課", "confirmed_at": now.isoformat()}
    ).in_("id", [r["id"] for r in rows]).execute()
    return {"auto": len(rows)}


def process_makeup_import_notifications(now):
    result = {}
    for name, fn in (("week", send_week_notices), ("discuss", notify_discussions), ("remind", remind_unconfirmed), ("auto", auto_confirm_overdue)):
        try:
            result[name] = fn(now)
        except Exception as error:  # noqa: BLE001
            result[name] = {"error": str(error)}
    return result
