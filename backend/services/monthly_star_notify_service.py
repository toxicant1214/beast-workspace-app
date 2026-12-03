"""
每月一星：截止前提醒還沒交的班級老師；全部交齊時通知主管。
由 run_scheduled_jobs.py 定時呼叫。
"""
import os
from calendar import monthrange
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from services.teacher_service import supabase
from services.leave_workflow_service import push_link_card, WEB_APP_URL
from services.task_service import (
    claim_notification_delivery,
    mark_notification_delivery_failed,
    mark_notification_delivery_sent,
)

ADMIN_LINE_USER_ID = os.getenv("ADMIN_LINE_USER_ID")
STAR_URL = f"{WEB_APP_URL}/?page=star"
TAIPEI_TZ = ZoneInfo("Asia/Taipei")


def _midnight(day):
    # 去重用的固定時間：同一則通知每次排程都用同一個值，才不會重複發
    return datetime.combine(day, time(0, 0), tzinfo=TAIPEI_TZ)


def _month_info(today):
    month = f"{today.year}-{today.month:02d}"
    last = monthrange(today.year, today.month)[1]
    return month, f"{month}-01", f"{month}-{last:02d}"


def _deadline(start, end):
    rows = (
        supabase.table("calendar_school_events")
        .select("start_date, end_date, title")
        .ilike("title", "%每月一星%")
        .gte("start_date", start)
        .lte("start_date", end)
        .order("start_date")
        .execute()
    ).data or []
    if not rows:
        return None
    # 同月可能有「每月一星填寫」和「慶生與每月一星頒獎」，以「填寫」為截止日
    rows = [r for r in rows if "頒獎" not in (r.get("title") or "")]
    if not rows:
        return None
    pick = next((r for r in rows if "填寫" in (r.get("title") or "")), rows[0])
    text = pick.get("end_date") or pick.get("start_date")
    try:
        return date.fromisoformat(str(text)[:10])
    except ValueError:
        return None


def _status(month, start, end):
    classes = [
        c
        for c in (
            supabase.table("classes")
            .select("id, class_name, start_date, end_date, is_active")
            .eq("course_type", "AFTER_SCHOOL")
            .execute()
        ).data
        or []
        if c.get("is_active") is not False
        and (not c.get("start_date") or c["start_date"] <= end)
        and (not c.get("end_date") or c["end_date"] >= start)
    ]
    entries = (
        supabase.table("monthly_star_entries")
        .select("id, class_id, review_status, reviewed_at")
        .eq("month", month)
        .execute()
    ).data or []
    # 「待修改」不算已交
    submitted = {e["class_id"] for e in entries if e.get("review_status") != "needs_revision"}
    return classes, submitted, entries


def _teachers_by_class(class_ids):
    if not class_ids:
        return {}
    links = (
        supabase.table("class_teachers").select("class_id, teacher_id").in_("class_id", class_ids).execute()
    ).data or []
    teacher_ids = list({l["teacher_id"] for l in links})
    teachers = {}
    if teacher_ids:
        for t in (
            supabase.table("teachers")
            .select("id, chinese_name, line_user_id, status")
            .in_("id", teacher_ids)
            .execute()
        ).data or []:
            if t.get("line_user_id") and t.get("status") != "inactive":
                teachers[t["id"]] = t
    result = {}
    for l in links:
        t = teachers.get(l["teacher_id"])
        if t:
            result.setdefault(l["class_id"], []).append(t)
    return result


def _send_once(source_type, source_id, recipient_type, line_id, reminder_type, scheduled_at, send):
    delivery = claim_notification_delivery(
        source_type=source_type,
        source_id=source_id,
        recipient_type=recipient_type,
        recipient_line_user_id=line_id,
        reminder_type=reminder_type,
        scheduled_at=scheduled_at,
    )
    if not delivery:
        return False
    try:
        send()
        mark_notification_delivery_sent(delivery["id"])
        return True
    except Exception as error:  # noqa: BLE001
        mark_notification_delivery_failed(delivery["id"], str(error))
        print("每月一星通知失敗：", error)
        return False


def _already_sent(source_type, source_id, reminder_type):
    rows = (
        supabase.table("notification_delivery_logs")
        .select("id")
        .eq("source_type", source_type)
        .eq("source_id", source_id)
        .eq("reminder_type", reminder_type)
        .eq("status", "sent")
        .limit(1)
        .execute()
    ).data or []
    return bool(rows)


