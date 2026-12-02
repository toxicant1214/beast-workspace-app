"""LINE 查點心口味數量：主管／總校主管傳「點心」→ 選日期 → 選點心 → 回覆各口味份數。

人數算法同網頁「月點心表」：在班學生（扣掉當天不進班 ABSENT）＋班級老師點心
－臨時不吃＋數量調整＋美語／班外生；口味依「點心選擇」裡每個人選的。
"""

import os
from datetime import datetime, timedelta

import requests

from handlers.line_common import TAIPEI_TZ
from services.line_service import get_headers
from services.teacher_service import supabase
from services import snack_notify_service

ADMIN_LINE_USER_ID = os.getenv("ADMIN_LINE_USER_ID")

TRIGGER_WORDS = {"點心", "點心口味", "訂點心", "點心數量"}
WEEKDAY_TEXT = ["一", "二", "三", "四", "五", "六", "日"]
WEEKDAY_KEYS = ["monday", "tuesday", "wednesday", "thursday", "friday"]


# ---------------------------------------------------------
# 身分
# ---------------------------------------------------------

def can_use(line_user_id):
    if not line_user_id:
        return False
    if ADMIN_LINE_USER_ID and line_user_id == ADMIN_LINE_USER_ID:
        return True
    boss = snack_notify_service.get_boss_recipient() or {}
    return bool(boss.get("line_user_id")) and boss.get("line_user_id") == line_user_id


# ---------------------------------------------------------
# LINE 回覆
# ---------------------------------------------------------

def _reply(reply_token, messages):
    response = requests.post(
        "https://api.line.me/v2/bot/message/reply",
        headers=get_headers(),
        json={"replyToken": reply_token, "messages": messages},
        timeout=15,
    )
    print("LINE snack reply:", response.status_code, response.text[:200])
    response.raise_for_status()


def _today():
    return datetime.now(TAIPEI_TZ).date()


def _next_school_day(day):
    day = day + timedelta(days=1)
    while day.weekday() >= 5:
        day += timedelta(days=1)
    return day


def _date_label(date_text):
    day = datetime.strptime(date_text, "%Y-%m-%d").date()
    return f"{day.month}/{day.day}（{WEEKDAY_TEXT[day.weekday()]}）"


def reply_date_picker(reply_token):
    today = _today()
    next_day = _next_school_day(today).isoformat()

    _reply(reply_token, [
        {
            "type": "template",
            "altText": "要查哪一天的點心？",
            "template": {
                "type": "buttons",
                "text": "🥐 要查哪一天的點心口味？",
                "actions": [
                    {
                        "type": "postback",
                        "label": f"下一個上課日 {_date_label(next_day)}",
                        "data": f"action=snack_date&date={next_day}",
                        "displayText": f"查 {_date_label(next_day)} 的點心",
                    },
                    {
                        "type": "datetimepicker",
                        "label": "選其他日期",
                        "data": "action=snack_date",
                        "mode": "date",
                        "initial": next_day,
                        "min": today.isoformat(),
                    },
                ],
            },
        }
    ])


def _semester_for(date_text):
    rows = (
        supabase.table("calendar_semesters")
        .select("id, start_date, end_date")
        .lte("start_date", date_text)
        .gte("end_date", date_text)
        .limit(1)
        .execute()
    ).data or []
    return rows[0] if rows else None


def _active_items(semester_id):
    rows = (
        supabase.table("snack_items")
        .select("id, name, requires_option, is_active, sort_order, semester_id")
        .eq("is_active", True)
        .order("sort_order")
        .execute()
    ).data or []
    # 品項可能綁學期，也可能是共用（semester_id 為空）
    return [row for row in rows if not row.get("semester_id") or row.get("semester_id") == semester_id]


