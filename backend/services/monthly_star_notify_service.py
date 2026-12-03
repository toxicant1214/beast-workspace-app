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
    submitted = {
        row["class_id"]
        for row in (
            supabase.table("monthly_star_entries").select("class_id").eq("month", month).execute()
        ).data
        or []
    }
    return classes, submitted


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


def process_monthly_star_notifications(now, reminder_window_start=None):
    """
    now：台灣時間。
    reminder_window_start：老師每日摘要時段的開始時間（有值才發截止提醒）。
    """
    result = {"reminders": 0, "all_done": False}
    today = now.date()
    month, start, end = _month_info(today)

    try:
        classes, submitted = _status(month, start, end)
    except Exception as error:  # noqa: BLE001
        print("讀取每月一星狀態失敗：", error)
        return result
    if not classes:
        return result

    month_label = f"{today.month} 月"

    # 1) 全部交齊 → 通知主管（每月一次）
    if ADMIN_LINE_USER_ID and all(c["id"] in submitted for c in classes):
        result["all_done"] = _send_once(
            "monthly_star",
            month,
            "admin",
            ADMIN_LINE_USER_ID,
            "all_submitted",
            _midnight(date(today.year, today.month, 1)),
            lambda: push_link_card(
                ADMIN_LINE_USER_ID,
                f"{month_label}每月一星全部交齊了",
                f"⭐ {month_label}每月一星全部交齊",
                [f"{len(classes)} 個班都已上傳，可以下載列印了。"],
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
