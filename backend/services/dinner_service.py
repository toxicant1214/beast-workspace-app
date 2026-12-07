"""
晚餐訂餐：每天 17:00 把各班訂餐彙整推給主管；5 點後加訂即時通知主管。
"""
import os
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from services.teacher_service import supabase
from services.line_service import send_line_message_to_user
from services.task_service import (
    claim_notification_delivery,
    mark_notification_delivery_failed,
    mark_notification_delivery_sent,
)

ADMIN_LINE_USER_ID = os.getenv("ADMIN_LINE_USER_ID")
TAIPEI_TZ = ZoneInfo("Asia/Taipei")
WEEKDAYS = "一二三四五六日"


def given_name(name):
    """名單裡只寫名字：王小明 → 小明；兩個字的名字照寫。"""
    name = "".join((name or "").split()).replace("\u3000", "")
    return name[1:] if len(name) >= 3 else name


def _date_label(day):
    return f"{day.month}/{day.day}（{WEEKDAYS[day.weekday()]}）"


def build_day_summary(day_text):
    day = date.fromisoformat(day_text)
    orders = (
        supabase.table("dinner_orders")
        .select("id, class_id, student_id, teacher_id, is_late, is_other, other_vendor, students ( chinese_name ), teachers ( chinese_name )")
        .eq("order_date", day_text)
        .execute()
    ).data or []
    day_row = (
        supabase.table("dinner_days").select("vendor_name, price").eq("order_date", day_text).limit(1).execute()
    ).data or []
    class_rows = (
        supabase.table("classes")
        .select("id, class_name, start_date, end_date, is_active, course_type")
        .execute()
    ).data or []
    classes = {c["id"]: c.get("class_name") or "" for c in class_rows}
    active_classes = [
        c
        for c in class_rows
        if c.get("course_type") == "AFTER_SCHOOL"
        and c.get("is_active") is not False
        and (not c.get("start_date") or c["start_date"] <= day_text)
        and (not c.get("end_date") or c["end_date"] >= day_text)
    ]
    confirmed = {
        r["class_id"]
        for r in (
            supabase.table("dinner_confirmations").select("class_id").eq("order_date", day_text).execute()
        ).data
        or []
    }
    unconfirmed = sorted(c.get("class_name") or "" for c in active_classes if c["id"] not in confirmed)

    groups = {}
    for o in orders:
        cname = classes.get(o.get("class_id")) or ("老師" if o.get("teacher_id") else "其他")
        if o.get("teacher_id"):
            label = f"{given_name((o.get('teachers') or {}).get('chinese_name'))}老師"
        else:
            label = given_name((o.get("students") or {}).get("chinese_name"))
        if o.get("is_late"):
            label += f"（加訂：{o['other_vendor']}）" if o.get("other_vendor") else "（加訂）"
        elif o.get("is_other"):
            label += f"（另：{o['other_vendor']}）" if o.get("other_vendor") else "（另外點）"
        groups.setdefault(cname, []).append(label)

    lines = [f"🍱 {_date_label(day)} 晚餐｜共 {len(orders)} 份"]
    if day_row and (day_row[0].get("vendor_name") or day_row[0].get("price")):
        vendor = day_row[0].get("vendor_name") or "店家未填"
        price = day_row[0].get("price")
        lines.append(f"店家：{vendor}" + (f"｜{int(price) if float(price).is_integer() else price} 元" if price is not None else ""))
    lines.append("")
    if not orders:
        lines.append("今天沒有人訂晚餐。")
    for cname in sorted(groups):
        names = groups[cname]
        lines.append(f"{cname}：{len(names)}（{'、'.join(names)}）")
    if unconfirmed:
        lines.append("")
        lines.append(f"⚠️ 老師還沒確認：{'、'.join(unconfirmed)}")
    return "\n".join(lines), len(orders)


def send_daily_summary_if_due(now):
    """平日 17:00～17:09 推一次給主管。"""
    if not ADMIN_LINE_USER_ID or now.weekday() >= 5:
        return {"due": False}
    start = datetime.combine(now.date(), time(17, 0), tzinfo=TAIPEI_TZ)
    end = datetime.combine(now.date(), time(17, 10), tzinfo=TAIPEI_TZ)
    if not (start <= now < end):
        return {"due": False}
    delivery = claim_notification_delivery(
        source_type="dinner_summary",
        source_id=now.date().isoformat(),
        recipient_type="admin",
        recipient_line_user_id=ADMIN_LINE_USER_ID,
        reminder_type="daily_1700",
        scheduled_at=start,
    )
    if not delivery:
        return {"due": True, "sent": False}
    try:
        text, count = build_day_summary(now.date().isoformat())
        send_line_message_to_user(ADMIN_LINE_USER_ID, text)
        mark_notification_delivery_sent(delivery["id"])
        try:
            supabase.table("dinner_days").upsert(
                {"order_date": now.date().isoformat(), "summary_sent_at": now.isoformat()},
                on_conflict="order_date",
            ).execute()
        except Exception:  # noqa: BLE001  已結算鎖定時寫不進去，不影響通知
            pass
        return {"due": True, "sent": True, "count": count}
    except Exception as error:  # noqa: BLE001
        mark_notification_delivery_failed(delivery["id"], str(error))
        return {"due": True, "sent": False, "error": str(error)}


def notify_late_orders(order_ids, user):
    """5 點後加訂：通知主管（每筆只通知一次）。"""
    if not ADMIN_LINE_USER_ID or not order_ids:
        return {"success": True, "sent": 0}
    rows = (
        supabase.table("dinner_orders")
        .select("id, order_date, class_id, is_late, late_notified_at, created_by, created_at, students ( chinese_name ), teachers ( chinese_name )")
        .in_("id", list(order_ids)[:50])
        .execute()
    ).data or []
    rows = [
        r
        for r in rows
        if r.get("is_late")
        and not r.get("late_notified_at")
        and (user.get("role") == "admin" or r.get("created_by") == user.get("id"))
    ]
    if not rows:
        return {"success": True, "sent": 0}

    classes = {
        c["id"]: c.get("class_name") or ""
        for c in (supabase.table("classes").select("id, class_name").execute().data or [])
    }
    day = date.fromisoformat(rows[0]["order_date"])
    names = []
    for r in rows:
        if r.get("teachers"):
            who = f"{given_name(r['teachers'].get('chinese_name'))}老師"
        else:
            who = given_name((r.get("students") or {}).get("chinese_name"))
        names.append(f"{classes.get(r.get('class_id'), '')} {who}".strip())
    now = datetime.now(TAIPEI_TZ)
    text = (
        f"⚠️ 晚餐加訂｜{_date_label(day)}\n"
        + "\n".join(names)
        + f"\n\n由 {user.get('chinese_name') or '老師'} 在 {now:%H:%M} 加訂。原本的單已經訂出去了，記得另外訂，並到系統補上店家和價錢。"
    )
    send_line_message_to_user(ADMIN_LINE_USER_ID, text)
    supabase.table("dinner_orders").update({"late_notified_at": now.isoformat()}).in_(
        "id", [r["id"] for r in rows]
    ).execute()
    return {"success": True, "sent": len(rows)}