def reply_item_choices(reply_token, date_text):
    day = datetime.strptime(date_text, "%Y-%m-%d").date()
    if day.weekday() >= 5:
        _reply(reply_token, [{"type": "text", "text": f"{_date_label(date_text)} 是週末，沒有點心。請重新傳「點心」選日期。"}])
        return

    semester = _semester_for(date_text)
    if not semester:
        _reply(reply_token, [{"type": "text", "text": f"{_date_label(date_text)} 不在任何學期內。"}])
        return

    items = _active_items(semester["id"])[:13]
    if not items:
        _reply(reply_token, [{"type": "text", "text": "點心設定裡還沒有啟用的品項。"}])
        return

    _reply(reply_token, [
        {
            "type": "text",
            "text": f"📅 {_date_label(date_text)}\n要訂哪一種點心？",
            "quickReply": {
                "items": [
                    {
                        "type": "action",
                        "action": {
                            "type": "postback",
                            "label": item["name"][:20],
                            "data": f"action=snack_item&date={date_text}&item={item['id']}",
                            "displayText": item["name"],
                        },
                    }
                    for item in items
                ]
            },
        }
    ])


# ---------------------------------------------------------
# 計算
# ---------------------------------------------------------

def _pickup_status(student_id, date_text, weekly_rules, date_exceptions):
    exception = next(
        (
            row for row in date_exceptions
            if row.get("student_id") == student_id and row.get("is_active") is not False
        ),
        None,
    )
    if exception:
        return exception.get("attendance_status") or (
            "NORMAL" if exception.get("should_pickup") else "LEGACY_NO_PICKUP"
        )

    weekday = datetime.strptime(date_text, "%Y-%m-%d").date().weekday()
    if weekday >= 5:
        return "WEEKEND"

    rule = next(
        (
            row for row in weekly_rules
            if row.get("student_id") == student_id and row.get("is_active") is not False
        ),
        None,
    )
    if not rule:
        return "NORMAL"

    key = WEEKDAY_KEYS[weekday]
    return rule.get(f"{key}_status") or ("NORMAL" if rule.get(f"{key}_pickup") else "LEGACY_NO_PICKUP")


def _member_active(row, date_text):
    joined = row.get("joined_at")
    if not joined or joined > date_text:
        return False
    left = row.get("left_at")
    return not (left and left < date_text)


