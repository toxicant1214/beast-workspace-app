"""點心每週總計：按按鈕才推播給主管（自己）與總校主管。

- 只有登入的管理員（teachers.role = admin）可以發送。
- 總校主管不在老師名單裡，另外用 line_recipients（key = boss）記他的 LINE。
- 總校主管綁定：管理員產生六碼綁定碼，總校主管對 LINE 機器人傳「綁定 ABC123」。
"""

import os
import re
import secrets
from datetime import datetime, timedelta, timezone

from services.leave_workflow_service import WEB_APP_URL, push_link_card
from services.teacher_service import supabase

ADMIN_LINE_USER_ID = os.getenv("ADMIN_LINE_USER_ID")

BOSS_KEY = "boss"
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE_VALID_DAYS = 3
MAX_TEXT_LENGTH = 2000


def verify_admin(authorization_header):
    """檢查前端帶來的 Supabase 登入憑證是不是管理員。"""

    if not authorization_header or not authorization_header.startswith("Bearer "):
        return None

    token = authorization_header.split(" ", 1)[1].strip()
    if not token:
        return None

    try:
        user_response = supabase.auth.get_user(token)
    except Exception as error:
        print("[SNACK] 驗證登入失敗：", error)
        return None

    user = getattr(user_response, "user", None)
    if not user:
        return None

    rows = (
        supabase.table("teachers")
        .select("id, chinese_name, role, status")
        .eq("auth_user_id", user.id)
        .limit(1)
        .execute()
    ).data or []

    if not rows or rows[0].get("role") != "admin":
        return None

    return rows[0]


def get_boss_recipient():
    rows = (
        supabase.table("line_recipients")
        .select("key, display_name, line_user_id, bound_at")
        .eq("key", BOSS_KEY)
        .limit(1)
        .execute()
    ).data or []
    return rows[0] if rows else None


def boss_status():
    boss = get_boss_recipient()
    return {
        "success": True,
        "boss_bound": bool(boss and boss.get("line_user_id")),
        "boss_bound_at": (boss or {}).get("bound_at"),
        "admin_ready": bool(ADMIN_LINE_USER_ID),
    }


def create_boss_binding_code():
    code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
    expires_at = datetime.now(timezone.utc) + timedelta(days=CODE_VALID_DAYS)

    supabase.table("line_recipient_binding_codes").insert({
        "recipient_key": BOSS_KEY,
        "binding_code": code,
        "expires_at": expires_at.isoformat(),
    }).execute()

    return {
        "success": True,
        "binding_code": code,
        "expires_at": expires_at.isoformat(),
    }


def unbind_boss():
    supabase.table("line_recipients").update({
        "line_user_id": None,
        "bound_at": None,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }).eq("key", BOSS_KEY).execute()
    return {"success": True}


def get_valid_recipient_binding_code(binding_code):
    rows = (
        supabase.table("line_recipient_binding_codes")
        .select("id, recipient_key, binding_code, expires_at, used_at")
        .eq("binding_code", binding_code.strip().upper())
        .is_("used_at", "null")
        .limit(1)
        .execute()
    ).data or []

    if not rows:
        return None

    binding = rows[0]
    expires_at = datetime.fromisoformat(binding["expires_at"].replace("Z", "+00:00"))
    if expires_at <= datetime.now(timezone.utc):
        return None

    return binding


def complete_recipient_binding(binding, line_user_id):
    now = datetime.now(timezone.utc).isoformat()

    supabase.table("line_recipients").upsert({
        "key": binding["recipient_key"],
        "line_user_id": line_user_id,
        "bound_at": now,
        "updated_at": now,
    }).execute()

    supabase.table("line_recipient_binding_codes").update({
        "used_at": now,
    }).eq("id", binding["id"]).execute()

    return get_boss_recipient()


def send_weekly_summary(text, month=None):
    text = (text or "").strip()
    if not text:
        return {"success": False, "message": "沒有內容可以傳送"}

    if len(text) > MAX_TEXT_LENGTH:
        text = text[:MAX_TEXT_LENGTH]

    lines = text.split("\n")
    title = lines[0].strip() or "點心每日總計"
    body_lines = lines[1:]
    while body_lines and not body_lines[0].strip():
        body_lines.pop(0)

    url = f"{WEB_APP_URL}/?page=snack"
    if month and re.fullmatch(r"\d{4}-\d{2}", str(month)):
        url += f"&month={month}"

    boss = get_boss_recipient()
    boss_line_user_id = (boss or {}).get("line_user_id")

    targets = []
    if ADMIN_LINE_USER_ID:
        targets.append(("me", ADMIN_LINE_USER_ID))
    if boss_line_user_id and boss_line_user_id != ADMIN_LINE_USER_ID:
        targets.append(("boss", boss_line_user_id))

    if not targets:
        return {"success": False, "message": "沒有可以傳送的 LINE 對象"}

    sent = []
    failed = []
    for name, line_user_id in targets:
        try:
            push_link_card(
                line_user_id,
                text,
                title,
                body_lines,
                "打開點心表",
                url,
            )
            sent.append(name)
        except Exception as error:
            print(f"[SNACK] 推播給 {name} 失敗：", error)
            failed.append(name)

    return {
        "success": len(sent) > 0,
        "sent": sent,
        "failed": failed,
        "boss_bound": bool(boss_line_user_id),
        "message": "" if sent else "LINE 傳送失敗",
    }


# =========================================================
# 素食學生（snack_student_settings.is_vegetarian）
# 資料表只開放後端讀寫，所以由這裡代管理員處理。
# =========================================================

def list_vegetarian_students(semester_id):
    if not semester_id:
        return {"success": False, "message": "缺少學期"}

    rows = (
        supabase.table("snack_student_settings")
        .select("student_id")
        .eq("semester_id", semester_id)
        .eq("is_vegetarian", True)
        .execute()
    ).data or []

    return {
        "success": True,
        "student_ids": [row["student_id"] for row in rows],
    }


def set_vegetarian_student(semester_id, student_id, is_vegetarian):
    if not semester_id or not student_id:
        return {"success": False, "message": "缺少學期或學生"}

    supabase.table("snack_student_settings").upsert(
        {
            "semester_id": semester_id,
            "student_id": student_id,
            "is_vegetarian": bool(is_vegetarian),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        on_conflict="semester_id,student_id",
    ).execute()

    return list_vegetarian_students(semester_id)
