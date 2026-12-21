"""營隊排班的 LINE 通知。

只發給「營隊工作人員」有對應到系統老師、老師在職、有綁 LINE 的人；主管不發。
1. 主管按「發送班表」：每人收到自己整個營隊的班表。
2. 營隊期間每天 19:00～19:09：發隔天的工作（休假不發）。
3. 營隊日不發一般的老師每日工作摘要（寒暑假沒有任務、補課）。
"""

import os
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from services.teacher_service import supabase
from services.line_service import send_line_message_to_user
from services.task_service import (
    claim_notification_delivery,
    mark_notification_delivery_failed,
    mark_notification_delivery_sent,
)

TAIPEI_TZ = ZoneInfo("Asia/Taipei")
WEEK = "一二三四五六日"


def _d(text):
    return date.fromisoformat(str(text)[:10])


def _label(day_text):
    d = _d(day_text)
    return f"{d.month}/{d.day}（{WEEK[d.weekday()]}）"


def _hm(t):
    return str(t)[:5] if t else ""


def _given(name):
    n = (name or "").strip()
    return n[1:] if len(n) >= 3 and all("一" <= ch <= "鿿" for ch in n) else n


def _camp_dates(camp):
    rows = (
        supabase.table("camp_period_dates")
        .select("camp_date, day_type")
        .eq("camp_id", camp["id"])
        .execute()
        .data
        or []
    )
    days = sorted({r["camp_date"] for r in rows if r.get("day_type") != "CLOSED"})
    if days:
        return days
    out = []
    if camp.get("start_date") and camp.get("end_date"):
        cur, last = _d(camp["start_date"]), _d(camp["end_date"])
        while cur <= last:
            if cur.weekday() < 5:
                out.append(cur.isoformat())
            cur += timedelta(days=1)
    return out


def _load(camp_id):
    camp = (
        supabase.table("camps").select("id, name, start_date, end_date, status").eq("id", camp_id).limit(1).execute().data
        or [None]
    )[0]
    if not camp:
        return None
    staff = (
        supabase.table("camp_staff").select("id, name, teacher_id, sort_order").eq("camp_id", camp_id).order("sort_order").execute().data
        or []
    )
    classes = {
        c["id"]: c["name"]
        for c in (supabase.table("camp_classes").select("id, name").eq("camp_id", camp_id).execute().data or [])
    }
    days = supabase.table("camp_staff_days").select("*").eq("camp_id", camp_id).execute().data or []
    duties = {d["id"]: d["name"] for d in (supabase.table("camp_duties").select("id, name").eq("camp_id", camp_id).execute().data or [])}
    duty_days = supabase.table("camp_duty_days").select("duty_id, camp_date, staff_id").eq("camp_id", camp_id).execute().data or []
    teacher_ids = [s["teacher_id"] for s in staff if s.get("teacher_id")]
    teachers = {}
    if teacher_ids:
        for t in (
            supabase.table("teachers").select("id, chinese_name, role, status, line_user_id").in_("id", teacher_ids).execute().data
            or []
        ):
            teachers[t["id"]] = t
    return {
        "camp": camp,
        "staff": staff,
        "classes": classes,
        "days": {(d["staff_id"], d["camp_date"]): d for d in days},
        "duties": duties,
        "duty_days": duty_days,
        "teachers": teachers,
        "dates": _camp_dates(camp),
    }


def _recipients(data, exclude_teacher_id=None):
    """有對應系統老師、在職、有 LINE、不是主管的工作人員。"""
    out = []
    for s in data["staff"]:
        t = data["teachers"].get(s.get("teacher_id"))
        if not t or t.get("status") != "active" or not t.get("line_user_id"):
            continue
        if t.get("role") == "admin" or t["id"] == exclude_teacher_id:
            continue
        out.append((s, t))
    return out


def _job_line(data, d):
    """這一天的工作文字；休假回傳 None。"""
    if not d or d.get("off") == "全天":
        return None
    main = data["classes"].get(d.get("class_id"), "") if d.get("class_id") else (d.get("task") or "")
    jobs = [j for j in [main, *(d.get("extra_tasks") or [])] if j]
    if not jobs:
        return None
    text = "＋".join(jobs)
    if d.get("start_time") and d.get("end_time"):
        text += f"　{_hm(d['start_time'])}–{_hm(d['end_time'])}"
    if d.get("off"):
        text += f"（{d['off']}休）"
    return text


def _short_time(d):
    if not (d and d.get("start_time") and d.get("end_time")):
        return ""
    return f"{_hm(d['start_time']).lstrip('0')}-{_hm(d['end_time']).lstrip('0')}"


def _jobs_text(data, d):
    if not d or d.get("off") == "全天":
        return ""
    main = data["classes"].get(d.get("class_id"), "") if d.get("class_id") else (d.get("task") or "")
    return "＋".join(j for j in [main, *(d.get("extra_tasks") or [])] if j)


