"""後端 API 的身分檢查：前端要帶 Supabase 登入憑證（Authorization: Bearer ...）。"""

from functools import wraps

from flask import request

from services.teacher_service import supabase


def get_request_user():
    """回傳登入中的在職老師／主管資料；沒登入或查不到就回 None。"""

    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return None

    token = header.split(" ", 1)[1].strip()
    if not token:
        return None

    try:
        user = getattr(supabase.auth.get_user(token), "user", None)
    except Exception as error:
        print("[AUTH] 驗證登入失敗：", error)
        return None

    if not user:
        return None

    rows = (
        supabase.table("teachers")
        .select("id, chinese_name, role, status")
        .eq("auth_user_id", user.id)
        .eq("status", "active")
        .limit(1)
        .execute()
    ).data or []

    return rows[0] if rows else None


def require_login(admin=False):
    """裝在 API 上：沒登入（或不是主管）就拒絕。"""

    def decorator(view):
        @wraps(view)
        def wrapper(*args, **kwargs):
            user = get_request_user()
            if not user:
                return {"success": False, "message": "請先登入"}, 401
            if admin and user.get("role") != "admin":
                return {"success": False, "message": "只有主管可以操作"}, 403
            request.workspace_user = user
            return view(*args, **kwargs)

        return wrapper

    return decorator
