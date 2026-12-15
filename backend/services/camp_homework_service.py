"""寒假作業登記：老師用自己的專屬連結（不用登入）登記今天有來的孩子寫到哪裡。

安全：
- token 隨機 32 bytes，營隊結束隔天失效，主管可以停用／重發。
- 連結只看得到「那一天有來的孩子」的名字和作業進度，看不到學校、家長、電話。
- 這裡用 service role，所以每個動作都先驗 token，再確認孩子屬於這個營隊、而且那天有來。
"""

import secrets
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from services.teacher_service import supabase

TAIPEI_TZ = ZoneInfo("Asia/Taipei")
ABSENT = {"ABSENT", "LEAVE", "CANCELLED", "請假", "缺席", "取消"}
UNITS = {"page", "count", "check"}


def _now():
    return datetime.now(TAIPEI_TZ)


def _today():
    return _now().date().isoformat()


# ---------------------------------------------------------------- 連結


def _link_expiry(camp):
    end = date.fromisoformat(str(camp.get("end_date") or _today())[:10])
    return datetime(end.year, end.month, end.day, 23, 59, tzinfo=TAIPEI_TZ) + timedelta(days=1)


def ensure_links(camp_id, base_url):
    """每位工作人員一條連結（沒有的才產生），回傳清單。"""
    camp = (supabase.table("camps").select("id, name, end_date").eq("id", camp_id).limit(1).execute().data or [None])[0]
    if not camp:
        return None
    staff = supabase.table("camp_staff").select("id, name, teacher_id, sort_order").eq("camp_id", camp_id).order("sort_order").execute().data or []
    links = supabase.table("camp_staff_links").select("*").eq("camp_id", camp_id).execute().data or []
    alive = {}
    for l in links:
        if not l.get("disabled_at"):
            alive[l["staff_id"]] = l
    out = []
    for s in staff:
        l = alive.get(s["id"])
        if not l:
            l = (
                supabase.table("camp_staff_links")
                .insert({"camp_id": camp_id, "staff_id": s["id"], "token": secrets.token_urlsafe(32), "expires_at": _link_expiry(camp).isoformat()})
                .execute()
                .data
                or [None]
            )[0]
        if l:
            out.append(
                {
                    "link_id": l["id"],
                    "staff_id": s["id"],
                    "name": s["name"],
                    "system": bool(s.get("teacher_id")),
                    "teacher_id": s.get("teacher_id"),
                    "url": f"{base_url}/camp/hw/{l['token']}",
                    "last_used_at": l.get("last_used_at"),
                }
            )
    return out


def reset_link(camp_id, staff_id):
    """停用舊連結（之後 ensure_links 會產生新的）。"""
    supabase.table("camp_staff_links").update({"disabled_at": _now().isoformat()}).eq("camp_id", camp_id).eq("staff_id", staff_id).is_("disabled_at", "null").execute()


def link_for_staff(camp_id, staff_id, base_url):
    for row in ensure_links(camp_id, base_url) or []:
        if row["staff_id"] == staff_id:
            return row["url"]
    return None


def get_link(token):
    if not token or len(token) < 32 or len(token) > 80:
        return None
    rows = supabase.table("camp_staff_links").select("*").eq("token", token).limit(1).execute().data or []
    if not rows:
        return None
    link = rows[0]
    if link.get("disabled_at"):
        return None
    try:
        if datetime.fromisoformat(str(link["expires_at"]).replace("Z", "+00:00")) < _now():
            return None
    except Exception:  # noqa: BLE001
        return None
    staff = (supabase.table("camp_staff").select("id, name, camp_id").eq("id", link["staff_id"]).limit(1).execute().data or [None])[0]
    if not staff or staff["camp_id"] != link["camp_id"]:
        return None
    link["staff"] = staff
    try:
        supabase.table("camp_staff_links").update({"last_used_at": _now().isoformat()}).eq("id", link["id"]).execute()
    except Exception:  # noqa: BLE001
        pass
    return link


def _is_admin_link(link):
    staff = (supabase.table("camp_staff").select("teacher_id").eq("id", link["staff_id"]).limit(1).execute().data or [{}])[0]
    if not staff.get("teacher_id"):
        return False
    t = (supabase.table("teachers").select("role, status").eq("id", staff["teacher_id"]).limit(1).execute().data or [{}])[0]
    return t.get("role") == "admin" and t.get("status") == "active"


# ---------------------------------------------------------------- 資料