def build_schedule_message(data, staff):
    """上面是重點（每種班幾點、幾天），下面是每天的班別；手機一行放得下。"""
    camp = data["camp"]
    dates = data["dates"]
    rows = []
    for day in dates:
        d = data["days"].get((staff["id"], day))
        job = _jobs_text(data, d)
        rows.append({"day": day, "job": job, "time": _short_time(d) if job else "", "half": (d or {}).get("off") if job else None})

    # 重點：同一種班＋同一個時間算一組
    groups = {}
    for r in rows:
        if r["job"]:
            groups.setdefault((r["job"], r["time"]), 0)
            groups[(r["job"], r["time"])] += 1
    times_by_job = {}
    for job, t in groups:
        times_by_job.setdefault(job, set()).add(t)
    off_count = sum(1 for r in rows if not r["job"])

    def short_day(day):
        x = _d(day)
        return f"{x.month}/{x.day}"

    lines = [f"📋 {_given(staff['name'])}老師，{camp['name']}班表", ""]
    first_seen = {}
    for job, _t in groups:
        first_seen.setdefault(job, len(first_seen))
    for (job, t), n in sorted(groups.items(), key=lambda kv: (first_seen[kv[0][0]], -kv[1])):
        lines.append(f"{job}　{t or '時間未定'}（{n} 天）")
    if off_count:
        lines.append(f"休 {off_count} 天")
    lines.append("")
    lines.append("📅 每天")
    i = 0
    while i < len(rows):
        r = rows[i]
        if not r["job"]:
            j = i
            while j + 1 < len(rows) and not rows[j + 1]["job"]:
                j += 1
            if j > i:
                lines.append(f"{short_day(rows[i]['day'])}～{short_day(rows[j]['day'])}　休")
            else:
                lines.append(f"{short_day(r['day'])}{WEEK[_d(r['day']).weekday()]}　休")
            i = j + 1
            continue
        text = r["job"]
        if len(times_by_job.get(r["job"], ())) > 1 and r["time"]:
            text += f" {r['time']}"
        if r["half"]:
            text += f"（{r['half']}休）"
        lines.append(f"{short_day(r['day'])}{WEEK[_d(r['day']).weekday()]}　{text}")
        i += 1
    lines.append("")
    lines.append("前一天晚上 7 點會再提醒你隔天的工作。")
    return "\n".join(lines)


def build_day_message(data, staff, day, hw_url=None, finals=0):
    d = data["days"].get((staff["id"], day))
    job = _job_line(data, d)
    if not job:
        return None
    lines = [f"☀️ 明天 {_label(day)}的工作", job]
    duty_names = [
        data["duties"].get(x["duty_id"], "")
        for x in data["duty_days"]
        if x["camp_date"] == day and x["staff_id"] == staff["id"]
    ]
    duty_names = [n for n in duty_names if n]
    if duty_names:
        lines.append(f"🧹 清潔：{'、'.join(duty_names)}")
    if d.get("note"):
        lines.append(f"📝 {d['note']}")
    if finals:
        lines.append(f"🎒 明天有 {finals} 位孩子最後一天來，記得提醒把寒假作業帶回家（名單在作業登記頁）")
    if hw_url:
        lines.append("")
        lines.append(f"📚 寒假作業登記：{hw_url}")
    return "\n".join(lines)


def send_full_schedule(camp_id, exclude_teacher_id=None):
    data = _load(camp_id)
    if not data:
        return {"success": False, "message": "找不到這個營隊"}
    sent, failed = [], []
    for staff, teacher in _recipients(data, exclude_teacher_id):
        try:
            send_line_message_to_user(teacher["line_user_id"], build_schedule_message(data, staff))
            sent.append(staff["name"])
        except Exception as error:  # noqa: BLE001
            failed.append(staff["name"])
            print("營隊班表發送失敗：", staff["name"], type(error).__name__, error)
    return {"success": True, "sent": sent, "failed": failed}


def send_test(camp_id, me_id, staff_id=None):
    """發給主管自己測試：用某位老師的內容（班表＋一則「明天的工作」範例），但傳到主管的 LINE。"""
    data = _load(camp_id)
    if not data:
        return {"success": False, "message": "找不到這個營隊"}
    me = (supabase.table("teachers").select("id, role, line_user_id").eq("id", me_id).limit(1).execute().data or [None])[0]
    # 測試一律發到主管的 LINE（跟主管晨報同一個），這個 API 只有主管能用
    my_line = os.getenv("ADMIN_LINE_USER_ID") or (me or {}).get("line_user_id")
    if not my_line:
        return {"success": False, "message": "後端沒有設定主管的 LINE，收不到測試訊息"}
    me = {**me, "line_user_id": my_line}
    rec = [s for s, _ in _recipients(data, exclude_teacher_id=me_id)]
    sample = next((s for s in data["staff"] if s["id"] == staff_id), None) if staff_id else None
    if not sample:
        sample = rec[0] if rec else None
    if not sample:
        return {"success": False, "message": "沒有會收到 LINE 的老師可以當範例"}
    day = next((d for d in data["dates"] if build_day_message(data, sample, d)), None)
    send_line_message_to_user(me["line_user_id"], f"【測試】{sample['name']} 會收到的班表\n\n" + build_schedule_message(data, sample))
    if day:
        send_line_message_to_user(me["line_user_id"], "【測試】前一晚 7 點會收到的提醒（範例）\n\n" + build_day_message(data, sample, day))
    return {"success": True, "sample": sample["name"]}


