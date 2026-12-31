"""
晚餐訂餐：全部班級確認後自動鎖單並推完整版給主管；17:00 未到齊提醒老師並告訴主管漏哪幾班；鎖單後加訂即時通知主管。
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
        .select("id, class_id, student_id, teacher_id, extra_diner_id, is_late, is_other, other_vendor, students ( chinese_name ), teachers ( chinese_name ), dinner_extra_diners ( name )")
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
        elif o.get("extra_diner_id"):
            label = given_name((o.get("dinner_extra_diners") or {}).get("name"))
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


def _claim_admin(day_text, reminder_type, scheduled_at):
    return claim_notification_delivery(
        source_type="dinner_summary",
        source_id=day_text,
        recipient_type="admin",
        recipient_line_user_id=ADMIN_LINE_USER_ID,
        reminder_type=reminder_type,
        scheduled_at=scheduled_at,
    )


def _has_active_classes(day_text):
    rows = (
        supabase.table("classes")
        .select("id, start_date, end_date, is_active, course_type")
        .eq("course_type", "AFTER_SCHOOL")
        .execute()
    ).data or []
    return any(
        c.get("is_active") is not False
        and (not c.get("start_date") or c["start_date"] <= day_text)
        and (not c.get("end_date") or c["end_date"] >= day_text)
        for c in rows
    )


def send_daily_summary_if_due(now):
    """
    平日每次排程（每 5 分鐘）檢查當天晚餐：
    - 全部班級都確認送出（或主管已手動鎖單）→ 自動鎖單，推「完整版」給主管（只推一次，17:00 前也會推）
    - 到 17:00 還有班沒確認 → LINE 提醒那班老師，並推「還沒確認的班」給主管（只推一次）
      之後最後一班補確認 → 自動鎖單並推完整版
    """
    if not ADMIN_LINE_USER_ID or now.weekday() >= 5:
        return {"due": False}
    day_text = now.date().isoformat()
    anchor = datetime.combine(now.date(), time(17, 0), tzinfo=TAIPEI_TZ)
    if _day_closed(day_text) or not _has_active_classes(day_text):
        return {"due": False, "closed": True}

    day_row = (
        supabase.table("dinner_days").select("locked_at").eq("order_date", day_text).limit(1).execute()
    ).data or []
    locked = bool(day_row and day_row[0].get("locked_at"))
    pending = _unconfirmed_classes(day_text)
    result = {"due": True, "pending": [c.get("class_name") for c in pending], "locked": locked}

    # 1) 全部確認（或主管已鎖單）→ 自動鎖單＋完整版
    if not pending or locked:
        delivery = _claim_admin(day_text, "complete", anchor)
        if not delivery:
            return {**result, "sent": False}
        try:
            if not locked:
                supabase.table("dinner_days").upsert(
                    {"order_date": day_text, "locked_at": now.isoformat()},
                    on_conflict="order_date",
                ).execute()
            text, count = build_day_summary(day_text)
            head = "✅ 全部班級都確認了，系統已自動鎖單。\n\n" if not locked else ""
            send_line_message_to_user(ADMIN_LINE_USER_ID, head + text)
            mark_notification_delivery_sent(delivery["id"])
            try:
                supabase.table("dinner_days").upsert(
                    {"order_date": day_text, "summary_sent_at": now.isoformat()},
                    on_conflict="order_date",
                ).execute()
            except Exception:  # noqa: BLE001  已結算鎖定時寫不進去，不影響通知
                pass
            return {**result, "sent": "complete", "count": count}
        except Exception as error:  # noqa: BLE001
            mark_notification_delivery_failed(delivery["id"], str(error))
            return {**result, "sent": False, "error": str(error)}

    # 2) 17:00 還沒到齊 → 提醒老師＋告訴主管漏了哪幾班
    if now < anchor:
        return {**result, "sent": False}
    delivery = _claim_admin(day_text, "missing_1700", anchor)
    if not delivery:
        return {**result, "sent": False}
    try:
        try:
            reminded = remind_unconfirmed_teachers(day_text, anchor)
        except Exception as error:  # noqa: BLE001
            print("晚餐提醒老師失敗：", error)
            reminded = []
        names = "、".join(sorted(c.get("class_name") or "" for c in pending))
        lines = [f"⚠️ {_date_label(now.date())} 晚餐：還沒確認 {names}"]
        if reminded:
            lines.append(f"已 LINE 提醒：{'、'.join(reminded)}")
        lines.append("全部確認後系統會自動鎖單，再推完整名單給你。")
        send_line_message_to_user(ADMIN_LINE_USER_ID, "\n".join(lines))
        mark_notification_delivery_sent(delivery["id"])
        return {**result, "sent": "missing", "reminded": reminded}
    except Exception as error:  # noqa: BLE001
        mark_notification_delivery_failed(delivery["id"], str(error))
        return {**result, "sent": False, "error": str(error)}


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


# ---------------------------------------------------------
# 月結：一鍵推送給主管和總校主管
# ---------------------------------------------------------
def billing_range(month):
    """帳期：一週看週五落在哪個月。回傳 (週一, 週日, 最後一個週五)。"""
    from datetime import timedelta

    y, m = [int(x) for x in month.split("-")]
    first = date(y, m, 1)
    while first.weekday() != 4:
        first += timedelta(days=1)
    start = first - timedelta(days=4)
    if m == 12:
        last = date(y + 1, 1, 1) - timedelta(days=1)
    else:
        last = date(y, m + 1, 1) - timedelta(days=1)
    while last.weekday() != 4:
        last -= timedelta(days=1)
    return start, last + timedelta(days=2), last


def build_billing_summary(month, with_payees=False):
    start, end, last_friday = billing_range(month)
    s, e = start.isoformat(), end.isoformat()
    orders = (
        supabase.table("dinner_orders")
        .select("order_date, class_id, student_id, teacher_id, price, is_other, other_vendor")
        .gte("order_date", s)
        .lte("order_date", e)
        .execute()
    ).data or []
    days = {
        d["order_date"]: d
        for d in (
            supabase.table("dinner_days").select("order_date, vendor_id, vendor_name, price").gte("order_date", s).lte("order_date", e).execute()
        ).data
        or []
    }
    vendors = supabase.table("dinner_vendors").select("id, name").execute().data or []
    vendor_by_id = {v["id"]: v for v in vendors}
    vendor_by_name = {v["name"].strip(): v for v in vendors}
    account_rows = supabase.table("dinner_vendor_accounts").select("vendor_id, account_no, account_name").execute().data or []
    accounts = {a["vendor_id"] for a in account_rows if a.get("account_no")}
    holder = {a["vendor_id"]: (a.get("account_name") or "").strip() for a in account_rows if a.get("account_no")}
    vendor_by_display = {}
    classes = {c["id"]: c.get("class_name") or "" for c in (supabase.table("classes").select("id, class_name").execute().data or [])}

    total = 0
    missing = 0
    payees = {}
    self_parts = {}
    teacher_amount = {}
    by_class = {}
    for o in orders:
        day = days.get(o["order_date"]) or {}
        price = o.get("price")
        same_vendor = bool(o.get("is_other")) and (o.get("other_vendor") or "").strip() and (o.get("other_vendor") or "").strip() == (day.get("vendor_name") or "").strip()
        if price is None and (not o.get("is_other") or same_vendor):
            price = day.get("price")
        if o.get("is_other"):
            name = (o.get("other_vendor") or "").strip() or "未填店家"
            vendor = vendor_by_name.get(name)
        else:
            vendor = vendor_by_id.get(day.get("vendor_id")) or vendor_by_name.get((day.get("vendor_name") or "").strip())
            name = (vendor or {}).get("name") or (day.get("vendor_name") or "").strip() or "未填店家"
        cname = "老師" if o.get("teacher_id") else classes.get(o.get("class_id"), "其他")
        if price is None:
            missing += 1
            continue
        amount = float(price)
        total += amount
        by_class[cname] = by_class.get(cname, 0) + amount
        if vendor and vendor["id"] in accounts:
            payees[name] = payees.get(name, 0) + amount
            vendor_by_display[name] = vendor["id"]
        else:
            self_parts[name] = self_parts.get(name, 0) + amount
            # 老師自付只扣非合作店家（主管先付）的；合作店家老師的錢另外交公司
            if o.get("teacher_id"):
                teacher_amount[o["teacher_id"]] = teacher_amount.get(o["teacher_id"], 0) + amount

    def money(v):
        return f"{int(round(v)):,}"

    m_label = int(month.split("-")[1])
    lines = [
        f"{start.month}/{start.day}～{last_friday.month}/{last_friday.day}",
        f"共 {len(orders)} 份｜合計 {money(total)} 元",
        "",
        "【付款】",
    ]
    def label(name):
        h = holder.get(vendor_by_display.get(name), "")
        return f"{h}／{name}" if h else name

    for name, amt in sorted(payees.items(), key=lambda x: -x[1]):
        lines.append(f"{label(name)}　{money(amt)} 元")
    paid_teachers = {
        r["teacher_id"]
        for r in (supabase.table("dinner_teacher_meal_payments").select("teacher_id, paid_on").eq("month", month).execute().data or [])
        if r.get("paid_on")
    }
    teacher_deduct = sum(v for t, v in teacher_amount.items() if t in paid_teachers)
    self_net = sum(self_parts.values()) - teacher_deduct
    if self_parts or teacher_deduct:
        lines.append(f"秋萍老師　{money(self_net)} 元" if self_net >= 0 else f"秋萍老師　需退回 {money(-self_net)} 元")
        if teacher_deduct:
            lines.append(f"（已扣老師自付 {money(teacher_deduct)} 元）")
    if missing:
        lines.append("")
        lines.append(f"⚠️ 還有 {missing} 筆沒填價錢，金額未含這些")
    if with_payees:
        payee_list = [{"payee": n, "label": label(n), "amount": round(a)} for n, a in sorted(payees.items(), key=lambda x: -x[1])]
        if self_parts or teacher_deduct:
            payee_list.append({"payee": "秋萍老師", "label": "秋萍老師", "amount": round(self_net)})
        return f"🍱 {m_label} 月晚餐月結", lines, payee_list
    return f"🍱 {m_label} 月晚餐月結", lines


def _billing_excel_url(file_path, file_name=None):
    """月結 Excel 的 7 天下載連結；失敗回 None。"""
    if not file_path or not str(file_path).startswith(tuple("0123456789")) or ".." in str(file_path):
        return None
    try:
        options = {"download": file_name} if file_name else None
        try:
            result = supabase.storage.from_("dinner-billing").create_signed_url(file_path, 7 * 24 * 60 * 60, options) if options else supabase.storage.from_("dinner-billing").create_signed_url(file_path, 7 * 24 * 60 * 60)
        except TypeError:
            result = supabase.storage.from_("dinner-billing").create_signed_url(file_path, 7 * 24 * 60 * 60)
        if isinstance(result, dict):
            return result.get("signedURL") or result.get("signedUrl") or result.get("signed_url")
        return getattr(result, "signed_url", None)
    except Exception as error:  # noqa: BLE001
        print("月結 Excel 連結失敗：", error)
        return None


# ---------------------------------------------------------
# 匯款回報（總校主管不用登入，用 LINE 卡片上的專屬連結）
# ---------------------------------------------------------
API_PUBLIC_URL = os.getenv("API_PUBLIC_URL", "https://beast-workspace-api.onrender.com").rstrip("/")


def create_pay_link(month, who):
    import secrets
    from datetime import timedelta

    token = secrets.token_urlsafe(24)
    expires = datetime.now(ZoneInfo("Asia/Taipei")) + timedelta(days=30)
    supabase.table("dinner_pay_links").insert({"token": token, "month": month, "who": who, "expires_at": expires.isoformat()}).execute()
    return f"{API_PUBLIC_URL}/dinner/pay/{token}"


def get_pay_link(token):
    if not token or len(token) > 80:
        return None
    rows = supabase.table("dinner_pay_links").select("*").eq("token", token).limit(1).execute().data or []
    if not rows:
        return None
    link = rows[0]
    try:
        exp = datetime.fromisoformat(str(link["expires_at"]).replace("Z", "+00:00"))
        if exp < datetime.now(ZoneInfo("Asia/Taipei")):
            return None
    except Exception:  # noqa: BLE001
        return None
    return link


def load_pay_items(month):
    _, _, payee_list = build_billing_summary(month, with_payees=True)
    saved = {
        r["payee"]: r
        for r in (supabase.table("dinner_billing_payments").select("*").eq("month", month).execute().data or [])
    }
    items = []
    for p in payee_list:
        r = saved.get(p["payee"]) or {}
        items.append({"payee": p["payee"], "label": p.get("label") or p["payee"], "amount": p["amount"], "paid_on": r.get("paid_on")})
    return items


def save_pay_report(link, form, only=None):
    """form: {payee: 'YYYY-MM-DD' 或 ''}；回傳改變的項目並 LINE 通知主管。only：只處理這些付款對象。"""
    month, who = link["month"], link["who"]
    items = {i["payee"]: i for i in load_pay_items(month)}
    changed = []
    for payee, item in items.items():
        if only is not None and payee not in only:
            continue
        value = (form.get(payee) or "").strip() or None
        if value:
            try:
                date.fromisoformat(value)
            except ValueError:
                continue
        if value == (str(item["paid_on"]) if item["paid_on"] else None):
            continue
        supabase.table("dinner_billing_payments").upsert(
            {
                "month": month,
                "payee": payee,
                "amount": item["amount"],
                "paid_on": value,
                "reported_by": who,
                "updated_at": datetime.now(ZoneInfo("Asia/Taipei")).isoformat(),
            },
            on_conflict="month,payee",
        ).execute()
        changed.append((item.get("label") or payee, item["amount"], value))
    if changed and ADMIN_LINE_USER_ID:
        m_label = int(month.split("-")[1])
        text_lines = [f"💸 {who}回報 {m_label} 月晚餐匯款："]
        for payee, amount, value in changed:
            if value:
                d = date.fromisoformat(value)
                text_lines.append(f"・{payee} {int(amount):,} 元｜{d.month}/{d.day} 已匯")
            else:
                text_lines.append(f"・{payee} {int(amount):,} 元｜改回未匯款")
        try:
            send_line_message_to_user(ADMIN_LINE_USER_ID, "\n".join(text_lines))
        except Exception as error:  # noqa: BLE001
            print("匯款回報通知失敗：", error)
    return changed


def push_billing_summary(month, file_path=None, file_name=None):
    from services.snack_notify_service import get_boss_recipient

    title, lines = build_billing_summary(month)
    excel_url = _billing_excel_url(file_path, file_name)
    targets = []
    if ADMIN_LINE_USER_ID:
        targets.append(("我", ADMIN_LINE_USER_ID))
    boss = (get_boss_recipient() or {}).get("line_user_id")
    if boss and boss != ADMIN_LINE_USER_ID:
        targets.append(("總校主管", boss))
    if not targets:
        return {"success": False, "message": "還沒有可以傳送的 LINE 帳號"}
    sent, failed = [], []
    for label, line_id in targets:
        try:
            try:
                pay_url = create_pay_link(month, "總校主管" if label == "總校主管" else "秋萍老師")
            except Exception as error:  # noqa: BLE001
                print("匯款回報連結失敗：", error)
                pay_url = None
            if label == "總校主管":
                if excel_url:
                    push_link_card(line_id, title, title, lines, "下載 Excel", excel_url, extra_buttons=[("回報匯款", pay_url)])
                elif pay_url:
                    push_link_card(line_id, title, title, lines, "回報匯款", pay_url)
                else:
                    send_line_message_to_user(line_id, "\n".join([title] + list(lines)))
            else:
                push_link_card(
                    line_id, title, title, lines, "打開月結", f"{WEB_APP_URL}/?page=dinner&tab=month",
                    extra_buttons=[("下載 Excel", excel_url), ("回報匯款", pay_url)],
                )
            sent.append(label)
        except Exception as error:  # noqa: BLE001
            print("月結推送失敗：", error)
            failed.append(label)
    msg = f"已傳給：{'、'.join(sent)}" if sent else "傳送失敗"
    if failed:
        msg += f"（{'、'.join(failed)} 失敗）"
    if not boss:
        msg += "（總校主管還沒綁定 LINE）"
    if file_path and not excel_url:
        msg += "（Excel 連結產生失敗，只傳了文字）"
    return {"success": bool(sent), "message": msg}


# ---------------------------------------------------------
# 店家查詢頁（每家店一個專屬連結，不用登入）
# ---------------------------------------------------------
def get_vendor_by_token(token):
    if not token or len(token) > 80:
        return None
    rows = supabase.table("dinner_vendor_links").select("vendor_id, active").eq("token", token).limit(1).execute().data or []
    if not rows:
        return None
    link = rows[0]
    vendors = supabase.table("dinner_vendors").select("id, name").eq("id", link["vendor_id"]).limit(1).execute().data or []
    if not vendors:
        return None
    return {"vendor": vendors[0], "active": bool(link.get("active"))}


def vendor_month_summary(vendor, month):
    """這家店某個帳期：每天幾份、金額、合計、匯款狀態（不含學生名字）。"""
    start, end, last_friday = billing_range(month)
    s, e = start.isoformat(), end.isoformat()
    name = (vendor.get("name") or "").strip()
    days = {
        d["order_date"]: d
        for d in (supabase.table("dinner_days").select("order_date, vendor_id, vendor_name, price").gte("order_date", s).lte("order_date", e).execute().data or [])
    }
    orders = (
        supabase.table("dinner_orders").select("order_date, price, is_other, other_vendor").gte("order_date", s).lte("order_date", e).execute().data
        or []
    )
    per_day = {}
    missing = 0
    for o in orders:
        day = days.get(o["order_date"]) or {}
        day_is_vendor = day.get("vendor_id") == vendor["id"] or (day.get("vendor_name") or "").strip() == name
        if o.get("is_other"):
            if (o.get("other_vendor") or "").strip() != name:
                continue
            price = o.get("price")
            if price is None and day_is_vendor:
                price = day.get("price")
        else:
            if not day_is_vendor:
                continue
            price = o.get("price") if o.get("price") is not None else day.get("price")
        slot = per_day.setdefault(o["order_date"], {"count": 0, "amount": 0})
        slot["count"] += 1
        if price is None:
            missing += 1
        else:
            slot["amount"] += float(price)
    accounts = supabase.table("dinner_vendor_accounts").select("account_no").eq("vendor_id", vendor["id"]).limit(1).execute().data or []
    direct = bool(accounts and accounts[0].get("account_no"))
    paid = None
    if direct:
        rows = supabase.table("dinner_billing_payments").select("paid_on").eq("month", month).eq("payee", name).limit(1).execute().data or []
        paid = rows[0].get("paid_on") if rows else None
    return {
        "month": month,
        "start": start,
        "last_friday": last_friday,
        "days": sorted(per_day.items()),
        "count": sum(v["count"] for v in per_day.values()),
        "amount": round(sum(v["amount"] for v in per_day.values())),
        "missing": missing,
        "direct": direct,
        "paid_on": paid,
    }