def _camp_days(camp_id):
    rows = supabase.table("camp_dates").select("id, camp_date, day_type").eq("camp_id", camp_id).execute().data or []
    return sorted([r for r in rows if r.get("day_type") != "CLOSED"], key=lambda r: r["camp_date"])


def _present(rec):
    return (rec.get("attendance_status") or "NORMAL") not in ABSENT and (rec.get("morning") or rec.get("afternoon"))


def _attendance(camp_id):
    """{camp_date: set(student_id)}"""
    days = {d["id"]: d["camp_date"] for d in _camp_days(camp_id)}
    out = {}
    recs = supabase.table("camp_student_daily_records").select("camp_date_id, student_id, attendance_status, morning, afternoon").eq("camp_id", camp_id).execute().data or []
    for r in recs:
        day = days.get(r["camp_date_id"])
        if day and _present(r):
            out.setdefault(day, set()).add(r["student_id"])
    return out


def _pick_date(days, wanted=None):
    all_days = [d["camp_date"] for d in days]
    if wanted and wanted in all_days:
        return wanted
    today = _today()
    if today in all_days:
        return today
    upcoming = [d for d in all_days if d > today]
    if upcoming:
        return upcoming[0]
    return all_days[-1] if all_days else today


def _care_class_of(camp_id, day=None):
    """孩子在「那一天所屬梯次」的安親班級；營隊編班改了，這裡跟著變。"""
    classes = {c["id"]: c["name"] for c in (supabase.table("camp_classes").select("id, name, track").eq("camp_id", camp_id).eq("track", "CARE").execute().data or [])}
    periods = None
    if day:
        periods = {r["period_id"] for r in (supabase.table("camp_period_dates").select("period_id").eq("camp_id", camp_id).eq("camp_date", day).execute().data or [])}
    out = {}
    for r in supabase.table("camp_class_students").select("student_id, class_id, period_id").eq("camp_id", camp_id).execute().data or []:
        if r["class_id"] not in classes:
            continue
        if periods and r.get("period_id") not in periods:
            continue
        out[r["student_id"]] = classes[r["class_id"]]
    return out


def _my_class_letter(link, day):
    d = (
        supabase.table("camp_staff_days").select("task, extra_tasks, class_id, off").eq("staff_id", link["staff_id"]).eq("camp_date", day).limit(1).execute().data
        or [None]
    )[0]
    if not d or d.get("off") == "全天":
        return None
    for t in [d.get("task"), *(d.get("extra_tasks") or [])]:
        if t and (t.startswith("早班") or t.startswith("晚班")) and len(t) > 2:
            return t[2:]
    return None


def page_data(link, wanted_date=None):
    camp_id = link["camp_id"]
    camp = (supabase.table("camps").select("id, name").eq("id", camp_id).limit(1).execute().data or [{}])[0]
    days = _camp_days(camp_id)
    # 說好只看得到「今天」：營隊日就是今天，不是營隊日就給下一個營隊日（先建清單用）
    day = _pick_date(days)
    att = _attendance(camp_id)
    today_ids = att.get(day, set())
    students = {}
    if today_ids:
        for s in supabase.table("camp_students").select("id, chinese_name").eq("camp_id", camp_id).in_("id", list(today_ids)).execute().data or []:
            students[s["id"]] = s["chinese_name"]
    cls = _care_class_of(camp_id, day)
    items = supabase.table("camp_hw_items").select("*").eq("camp_id", camp_id).execute().data or []
    by_student = {}
    for it in sorted(items, key=lambda x: (x["sort_order"], x["created_at"])):
        by_student.setdefault(it["student_id"], []).append(
            {
                "id": it["id"],
                "name": it["name"],
                "unit": it["unit"],
                "total": it["total"],
                "done": it["done"],
                "returned": bool(it.get("returned_at")),
                "returned_on": str(it.get("returned_at") or "")[:10],
                "returned_by_id": it.get("returned_by"),
            }
        )
    logs = supabase.table("camp_hw_logs").select("id, student_id, camp_date, note, staff_id, changes, created_at").eq("camp_id", camp_id).lte("camp_date", day).execute().data or []
    staff_names = {s["id"]: s["name"] for s in (supabase.table("camp_staff").select("id, name").eq("camp_id", camp_id).execute().data or [])}
    for its in by_student.values():
        for it in its:
            it["returned_by"] = staff_names.get(it.pop("returned_by_id"), "")
    records, logged_by = {}, {}
    for lg in sorted(logs, key=lambda x: (x["camp_date"], x.get("created_at") or ""), reverse=True):
        by = staff_names.get(lg.get("staff_id"), "")
        if lg["camp_date"] == day and by not in logged_by.setdefault(lg["student_id"], []):
            logged_by[lg["student_id"]].append(by)
        t = ""
        try:
            t = datetime.fromisoformat(str(lg.get("created_at")).replace("Z", "+00:00")).astimezone(TAIPEI_TZ).strftime("%H:%M")
        except Exception:  # noqa: BLE001
            pass
        lst = records.setdefault(lg["student_id"], [])
        if len(lst) < 30:
            lst.append(
                {
                    "id": lg["id"],
                    "date": lg["camp_date"],
                    "time": t,
                    "by": by,
                    "mine": lg.get("staff_id") == link["staff_id"],
                    "changes": lg.get("changes") or [],
                    "note": lg.get("note") or "",
                }
            )
    later_days = [d["camp_date"] for d in days if d["camp_date"] > day]
    rows = []
    for sid, name in students.items():
        its = by_student.get(sid, [])
        left = sum(1 for d in later_days if sid in att.get(d, set()))
        rows.append(
            {
                "id": sid,
                "name": name,
                "cls": cls.get(sid, ""),
                "items": its,
                "logged": bool(logged_by.get(sid)),
                "logged_by": logged_by.get(sid, []),
                "records": records.get(sid, []),
                "left": left,
                "final": left == 0,
            }
        )
    rows.sort(key=lambda r: (r["cls"] or "Z", r["name"]))
    return {
        "camp": camp.get("name", ""),
        "me": link["staff"]["name"],
        "date": day,
        "is_today": day == _today(),
        "is_admin": _is_admin_link(link),
        "days": [day],
        "my_class": _my_class_letter(link, day),
        "classes": sorted({r["cls"] for r in rows if r["cls"]}),
        "students": rows,
    }