def compute_item_counts(date_text, item_id):
    semester = _semester_for(date_text)
    if not semester:
        return None
    semester_id = semester["id"]

    item = (
        supabase.table("snack_items").select("id, name, requires_option").eq("id", item_id).limit(1).execute()
    ).data
    if not item:
        return None
    item = item[0]

    options = (
        supabase.table("snack_item_options")
        .select("id, name, is_active, sort_order")
        .eq("snack_item_id", item_id)
        .order("sort_order")
        .execute()
    ).data or []

    overrides = (
        supabase.table("calendar_day_overrides")
        .select("override_type, title")
        .eq("semester_id", semester_id)
        .eq("override_date", date_text)
        .execute()
    ).data or []
    closed = next(
        (row for row in overrides if row.get("override_type") in ("HOLIDAY", "CLASSROOM_CLOSED")),
        None,
    )
    if closed:
        return {"item": item, "closed": closed.get("title") or "放假"}

    classes = [
        row for row in (
            supabase.table("classes")
            .select("id, start_date, end_date")
            .eq("course_type", "AFTER_SCHOOL")
            .execute()
        ).data or []
        if (not row.get("start_date") or row["start_date"] <= date_text)
        and (not row.get("end_date") or row["end_date"] >= date_text)
    ]
    class_ids = [row["id"] for row in classes]

    memberships = []
    if class_ids:
        memberships = (
            supabase.table("class_students")
            .select("class_id, student_id, joined_at, left_at")
            .in_("class_id", class_ids)
            .lte("joined_at", date_text)
            .execute()
        ).data or []

    weekly_rules = (
        supabase.table("pickup_student_weekly_rules").select("*").eq("is_active", True).execute()
    ).data or []
    date_exceptions = (
        supabase.table("pickup_student_date_exceptions")
        .select("*")
        .eq("is_active", True)
        .eq("pickup_date", date_text)
        .execute()
    ).data or []
    class_settings = (
        supabase.table("snack_class_settings")
        .select("class_id, teacher_eats_snack")
        .eq("semester_id", semester_id)
        .execute()
    ).data or []
    excluded = {
        row["subject_id"]
        for row in (
            supabase.table("snack_daily_exceptions")
            .select("subject_id, exclude_from_snack")
            .eq("semester_id", semester_id)
            .eq("subject_type", "STUDENT")
            .eq("service_date", date_text)
            .execute()
        ).data or []
        if row.get("exclude_from_snack") is True
    }
    adjustments = (
        supabase.table("snack_daily_adjustments")
        .select("class_id, quantity_delta")
        .eq("semester_id", semester_id)
        .eq("service_date", date_text)
        .execute()
    ).data or []
    external_count = len(
        (
            supabase.table("snack_external_orders")
            .select("id")
            .eq("semester_id", semester_id)
            .eq("service_date", date_text)
            .execute()
        ).data or []
    )
    student_choices = (
        supabase.table("snack_student_choices")
        .select("student_id, snack_item_option_id, quantity")
        .eq("semester_id", semester_id)
        .eq("snack_item_id", item_id)
        .execute()
    ).data or []
    teacher_choices = (
        supabase.table("snack_teacher_choices")
        .select("class_id, snack_item_option_id, quantity")
        .eq("semester_id", semester_id)
        .eq("snack_item_id", item_id)
        .execute()
    ).data or []

    choice_by_student = {row["student_id"]: row for row in student_choices}
    option_counts = {}
    unselected = 0
    eaters = 0

    def add_choice(choice):
        nonlocal unselected
        if item.get("requires_option"):
            option_id = (choice or {}).get("snack_item_option_id")
            if option_id:
                option_counts[option_id] = option_counts.get(option_id, 0) + 1
            else:
                unselected += 1
        else:
            quantity = max(0, int((choice or {}).get("quantity") or 0))
            if quantity > 0:
                option_counts["__qty__"] = option_counts.get("__qty__", 0) + quantity
            else:
                unselected += 1

    excluded_total = 0
    adjustment_total = 0

    for class_id in class_ids:
        active = set()
        present = set()
        for row in memberships:
            if row["class_id"] != class_id or not _member_active(row, date_text):
                continue
            active.add(row["student_id"])
            if _pickup_status(row["student_id"], date_text, weekly_rules, date_exceptions) == "ABSENT":
                continue
            present.add(row["student_id"])

        for student_id in present:
            if student_id in excluded:
                continue
            eaters += 1
            add_choice(choice_by_student.get(student_id))

        # 與月點心表一致：臨時不吃以「在班名單」計
        excluded_total += len([sid for sid in active if sid in excluded]) - len(
            [sid for sid in present if sid in excluded]
        )

        if any(s["class_id"] == class_id and s.get("teacher_eats_snack") for s in class_settings):
            eaters += 1
            add_choice(next((c for c in teacher_choices if c["class_id"] == class_id), None))

        adjustment_total += sum(
            int(a.get("quantity_delta") or 0) for a in adjustments if a["class_id"] == class_id
        )

    total = eaters - excluded_total + adjustment_total + external_count

    lines = []
    if item.get("requires_option"):
        for option in options:
            count = option_counts.get(option["id"], 0)
            if count or option.get("is_active"):
                lines.append((option["name"], count))
    else:
        lines.append(("選擇的數量合計", option_counts.get("__qty__", 0)))

    return {
        "item": item,
        "closed": "",
        "lines": lines,
        "unselected": unselected,
        "external": external_count,
        "adjustment": adjustment_total - excluded_total,
        "total": total,
    }


def reply_item_counts(reply_token, date_text, item_id):
    result = compute_item_counts(date_text, item_id)
    if not result:
        _reply(reply_token, [{"type": "text", "text": "找不到這個日期或品項，請重新傳「點心」。"}])
        return

    name = result["item"]["name"]
    if result.get("closed"):
        _reply(reply_token, [{"type": "text", "text": f"{_date_label(date_text)} {result['closed']}，沒有點心。"}])
        return

    text_lines = [f"🥐 {_date_label(date_text)} {name}", ""]
    for label, count in result["lines"]:
        text_lines.append(f"{label}　{count}")
    if result["unselected"]:
        text_lines.append(f"沒選口味　{result['unselected']}")
    if result["external"]:
        text_lines.append(f"美語／班外生（未選口味）　{result['external']}")
    if result["adjustment"]:
        sign = "+" if result["adjustment"] > 0 else ""
        text_lines.append(f"其他調整　{sign}{result['adjustment']}")
    text_lines += ["──────", f"共 {result['total']} 份", "", "＊依目前登記的請假與不進班計算，之後有異動請再查一次。"]

    _reply(reply_token, [{"type": "text", "text": "\n".join(text_lines)}])