def request_revision(entry_id, note, admin_name=""):
    """主管請老師修改：改狀態＋ LINE 通知那班老師。"""
    note = (note or "").strip()
    if not entry_id or not note:
        return {"success": False, "message": "缺少修改說明"}
    rows = (
        supabase.table("monthly_star_entries")
        .select("id, month, class_id, student_name")
        .eq("id", entry_id)
        .limit(1)
        .execute()
    ).data or []
    if not rows:
        return {"success": False, "message": "找不到這筆每月一星"}
    entry = rows[0]
    now_iso = datetime.now(TAIPEI_TZ).isoformat()
    supabase.table("monthly_star_entries").update(
        {"review_status": "needs_revision", "review_note": note, "reviewed_at": now_iso}
    ).eq("id", entry_id).execute()

    class_rows = (
        supabase.table("classes").select("class_name").eq("id", entry["class_id"]).limit(1).execute()
    ).data or []
    class_name = (class_rows[0].get("class_name") if class_rows else "") or "你的班"
    month = entry["month"]
    month_label = f"{int(month.split('-')[1])} 月"

    sent = 0
    failed = []
    for t in _teachers_by_class([entry["class_id"]]).get(entry["class_id"], []):
        try:
            push_link_card(
                t["line_user_id"],
                f"每月一星需要修改：{class_name}",
                "⭐ 每月一星需要修改",
                [
                    f"{month_label}｜{class_name}｜{entry.get('student_name') or ''}",
                    f"主管說：{note}",
                    "改好後按「送出」就完成了。",
                ],
                "打開每月一星",
                STAR_URL,
            )
            sent += 1
        except Exception as error:  # noqa: BLE001
            failed.append(t.get("chinese_name") or "")
            print("每月一星修改通知失敗：", error)

    message = f"已通知 {sent} 位老師" if sent else "已標成待修改，但這班沒有綁定 LINE 的老師"
    if failed:
        message += f"（{'、'.join(failed)} 傳送失敗）"
    return {"success": True, "sent": sent, "message": message}


def process_monthly_star_notifications(now, reminder_window_start=None):
    """
    now：台灣時間。
    reminder_window_start：老師每日摘要時段的開始時間（有值才發截止提醒）。
    """
    result = {"reminders": 0, "all_done": False}
    today = now.date()
    month, start, end = _month_info(today)

    try:
        classes, submitted, entries = _status(month, start, end)
    except Exception as error:  # noqa: BLE001
        print("讀取每月一星狀態失敗：", error)
        return result
    if not classes:
        return result

    month_label = f"{today.month} 月"

    # 1) 全部交齊（而且沒有待修改）→ 通知主管
    #    第一次交齊通知一次；之後每一輪「請老師修改」全部改好，再通知一次
    if ADMIN_LINE_USER_ID and all(c["id"] in submitted for c in classes):
        class_name_by_id = {c["id"]: c.get("class_name") or "" for c in classes}
        reviewed = [e for e in entries if e.get("reviewed_at")]
        first_done_sent = _already_sent("monthly_star", month, "all_submitted")
        if not first_done_sent or not reviewed:
            source_id, title, lines = (
                month,
                f"⭐ {month_label}每月一星全部交齊",
                [f"{len(classes)} 個班都已上傳，可以下載列印了。"],
            )
        else:
            latest = max(str(e["reviewed_at"]) for e in reviewed)
            revised_names = [
                class_name_by_id.get(e["class_id"], "")
                for e in entries
                if e.get("review_status") == "revised"
            ]
            source_id, title, lines = (
                f"{month}:revised:{latest}",
                f"⭐ {month_label}每月一星：要修改的都改好了",
                [
                    f"{'、'.join([n for n in revised_names if n]) or '退回的班級'} 已修改完成。",
                    "全部班級都交齊了，可以下載列印。",
                ],
            )
        result["all_done"] = _send_once(
            "monthly_star",
            source_id,
            "admin",
            ADMIN_LINE_USER_ID,
            "all_submitted",
            _midnight(date(today.year, today.month, 1)),
            lambda: push_link_card(
                ADMIN_LINE_USER_ID,
                title,
                title,
                lines,
                "打開每月一星",
                STAR_URL,
            ),
        )
        return result

    # 2) 截止前提醒還沒交的班（截止前 1～2 天一次、截止當天一次）
    if not reminder_window_start:
        return result
    deadline = _deadline(start, end)
    if not deadline:
        return result
    days_left = (deadline - today).days
    if days_left in (1, 2):
        reminder_type, when = "before_deadline", "快到了"
    elif days_left == 0:
        reminder_type, when = "deadline_day", "就是今天"
    else:
        return result

    missing = [c for c in classes if c["id"] not in submitted]
    by_class = _teachers_by_class([c["id"] for c in missing])
    deadline_text = f"{deadline.month}/{deadline.day}"

    for c in missing:
        for t in by_class.get(c["id"], []):
            line_id = t["line_user_id"]
            class_name = c.get("class_name") or "你的班"
            if _send_once(
                "monthly_star",
                f"{month}:{c['id']}",
                "teacher",
                line_id,
                reminder_type,
                _midnight(deadline),
                lambda line_id=line_id, class_name=class_name: push_link_card(
                    line_id,
                    f"每月一星提醒：{class_name}還沒交",
                    "⭐ 每月一星提醒",
                    [
                        f"{month_label}的每月一星截止日{when}（{deadline_text}）。",
                        f"{class_name} 還沒上傳，記得選一位孩子、放照片、寫評語喔！",
                    ],
                    "打開每月一星",
                    STAR_URL,
                ),
            ):
                result["reminders"] += 1
    return result