def _check_student(link, student_id, day):
    camp_id = link["camp_id"]
    ok = supabase.table("camp_students").select("id").eq("id", student_id).eq("camp_id", camp_id).limit(1).execute().data
    if not ok:
        return False
    return student_id in _attendance(camp_id).get(day, set())


def _clean_int(v, lo, hi):
    try:
        n = int(v)
    except (TypeError, ValueError):
        return None
    return max(lo, min(hi, n))


def save(link, payload):
    """payload: {date, student_id, items:[{id?, name, unit, total, done, delete?}], note, log: bool}"""
    camp_id = link["camp_id"]
    day = str(payload.get("date") or "")
    if day != _pick_date(_camp_days(camp_id)):
        return {"success": False, "message": "只能登記今天，請重新整理"}
    if payload.get("log") and day != _today():
        return {"success": False, "message": "今天不是營隊日，只能先建作業清單"}
    sid = str(payload.get("student_id") or "")
    if not _check_student(link, sid, day):
        return {"success": False, "message": "這個孩子這天沒有來"}
    existing = {it["id"]: it for it in (supabase.table("camp_hw_items").select("*").eq("camp_id", camp_id).eq("student_id", sid).execute().data or [])}
    changes = []
    seen_names = set()
    for order, raw in enumerate((payload.get("items") or [])[:40]):
        iid = str(raw.get("id") or "")
        if iid and iid not in existing:
            continue
        if raw.get("delete"):
            if iid:
                supabase.table("camp_hw_items").delete().eq("id", iid).execute()
            continue
        name = str(raw.get("name") or "").strip()[:40]
        if not name or (not iid and (name in seen_names or any(e["name"] == name for e in existing.values()))):
            continue
        seen_names.add(name)
        unit = raw.get("unit") if raw.get("unit") in UNITS else "page"
        total = _clean_int(raw.get("total"), 1, 999) if unit != "check" else 1
        done = _clean_int(raw.get("done"), 0, 999) or 0
        if total:
            done = min(done, total)
        row = {"name": name, "unit": unit, "total": total, "done": done, "sort_order": order, "updated_at": _now().isoformat()}
        returned = bool(raw.get("returned"))
        if iid:
            old = existing[iid]
            if old["done"] != done:
                changes.append({"item": name, "from": old["done"], "to": done, "first": not old["done"] and not old.get("returned_at")})
            if returned and not old.get("returned_at"):
                row.update({"returned_at": _now().isoformat(), "returned_by": link["staff_id"]})
                changes.append({"item": name, "returned": True})
            elif not returned and old.get("returned_at"):
                row.update({"returned_at": None, "returned_by": None})
                changes.append({"item": name, "returned": False})
            supabase.table("camp_hw_items").update(row).eq("id", iid).execute()
        else:
            supabase.table("camp_hw_items").insert({**row, "camp_id": camp_id, "student_id": sid}).execute()
            if done:
                changes.append({"item": name, "from": 0, "to": done, "first": True})
    return {"success": True}


