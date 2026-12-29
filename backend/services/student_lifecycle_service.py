"""學生／班級的預約退出：最後上課日過了，把狀態改成退出（每天跑）。
最後上課日（left_at / withdrawn_on）當天還算在班，隔天才改。"""
from services.teacher_service import supabase


def apply_due(now):
    today = now.date().isoformat() if hasattr(now, "date") else str(now)[:10]
    done = {}
    r = supabase.table("class_students").update({"status": "LEFT"}).eq("status", "ACTIVE").lt("left_at", today).execute()
    done["class_students"] = len(r.data or [])
    r = supabase.table("english_class_students").update({"status": "LEFT"}).eq("status", "ACTIVE").lt("left_at", today).execute()
    done["english_class_students"] = len(r.data or [])
    r = supabase.table("course_class_students").update({"is_active": False}).eq("is_active", True).lt("left_at", today).execute()
    done["course_class_students"] = len(r.data or [])
    r = supabase.table("students").update({"student_status": "WITHDRAWN"}).eq("student_status", "ACTIVE").lt("withdrawn_on", today).execute()
    done["students"] = len(r.data or [])
    return done
