"""
晚餐訂餐：每天 17:00 把各班訂餐彙整推給主管；5 點後加訂即時通知主管。
"""
import os
from datetime import date, datetime, time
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


def given_name(name):
    """名單裡只寫名字：王小明 → 小明；兩個字的名字照寫。"""
    name = "".join((name or "").split()).replace("\u3000", "")
    return name[1:] if len(name) >= 3 else name


def _date_label(day):
    return f"{day.month}/{day.day}（{WEEKDAYS[day.weekday()]}）"


def _day_closed(day_text):
    rows = (
        supabase.table("calendar_day_overrides")
        .select("override_type")
        .eq("override_date", day_text)
        .execute()
    ).data or []
    return any(r.get("override_type") in ("HOLIDAY", "CLASSROOM_CLOSED") for r in rows)


def _unconfirmed_classes(day_text):
    classes = [
        c
        for c in (
            supabase.table("classes")
            .select("id, class_name, start_date, end_date, is_active, course_type")
            .eq("course_type", "AFTER_SCHOOL")
            .execute()
        ).data
        or []
        if c.get("is_active") is not False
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
    return [c for c in classes if c["id"] not in confirmed]


def remind_unconfirmed_teachers(day_text, scheduled_at):
    """還沒確認送出的班：LINE 提醒那班的老師（主管已鎖單就不提醒）。回傳提醒到的老師名字。"""
    day_row = (
        supabase.table("dinner_days").select("locked_at").eq("order_date", day_text).limit(1).execute()
    ).data or []
    if day_row and day_row[0].get("locked_at"):
        return []
    pending = _unconfirmed_classes(day_text)
    if not pending:
        return []
    links = (
        supabase.table("class_teachers").select("class_id, teacher_id").in_("class_id", [c["id"] for c in pending]).execute()
    ).data or []
    teacher_ids = list({l["teacher_id"] for l in links})
    teachers = {}
    if teacher_ids:
        for t in (
            supabase.table("teachers").select("id, chinese_name, line_user_id, status").in_("id", teacher_ids).execute()
        ).data or []:
            if t.get("line_user_id") and t.get("status") != "inactive":
                teachers[t["id"]] = t
    day = date.fromisoformat(day_text)
    reminded = []
    for c in pending:
        for l in [x for x in links if x["class_id"] == c["id"]]:
            t = teachers.get(l["teacher_id"])
            if not t:
                continue
            delivery = claim_notification_delivery(
                source_type="dinner_remind",
                source_id=f"{day_text}:{c['id']}",
                recipient_type="teacher",
                recipient_line_user_id=t["line_user_id"],
                reminder_type="unconfirmed_1700",
                scheduled_at=scheduled_at,
            )
            if not delivery:
                continue
            try:
                push_link_card(
                    t["line_user_id"],
                    f"晚餐訂餐提醒：{c.get('class_name')}還沒確認送出",
                    "⚠️ 晚餐訂餐提醒",
                    [
                        f"{_date_label(day)}｜{c.get('class_name')} 今天還沒確認送出。",
                        "請打開系統點完後按「確認送出」，沒有人訂也要按喔！",
                    ],
                    "打開晚餐訂餐",
                    f"{WEB_APP_URL}/?page=dinner",
                )
                mark_notification_delivery_sent(delivery["id"])
                reminded.append(t.get("chinese_name") or "")
            except Exception as error:  # noqa: BLE001
                mark_notification_delivery_failed(delivery["id"], str(error))
    return sorted(set(n for n in reminded if n))


def build_day_summary(day_text, reminded=None):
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
        if reminded:
            lines.append(f"已 LINE 提醒：{'、'.join(reminded)}")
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
        day_text = now.date().isoformat()
        if _day_closed(day_text):
            mark_notification_delivery_sent(delivery["id"])
            return {"due": True, "sent": False, "closed": True}
        try:
            reminded = remind_unconfirmed_teachers(day_text, start)
        except Exception as error:  # noqa: BLE001
            print("晚餐提醒老師失敗：", error)
            reminded = []
        text, count = build_day_summary(day_text, reminded)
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