def add_record(link, payload):
    """登記一筆：{date, student_id, item_id 或 "nohw", to, returned, note}"""
    camp_id = link["camp_id"]
    day = str(payload.get("date") or "")
    # 主管可以在營隊開始前先試走流程（記在第一天，試完可以刪）
    if day != _pick_date(_camp_days(camp_id)) or (day != _today() and not _is_admin_link(link)):
        return {"success": False, "message": "只能在營隊當天登記"}
    sid = str(payload.get("student_id") or "")
    if not _check_student(link, sid, day):
        return {"success": False, "message": "這個孩子今天沒有來"}
    note = str(payload.get("note") or "").strip()[:500] or None
    iid = str(payload.get("item_id") or "")
    if iid == "nohw":
        changes = [{"item": "沒帶作業", "nohw": True}]
    else:
        it = (supabase.table("camp_hw_items").select("*").eq("id", iid).eq("camp_id", camp_id).eq("student_id", sid).limit(1).execute().data or [None])[0]
        if not it:
            return {"success": False, "message": "找不到這項作業"}
        total = it["total"] or 999
        to = _clean_int(payload.get("to"), 0, total)
        if to is None:
            return {"success": False, "message": "請填寫完成到哪裡"}
        upd = {"done": to, "updated_at": _now().isoformat()}
        changes = [{"item": it["name"], "unit": it["unit"], "from": it["done"], "to": to, "total": it["total"], "first": not it["done"] and not it.get("returned_at")}]
        if payload.get("returned") and not it.get("returned_at"):
            upd.update({"returned_at": _now().isoformat(), "returned_by": link["staff_id"]})
            changes.append({"item": it["name"], "returned": True})
        supabase.table("camp_hw_items").update(upd).eq("id", iid).execute()
    supabase.table("camp_hw_logs").insert(
        {"camp_id": camp_id, "student_id": sid, "camp_date": day, "staff_id": link["staff_id"], "note": note, "changes": changes}
    ).execute()
    return {"success": True}


def copy_candidates(link, student_id):
    """同校同年級、已經有作業清單的孩子（只回傳名字）。只給今天有來的孩子用。"""
    camp_id = link["camp_id"]
    if not _check_student(link, student_id, _pick_date(_camp_days(camp_id))):
        return []
    me = (supabase.table("camp_students").select("id, school, grade").eq("id", student_id).eq("camp_id", camp_id).limit(1).execute().data or [None])[0]
    if not me or not me.get("school"):
        return []
    mates = supabase.table("camp_students").select("id, chinese_name").eq("camp_id", camp_id).eq("school", me["school"]).eq("grade", me.get("grade") or "").execute().data or []
    have = {r["student_id"] for r in (supabase.table("camp_hw_items").select("student_id").eq("camp_id", camp_id).execute().data or [])}
    return [{"id": m["id"], "name": m["chinese_name"]} for m in mates if m["id"] != student_id and m["id"] in have][:10]


def copy_items(link, from_id, to_id, day):
    camp_id = link["camp_id"]
    if day != _pick_date(_camp_days(camp_id)) or not _check_student(link, to_id, day):
        return {"success": False, "message": "這個孩子這天沒有來"}
    ok = supabase.table("camp_students").select("id").eq("id", from_id).eq("camp_id", camp_id).limit(1).execute().data
    if not ok:
        return {"success": False, "message": "找不到要複製的孩子"}
    src = supabase.table("camp_hw_items").select("name, unit, total, sort_order").eq("camp_id", camp_id).eq("student_id", from_id).execute().data or []
    have = {r["name"] for r in (supabase.table("camp_hw_items").select("name").eq("camp_id", camp_id).eq("student_id", to_id).execute().data or [])}
    rows = [{**r, "done": 0, "camp_id": camp_id, "student_id": to_id} for r in src if r["name"] not in have]
    if rows:
        supabase.table("camp_hw_items").insert(rows).execute()
    return {"success": True, "added": len(rows)}


def final_day_count(camp_id, day):
    """這天是最後一次來營隊的孩子有幾位（提醒把作業帶回家）。"""
    days = [d["camp_date"] for d in _camp_days(camp_id)]
    att = _attendance(camp_id)
    later = [d for d in days if d > day]
    return sum(1 for sid in att.get(day, set()) if not any(sid in att.get(d, set()) for d in later))