def recipients_preview(camp_id, exclude_teacher_id=None):
    data = _load(camp_id)
    if not data:
        return []
    return [{"id": s["id"], "name": s["name"]} for s, _ in _recipients(data, exclude_teacher_id)]


def _active_camps():
    rows = supabase.table("camps").select("id, name, start_date, end_date, status").execute().data or []
    return [c for c in rows if (c.get("status") or "") not in ("CANCELLED", "ARCHIVED", "已取消")]


def camp_teacher_ids_on(day_text):
    """這天有營隊、而且排在營隊名單裡的系統老師 id（這些人當天不發一般每日摘要）。"""
    ids = set()
    for camp in _active_camps():
        if not camp.get("start_date") or not camp.get("end_date"):
            continue
        if not (str(camp["start_date"]) <= day_text <= str(camp["end_date"])):
            continue
        if day_text not in _camp_dates(camp):
            continue
        for s in supabase.table("camp_staff").select("teacher_id").eq("camp_id", camp["id"]).execute().data or []:
            if s.get("teacher_id"):
                ids.add(s["teacher_id"])
    return ids


def send_tomorrow_if_due(now):
    """每天 19:00～19:09 發隔天的營隊工作。"""
    start = datetime.combine(now.date(), time(19, 0), tzinfo=TAIPEI_TZ)
    end = start + timedelta(minutes=10)
    if not (start <= now < end):
        return {"due": False}
    tomorrow = (now.date() + timedelta(days=1)).isoformat()
    sent = skipped = failed = 0
    for camp in _active_camps():
        if not camp.get("start_date") or not camp.get("end_date"):
            continue
        if not (str(camp["start_date"]) <= tomorrow <= str(camp["end_date"])):
            continue
        data = _load(camp["id"])
        if not data or tomorrow not in data["dates"]:
            continue
        try:
            from services.camp_homework_service import ensure_links

            base = os.getenv("API_PUBLIC_URL", "https://beast-workspace-api.onrender.com").rstrip("/")
            hw_urls = {l["staff_id"]: l["url"] for l in (ensure_links(camp["id"], base) or [])}
            from services.camp_homework_service import final_day_count

            finals = final_day_count(camp["id"], tomorrow)
        except Exception as error:  # noqa: BLE001
            hw_urls, finals = {}, 0
            print("作業登記連結產生失敗：", error)
        for staff, teacher in _recipients(data):
            message = build_day_message(data, staff, tomorrow, hw_urls.get(staff["id"]), finals)
            if not message:
                skipped += 1
                continue
            delivery = claim_notification_delivery(
                source_type="camp_daily",
                source_id=f"{tomorrow}:{staff['id']}",
                recipient_type="teacher",
                recipient_line_user_id=teacher["line_user_id"],
                reminder_type="camp_daily",
                scheduled_at=start,
            )
            if not delivery:
                skipped += 1
                continue
            try:
                send_line_message_to_user(teacher["line_user_id"], message)
                mark_notification_delivery_sent(delivery["id"])
                sent += 1
            except Exception as error:  # noqa: BLE001
                mark_notification_delivery_failed(delivery["id"], error)
                failed += 1
                print("營隊隔天工作發送失敗：", staff["name"], type(error).__name__, error)
    return {"due": True, "sent": sent, "skipped": skipped, "failed": failed}


def send_hw_links(camp_id, base_url, preview=False, exclude_teacher_id=None):
    """主管按「現在發送登記連結」：把每位老師自己的寒假作業登記連結用 LINE 傳過去（營隊開始前先建作業清單）。"""
    from services.camp_homework_service import ensure_links

    data = _load(camp_id)
    if not data:
        return {"success": False, "message": "找不到這個營隊"}
    rec = _recipients(data, exclude_teacher_id)
    if preview:
        return {"success": True, "names": [s["name"] for s, _ in rec]}
    links = {l["staff_id"]: l["url"] for l in (ensure_links(camp_id, base_url) or [])}
    sent, failed = [], []
    for staff, teacher in rec:
        url = links.get(staff["id"])
        if not url:
            failed.append(staff["name"])
            continue
        msg = (
            f"📚 {data['camp']['name']} 寒假作業登記\n"
            f"{_given(staff['name'])}老師好，孩子拿到寒假作業後，請先幫他們建好作業清單（有哪些作業、各幾頁）。\n"
            "營隊開始後，每天也是用這個連結登記進度。\n"
            "這是你專屬的連結，請不要轉給別人：\n"
            f"{url}"
        )
        try:
            send_line_message_to_user(teacher["line_user_id"], msg)
            sent.append(staff["name"])
        except Exception as error:  # noqa: BLE001
            failed.append(staff["name"])
            print("作業登記連結發送失敗：", staff["name"], type(error).__name__, error)
    return {"success": True, "sent": sent, "failed": failed}
