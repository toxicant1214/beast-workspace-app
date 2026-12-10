"""
美語課表匯入的補課：LINE 通知（由 run_scheduled_jobs.py 每 5 分鐘呼叫）

1. 匯入後：每位安親老師收到一則「美語補課（N 位）」，請他到系統按「皆可補課」或「需要商討」
   （匯入後下一次排程就發，不管幾點）
2. 老師按「需要商討」：立刻通知主管（哪個學生、什麼原因）
3. 老師一直沒回覆：隔天早上 08:30 再提醒一次（只提醒一次）
4. 到「週一 15:00（台灣時間）」還沒回覆 → 自動視同可以補課
5. 一批匯入的補課全部有結果（老師都回覆，或週一 15:00 自動視同）→ LINE 主管一則總結
"""
import os
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from services.teacher_service import supabase
from services.line_service import send_line_message_to_user
from services.leave_workflow_service import push_link_card, WEB_APP_URL
from services.task_service import (
    claim_notification_delivery,
    mark_notification_delivery_failed,
    mark_notification_delivery_sent,
)

ADMIN_LINE_USER_ID = os.getenv("ADMIN_LINE_USER_ID")
TAIPEI_TZ = ZoneInfo("Asia/Taipei")
WEEKDAYS = "一二三四五六日"

SELECT = "id, import_batch_id, week_notified_at, makeup_date, start_time, end_time, notify_teacher_id, confirm_status, confirm_note, students ( chinese_name, english_name ), english_classes ( class_name )"


def _label(row):
    d = datetime.fromisoformat(str(row["makeup_date"]))
    start = str(row.get("start_time") or "")[:5]
    end = str(row.get("end_time") or "")[:5]
    student = row.get("students") or {}
    who = student.get("chinese_name") or student.get("english_name") or "學生"
    return f"{d.month}/{d.day}（{WEEKDAYS[d.weekday()]}）{start}–{end} {who}"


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
        {"confirm_status": "OK", "confirm_note": AUTO_NOTE, "confirmed_at": now.isoformat()}
    ).in_("id", [r["id"] for r in rows]).execute()
    return {"auto": len(rows)}


AUTO_NOTE = "逾時未回覆，自動視同可以補課"


def send_batch_summaries(now):
    if not ADMIN_LINE_USER_ID:
        return {"skipped": "no admin"}
    since = (now - timedelta(days=21)).isoformat()
    rows = (
        supabase.table("makeup_classes")
        .select(SELECT)
        .not_.is_("import_batch_id", "null")
        .neq("status", "CANCELLED")
        .gte("created_at", since)
        .order("makeup_date")
        .execute()
    ).data or []
    batches = {}
    for r in rows:
        batches.setdefault(r["import_batch_id"], []).append(r)
    sent = 0
    for batch_id, items in batches.items():
        if any(not r.get("week_notified_at") for r in items):
            continue
        if any(not r.get("confirm_status") for r in items):
            continue
        delivery = claim_notification_delivery(
            source_type="makeup_batch",
            source_id=batch_id,
            recipient_type="admin",
            recipient_line_user_id=ADMIN_LINE_USER_ID,
            reminder_type="all_replied",
            scheduled_at=datetime.fromisoformat(str(items[0]["week_notified_at"]).replace("Z", "+00:00")),
        )
        if not delivery:
            continue
        groups = _group(items)
        teachers = _teachers(groups.keys())
        has_auto = any(r.get("confirm_note") == AUTO_NOTE for r in items)
        discuss = [r for r in items if r.get("confirm_status") == "DISCUSS"]
        head = "📚 美語補課：週一 3 點截止總結" if has_auto else "📚 美語補課：老師全部回覆完畢"
        parts = [head, f"共 {len(items)} 位" + (f"，其中 {len(discuss)} 位需要商討" if discuss else "，全部可以補課"), ""]
        for teacher_id, its in groups.items():
            name = (teachers.get(teacher_id) or {}).get("chinese_name") or "老師"
            ok = [r for r in its if r.get("confirm_status") == "OK" and r.get("confirm_note") != AUTO_NOTE]
            auto = [r for r in its if r.get("confirm_note") == AUTO_NOTE]
            dis = [r for r in its if r.get("confirm_status") == "DISCUSS"]
            bits = []
            if ok:
                bits.append(f"✅ {len(ok)}")
            if auto:
                bits.append(f"⏰ 自動視同 {len(auto)}")
            if dis:
                bits.append(f"🗣️ 商討 {len(dis)}")
            parts.append(f"{name}：{'、'.join(bits)}")
            for r in dis:
                parts.append(f"  ・{_label(r)}：{r.get('confirm_note') or '沒寫原因'}")
        try:
            send_line_message_to_user(ADMIN_LINE_USER_ID, "\n".join(parts))
            mark_notification_delivery_sent(delivery["id"])
            sent += 1
        except Exception as error:  # noqa: BLE001
            mark_notification_delivery_failed(delivery["id"], str(error))
    return {"sent": sent}


def process_makeup_import_notifications(now):
    result = {}
    for name, fn in (("week", send_week_notices), ("discuss", notify_discussions), ("remind", remind_unconfirmed), ("auto", auto_confirm_overdue), ("summary", send_batch_summaries)):
        try:
            result[name] = fn(now)
        except Exception as error:  # noqa: BLE001
            result[name] = {"error": str(error)}
    return result