def admin_evening_summary_if_due(now):
    """營隊日 18:30～18:39 發給主管：今天還有幾位孩子沒登記、最後一天還沒發回的作業。"""
    import os
    from datetime import time as _time

    from services.line_service import send_line_message_to_user
    from services.task_service import claim_notification_delivery, mark_notification_delivery_failed, mark_notification_delivery_sent

    start = datetime.combine(now.date(), _time(18, 30), tzinfo=TAIPEI_TZ)
    if not (start <= now < start + timedelta(minutes=10)):
        return {"due": False}
    admin_line = os.getenv("ADMIN_LINE_USER_ID")
    if not admin_line:
        return {"due": True, "skipped": "no admin line"}
    day = now.date().isoformat()
    sent = 0
    for camp in supabase.table("camps").select("id, name, start_date, end_date").execute().data or []:
        if not camp.get("start_date") or not (str(camp["start_date"]) <= day <= str(camp.get("end_date") or "")):
            continue
        days = [d["camp_date"] for d in _camp_days(camp["id"])]
        if day not in days:
            continue
        att = _attendance(camp["id"])
        today = att.get(day, set())
        if not today:
            continue
        logged = {l["student_id"] for l in (supabase.table("camp_hw_logs").select("student_id").eq("camp_id", camp["id"]).eq("camp_date", day).execute().data or [])}
        missing = [sid for sid in today if sid not in logged]
        cls = _care_class_of(camp["id"], day)
        by_cls = {}
        for sid in missing:
            by_cls[cls.get(sid, "未分班")] = by_cls.get(cls.get(sid, "未分班"), 0) + 1
        later = [d for d in days if d > day]
        finals = [sid for sid in today if not any(sid in att.get(d, set()) for d in later)]
        not_back = 0
        if finals:
            for it in supabase.table("camp_hw_items").select("student_id, returned_at").eq("camp_id", camp["id"]).in_("student_id", finals).execute().data or []:
                if not it.get("returned_at"):
                    not_back += 1
        lines = [f"📚 {camp['name']}｜{day[5:].replace('-', '/')} 寒假作業"]
        if missing:
            detail = "、".join(f"{k} 班 {v}" for k, v in sorted(by_cls.items(), key=lambda kv: -kv[1]))
            lines.append(f"還有 {len(missing)} 位孩子今天沒登記（{detail}）")
        else:
            lines.append(f"今天來的 {len(today)} 位孩子都登記了 ✓")
        if finals:
            lines.append(f"今天最後一天的孩子 {len(finals)} 位" + (f"，還有 {not_back} 項作業沒標「發回」" if not_back else "，作業都發回了 ✓"))
        delivery = claim_notification_delivery(
            source_type="camp_hw_admin",
            source_id=f"{camp['id']}:{day}",
            recipient_type="admin",
            recipient_line_user_id=admin_line,
            reminder_type="camp_hw_admin",
            scheduled_at=start,
        )
        if not delivery:
            continue
        try:
            send_line_message_to_user(admin_line, "\n".join(lines))
            mark_notification_delivery_sent(delivery["id"])
            sent += 1
        except Exception as error:  # noqa: BLE001
            mark_notification_delivery_failed(delivery["id"], error)
    return {"due": True, "sent": sent}


def delete_record(link, record_id):
    """刪掉一筆登記，並把那筆造成的進度改回去。自己的紀錄可以刪；主管可以刪任何人的。"""
    camp_id = link["camp_id"]
    lg = (supabase.table("camp_hw_logs").select("*").eq("id", record_id).eq("camp_id", camp_id).limit(1).execute().data or [None])[0]
    if not lg:
        return {"success": False, "message": "找不到這筆紀錄"}
    if lg.get("staff_id") != link["staff_id"] and not _is_admin_link(link):
        return {"success": False, "message": "只能刪自己登記的"}
    items = {it["name"]: it for it in (supabase.table("camp_hw_items").select("*").eq("camp_id", camp_id).eq("student_id", lg["student_id"]).execute().data or [])}
    for c in reversed(lg.get("changes") or []):
        it = items.get(c.get("item"))
        if not it:
            continue
        if c.get("returned") is True and it.get("returned_at"):
            supabase.table("camp_hw_items").update({"returned_at": None, "returned_by": None}).eq("id", it["id"]).execute()
            it["returned_at"] = None
        elif "from" in c and it.get("done") == c.get("to"):
            supabase.table("camp_hw_items").update({"done": c.get("from") or 0}).eq("id", it["id"]).execute()
            it["done"] = c.get("from") or 0
    supabase.table("camp_hw_logs").delete().eq("id", record_id).execute()
    return {"success": True}
