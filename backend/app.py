import base64
import hashlib
import hmac
import json
import os
from datetime import datetime

from dotenv import load_dotenv

# 必須先載入 .env，再匯入會讀取環境變數的其他模組。
load_dotenv()

from flask import Flask, abort, jsonify, request
from flask_cors import CORS

from handlers.line_common import TAIPEI_TZ
from handlers.line_message_handler import handle_text_message
from handlers.line_postback_handler import handle_postback

from services import announcement_service

from services.line_service import (
    push_announcement_card,
    push_teacher_completion_card,
)

from services.teacher_assignment_service import (
    complete_teacher_assignment_by_member_id,
)

from services.leave_workflow_service import (
    notify_admin_submitted,
    notify_removed_substitutes,
    notify_substitutes_approved,
)

from services import evaluation_service
from services import snack_notify_service
from services import monthly_star_notify_service
from services import dinner_service
from services import camp_notify_service
from services import camp_homework_service
from services.auth_service import require_login


app = Flask(__name__)
CORS(app)

LINE_CHANNEL_SECRET = os.getenv("LINE_CHANNEL_SECRET")
ADMIN_LINE_USER_ID = os.getenv("ADMIN_LINE_USER_ID")


def verify_signature(body, signature):
    if not LINE_CHANNEL_SECRET or not signature:
        return False

    digest = hmac.new(
        LINE_CHANNEL_SECRET.encode("utf-8"),
        body,
        hashlib.sha256,
    ).digest()

    expected_signature = base64.b64encode(
        digest
    ).decode("utf-8")

    return hmac.compare_digest(
        expected_signature,
        signature,
    )


# =========================================================
# 老師任務｜網頁完成
# =========================================================

@app.route(
    "/api/teacher-assignments/<member_id>/complete",
    methods=["POST"],
)
@require_login()
def complete_teacher_assignment_from_web(
    member_id,
):
    # 老師只能回報自己的任務；主管不限
    user = request.workspace_user
    if user.get("role") != "admin":
        from services.teacher_service import supabase as _supabase

        rows = (
            _supabase.table("teacher_assignment_members")
            .select("teacher_id")
            .eq("id", member_id)
            .limit(1)
            .execute()
        ).data or []
        if not rows or str(rows[0].get("teacher_id")) != str(user.get("id")):
            return {"success": False, "message": "只能回報自己的任務"}, 403

    result = (
        complete_teacher_assignment_by_member_id(
            member_id
        )
    )

    if not result:
        return {
            "success": False,
            "message": (
                "任務不存在、已失效或無法完成。"
            ),
        }, 404

    if result.get("already_completed"):
        return {
            "success": True,
            "already_completed": True,
            "member": result.get("member"),
        }

    teacher = result.get("teacher") or {}

    teacher_name = (
        teacher.get("chinese_name")
        or teacher.get("english_name")
        or "老師"
    )

    title = (
        result.get("title")
        or "未命名任務"
    )

    completed_at_text = datetime.now(
        TAIPEI_TZ
    ).strftime(
        "%Y/%m/%d %H:%M"
    )

    try:
        push_teacher_completion_card(
            admin_line_user_id=
                ADMIN_LINE_USER_ID,
            teacher_name=teacher_name,
            member_id=member_id,
            title=title,
            completed_at_text=
                completed_at_text,
        )

    except Exception as error:
        print(
            "網頁完成任務推播主管失敗：",
            error,
        )

    return {
        "success": True,
        "already_completed": False,
        "member": result.get("member"),
    }


# =========================================================
# 教師考核｜事件通知、主管處理結果通知、逾期同步
# 內容一律由後端從資料庫讀取，前端只傳事件 id。
# =========================================================

@app.route(
    "/api/evaluation/events/<event_id>/notify",
    methods=["POST"],
)
@require_login(admin=True)
def evaluation_notify_event(event_id):
    try:
        result = evaluation_service.notify_event(event_id)
    except Exception as error:
        print("考核通知失敗：", error)
        return {"success": False, "message": str(error)}, 500

    return result, (200 if result.get("success") else 400)


@app.route(
    "/api/evaluation/events/<event_id>/notify-decision",
    methods=["POST"],
)
@require_login(admin=True)
def evaluation_notify_decision(event_id):
    try:
        result = evaluation_service.notify_decision(event_id)
    except Exception as error:
        print("考核處理結果通知失敗：", error)
        return {"success": False, "message": str(error)}, 500

    return result, (200 if result.get("success") else 400)


@app.route(
    "/api/evaluation/sync",
    methods=["POST"],
)
@require_login(admin=True)
def evaluation_sync():
    try:
        result = evaluation_service.sync_evaluation()
    except Exception as error:
        print("考核同步失敗：", error)
        return {"success": False, "message": str(error)}, 500

    return result, 200


# =========================================================
# 點心｜每週每日總計：按按鈕才推播給自己與總校主管（限管理員）
# =========================================================

@app.route(
    "/api/dinner/late-notify",
    methods=["POST"],
)
@require_login()
def dinner_late_notify():
    payload = request.get_json(silent=True) or {}
    try:
        result = dinner_service.notify_late_orders(
            payload.get("order_ids") or [],
            request.workspace_user,
        )
    except Exception as error:
        print("晚餐加訂通知失敗：", error)
        return {"success": False, "message": str(error)}, 500
    return result


@app.route(
    "/api/dinner/billing-push",
    methods=["POST"],
)
@require_login(admin=True)
def dinner_billing_push():
    payload = request.get_json(silent=True) or {}
    month = str(payload.get("month") or "")
    if len(month) != 7:
        return {"success": False, "message": "缺少月份"}, 400
    try:
        result = dinner_service.push_billing_summary(
            month, payload.get("file_path") or None, payload.get("file_name") or None
        )
    except Exception as error:
        print("月結推送失敗：", error)
        return {"success": False, "message": str(error)}, 500
    return result, (200 if result.get("success") else 400)


@app.route(
    "/api/dinner/summary",
    methods=["POST"],
)
@require_login(admin=True)
def dinner_summary():
    payload = request.get_json(silent=True) or {}
    try:
        text, count = dinner_service.build_day_summary(payload.get("date"))
    except Exception as error:
        return {"success": False, "message": str(error)}, 500
    return {"success": True, "text": text, "count": count}


@app.route(
    "/api/monthly-star/request-revision",
    methods=["POST"],
)
@require_login(admin=True)
def monthly_star_request_revision():
    payload = request.get_json(silent=True) or {}
    try:
        result = monthly_star_notify_service.request_revision(
            payload.get("entry_id"),
            payload.get("note"),
        )
    except Exception as error:
        print("每月一星退回失敗：", error)
        return {"success": False, "message": str(error)}, 500
    return result, (200 if result.get("success") else 400)


@app.route(
    "/api/snack/weekly-summary",
    methods=["POST"],
)
def snack_weekly_summary():
    admin = snack_notify_service.verify_admin(
        request.headers.get("Authorization", "")
    )
    if not admin:
        return {"success": False, "message": "只有管理員可以傳送"}, 403

    payload = request.get_json(silent=True) or {}

    try:
        result = snack_notify_service.send_weekly_summary(
            payload.get("text"),
            payload.get("month"),
        )
    except Exception as error:
        print("點心總計傳送失敗：", error)
        return {"success": False, "message": str(error)}, 500

    return result, (200 if result.get("success") else 400)


@app.route(
    "/api/snack/vegetarian",
    methods=["POST"],
)
def snack_vegetarian():
    admin = snack_notify_service.verify_admin(
        request.headers.get("Authorization", "")
    )
    if not admin:
        return {"success": False, "message": "只有管理員可以操作"}, 403

    payload = request.get_json(silent=True) or {}

    try:
        if payload.get("action") == "set":
            result = snack_notify_service.set_vegetarian_student(
                payload.get("semester_id"),
                payload.get("student_id"),
                payload.get("is_vegetarian"),
            )
        else:
            result = snack_notify_service.list_vegetarian_students(
                payload.get("semester_id")
            )
    except Exception as error:
        print("素食設定失敗：", error)
        return {"success": False, "message": str(error)}, 500

    return result, (200 if result.get("success") else 400)


@app.route(
    "/api/snack/boss-line",
    methods=["POST"],
)
def snack_boss_line():
    admin = snack_notify_service.verify_admin(
        request.headers.get("Authorization", "")
    )
    if not admin:
        return {"success": False, "message": "只有管理員可以操作"}, 403

    action = (request.get_json(silent=True) or {}).get("action")

    try:
        if action == "code":
            return snack_notify_service.create_boss_binding_code(), 200
        if action == "unbind":
            return snack_notify_service.unbind_boss(), 200
        return snack_notify_service.boss_status(), 200
    except Exception as error:
        print("總校主管 LINE 設定失敗：", error)
        return {"success": False, "message": str(error)}, 500


# =========================================================
# 請假流程｜老師送出 → 通知主管；主管確認 → 通知代理老師
# 內容一律由後端從資料庫讀取，前端只傳請假 id。
# =========================================================

@app.route(
    "/api/leave-requests/<request_id>/notify-submitted",
    methods=["POST"],
)
@require_login()
def leave_request_notify_submitted(request_id):
    try:
        result = notify_admin_submitted(
            request_id,
            ADMIN_LINE_USER_ID,
        )
    except Exception as error:
        print("請假送出通知主管失敗：", error)
        return {"success": False, "message": str(error)}, 500

    return result, (200 if result.get("success") else 400)


@app.route(
    "/api/leave-requests/<request_id>/notify-substitutes",
    methods=["POST"],
)
@require_login()
def leave_request_notify_substitutes(request_id):
    payload = request.get_json(silent=True) or {}

    try:
        result = notify_substitutes_approved(
            request_id,
            only_unacked=bool(payload.get("only_unacked")),
            item_ids=payload.get("item_ids") or None,
        )
    except Exception as error:
        print("代班通知失敗：", error)
        return {"success": False, "message": str(error)}, 500

    return result, (200 if result.get("success") else 400)


@app.route(
    "/api/leave-requests/<request_id>/notify-removed",
    methods=["POST"],
)
@require_login()
def leave_request_notify_removed(request_id):
    payload = request.get_json(silent=True) or {}

    try:
        result = notify_removed_substitutes(
            request_id,
            teacher_ids=payload.get("teacher_ids") or [],
            item_ids=payload.get("item_ids") or [],
            reason=(
                "cancelled"
                if payload.get("reason") == "cancelled"
                else "changed"
            ),
        )
    except Exception as error:
        print("代班異動通知失敗：", error)
        return {"success": False, "message": str(error)}, 500

    return result, (200 if result.get("success") else 400)


# =========================================================
# 公告簽收｜正式發送 LINE 公告
# =========================================================

@app.route(
    "/api/announcements/<announcement_id>/send",
    methods=["POST"],
)
@require_login(admin=True)
def send_announcement_to_line(
    announcement_id,
):
    """
    將已建立的公告個別 Push 給指定老師。

    規則：
    1. 先讀取公告與 recipients。
    2. 只發給有 LINE userId 的指定老師。
    3. 至少一位老師成功收到後，才標記公告 sent，
       並由 service 建立 sent_at / 12 小時 deadline_at。
    4. 回傳逐位老師的發送結果，方便 Workspace 顯示失敗名單。
    """

    try:
        announcement = (
            announcement_service
            .get_announcement(
                announcement_id
            )
        )

        if not announcement:
            return jsonify({
                "success": False,
                "message": "找不到這則公告",
            }), 404

        if announcement.get("status") == "sent":
            return jsonify({
                "success": False,
                "message": "這則公告已經發送過了",
            }), 400

        recipients = (
            announcement_service
            .get_announcement_recipients(
                announcement_id
            )
        )

        if not recipients:
            return jsonify({
                "success": False,
                "message": "這則公告沒有指定收件老師",
            }), 400

        title = (
            announcement.get("title")
            or "工作公告"
        )

        content = (
            announcement.get("content")
            or ""
        )

        # 先用預計期限顯示在 LINE 卡片。
        # 正式 sent_at / deadline_at 會在至少一位 Push 成功後寫入。
        from datetime import timedelta

        planned_deadline = (
            datetime.now(TAIPEI_TZ)
            + timedelta(hours=12)
        ).isoformat()

        sent_results = []
        successful_count = 0

        for recipient in recipients:
            teacher = (
                recipient.get("teachers")
                or {}
            )

            line_user_id = (
                teacher.get("line_user_id")
            )

            teacher_name = (
                teacher.get("chinese_name")
                or teacher.get("english_name")
                or "老師"
            )

            recipient_id = str(
                recipient.get("id")
                or ""
            )

            if not line_user_id:
                sent_results.append({
                    "recipient_id": recipient_id,
                    "teacher_name": teacher_name,
                    "success": False,
                    "message": "老師尚未綁定 LINE",
                })
                continue

            try:
                push_announcement_card(
                    line_user_id=line_user_id,
                    teacher_name=teacher_name,
                    recipient_id=recipient_id,
                    title=title,
                    content=content,
                    deadline_at=planned_deadline,
                )

                successful_count += 1

                sent_results.append({
                    "recipient_id": recipient_id,
                    "teacher_name": teacher_name,
                    "success": True,
                })

            except Exception as error:
                print(
                    "[ANNOUNCEMENT] "
                    f"LINE Push 失敗｜{teacher_name}：",
                    error,
                )

                sent_results.append({
                    "recipient_id": recipient_id,
                    "teacher_name": teacher_name,
                    "success": False,
                    "message": str(error),
                })

        if successful_count == 0:
            return jsonify({
                "success": False,
                "message": "公告未成功發送給任何老師",
                "results": sent_results,
            }), 502

        sent_announcement = (
            announcement_service
            .mark_announcement_sent(
                announcement_id
            )
        )

        return jsonify({
            "success": True,
            "announcement":
                sent_announcement,
            "sent_count":
                successful_count,
            "failed_count":
                len(recipients)
                - successful_count,
            "results":
                sent_results,
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "message": str(error),
        }), 400

    except Exception as error:
        print(
            "[ANNOUNCEMENT] "
            "正式發送公告失敗：",
            error,
        )

        return jsonify({
            "success": False,
            "message": "發送公告失敗",
        }), 500


# =========================================================
# 公告簽收｜提醒尚未確認老師
# =========================================================

@app.route(
    "/api/announcements/<announcement_id>/remind",
    methods=["POST"],
)
@require_login(admin=True)
def remind_unconfirmed_announcement_recipients(
    announcement_id,
):
    """
    再次 Push 同一則公告給尚未確認的老師。
    不修改原本 sent_at / deadline_at。
    """

    try:
        announcement = (
            announcement_service
            .get_announcement(
                announcement_id
            )
        )

        if not announcement:
            return jsonify({
                "success": False,
                "message": "找不到這則公告",
            }), 404

        if announcement.get("status") != "sent":
            return jsonify({
                "success": False,
                "message": "只有已發送的公告可以再次提醒",
            }), 400

        recipients = (
            announcement_service
            .get_unconfirmed_recipients(
                announcement_id
            )
        )

        if not recipients:
            return jsonify({
                "success": True,
                "message": "所有老師都已完成確認",
                "sent_count": 0,
                "failed_count": 0,
                "results": [],
            })

        title = announcement.get("title") or "工作公告"
        content = announcement.get("content") or ""
        original_deadline = announcement.get("deadline_at")

        sent_results = []
        successful_count = 0

        for recipient in recipients:
            teacher = recipient.get("teachers") or {}
            line_user_id = teacher.get("line_user_id")
            teacher_id = (
                recipient.get("teacher_id")
                or teacher.get("id")
            )
            teacher_name = (
                teacher.get("chinese_name")
                or teacher.get("english_name")
                or "老師"
            )
            recipient_id = str(recipient.get("id") or "")

            if not line_user_id:
                sent_results.append({
                    "recipient_id": recipient_id,
                    "teacher_id": teacher_id,
                    "teacher_name": teacher_name,
                    "success": False,
                    "message": "老師尚未綁定 LINE",
                })
                continue

            try:
                push_announcement_card(
                    line_user_id=line_user_id,
                    teacher_name=teacher_name,
                    recipient_id=recipient_id,
                    title=title,
                    content=content,
                    deadline_at=original_deadline,
                )

                announcement_service.record_reminder(
                    announcement_id,
                    teacher_id,
                )

                successful_count += 1
                sent_results.append({
                    "recipient_id": recipient_id,
                    "teacher_id": teacher_id,
                    "teacher_name": teacher_name,
                    "success": True,
                })

            except Exception as error:
                print(
                    "[ANNOUNCEMENT] "
                    f"提醒 Push 失敗｜{teacher_name}：",
                    error,
                )
                sent_results.append({
                    "recipient_id": recipient_id,
                    "teacher_id": teacher_id,
                    "teacher_name": teacher_name,
                    "success": False,
                    "message": str(error),
                })

        failed_count = len(recipients) - successful_count

        if successful_count == 0:
            return jsonify({
                "success": False,
                "message": "提醒未成功發送給任何老師",
                "sent_count": 0,
                "failed_count": failed_count,
                "results": sent_results,
            }), 502

        return jsonify({
            "success": True,
            "message": f"已提醒 {successful_count} 位尚未確認的老師",
            "sent_count": successful_count,
            "failed_count": failed_count,
            "deadline_at": original_deadline,
            "results": sent_results,
        })

    except Exception as error:
        print(
            "[ANNOUNCEMENT] 提醒未確認老師失敗：",
            error,
        )
        return jsonify({
            "success": False,
            "message": "提醒未確認老師失敗",
        }), 500


# =========================================================
# 公告簽收｜刪除公告
# =========================================================

@app.route(
    "/api/announcements/<announcement_id>",
    methods=["DELETE"],
)
@require_login(admin=True)
def delete_announcement(
    announcement_id,
):
    """
    刪除指定公告。

    announcement_reminders 與 announcement_recipients
    先依公告 ID 清除，再刪除 announcements 主資料。
    適合清除測試、誤發或不需要保留的公告。
    """

    try:
        announcement = (
            announcement_service
            .get_announcement(
                announcement_id
            )
        )

        if not announcement:
            return jsonify({
                "success": False,
                "message": "找不到這則公告",
            }), 404

        supabase_client = (
            announcement_service
            .supabase
        )

        (
            supabase_client
            .table(
                "announcement_reminders"
            )
            .delete()
            .eq(
                "announcement_id",
                announcement_id,
            )
            .execute()
        )

        (
            supabase_client
            .table(
                "announcement_recipients"
            )
            .delete()
            .eq(
                "announcement_id",
                announcement_id,
            )
            .execute()
        )

        (
            supabase_client
            .table("announcements")
            .delete()
            .eq(
                "id",
                announcement_id,
            )
            .execute()
        )

        return jsonify({
            "success": True,
            "message": "公告已刪除",
            "announcement_id":
                announcement_id,
        })

    except Exception as error:
        print(
            "[ANNOUNCEMENT] "
            "刪除公告失敗：",
            error,
        )

        return jsonify({
            "success": False,
            "message": "刪除公告失敗",
        }), 500


# =========================================================
# 公告簽收｜老師公告頁
# =========================================================

@app.route(
    "/api/announcements/<access_token>",
    methods=["GET"],
)
def get_announcement_for_recipient(
    access_token,
):
    try:
        recipient = (
            announcement_service
            .get_recipient_by_token(
                access_token
            )
        )

        if not recipient:
            return jsonify({
                "success": False,
                "message": "找不到這則公告",
            }), 404

        # 第一次開啟公告時留下 opened_at
        recipient = (
            announcement_service
            .mark_opened(
                access_token
            )
        )

        announcement = (
            recipient.get(
                "announcements"
            )
            or {}
        )

        teacher = (
            recipient.get(
                "teachers"
            )
            or {}
        )

        teacher_name = (
            teacher.get("chinese_name")
            or teacher.get("english_name")
            or teacher.get("name")
            or "老師"
        )

        return jsonify({
            "success": True,
            "announcement": {
                "id":
                    announcement.get("id"),
                "title":
                    announcement.get("title"),
                "content":
                    announcement.get("content"),
                "status":
                    announcement.get("status"),
                "sent_at":
                    announcement.get("sent_at"),
                "deadline_at":
                    announcement.get(
                        "deadline_at"
                    ),
            },
            "recipient": {
                "id":
                    recipient.get("id"),
                "teacher_id":
                    recipient.get(
                        "teacher_id"
                    ),
                "teacher_name":
                    teacher_name,
                "opened_at":
                    recipient.get(
                        "opened_at"
                    ),
                "scroll_completed_at":
                    recipient.get(
                        "scroll_completed_at"
                    ),
                "confirmed_at":
                    recipient.get(
                        "confirmed_at"
                    ),
            },
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "message": str(error),
        }), 400

    except Exception as error:
        print(
            "[ANNOUNCEMENT] "
            "讀取公告失敗：",
            error,
        )

        return jsonify({
            "success": False,
            "message": "讀取公告失敗",
        }), 500


@app.route(
    (
        "/api/announcements/"
        "<access_token>/scroll-complete"
    ),
    methods=["POST"],
)
def announcement_scroll_complete(
    access_token,
):
    try:
        recipient = (
            announcement_service
            .mark_scroll_completed(
                access_token
            )
        )

        return jsonify({
            "success": True,
            "scroll_completed_at":
                recipient.get(
                    "scroll_completed_at"
                ),
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "message": str(error),
        }), 400

    except Exception as error:
        print(
            "[ANNOUNCEMENT] "
            "更新閱讀狀態失敗：",
            error,
        )

        return jsonify({
            "success": False,
            "message": (
                "更新公告閱讀狀態失敗"
            ),
        }), 500


@app.route(
    (
        "/api/announcements/"
        "<access_token>/confirm"
    ),
    methods=["POST"],
)
def confirm_announcement(
    access_token,
):
    try:
        recipient = (
            announcement_service
            .confirm_announcement(
                access_token
            )
        )

        return jsonify({
            "success": True,
            "confirmed_at":
                recipient.get(
                    "confirmed_at"
                ),
            "message":
                "✅ 已完成確認",
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "message": str(error),
        }), 400

    except Exception as error:
        print(
            "[ANNOUNCEMENT] "
            "公告確認失敗：",
            error,
        )

        return jsonify({
            "success": False,
            "message": "公告確認失敗",
        }), 500


# =========================================================
# 基本健康檢查
# =========================================================

@app.route(
    "/",
    methods=["GET"],
)
def home():
    return (
        "BEAST Workspace backend "
        "is running."
    )


# =========================================================
# LINE Webhook
# =========================================================

@app.route(
    "/line/webhook",
    methods=["POST"],
)
def line_webhook():
    body = request.get_data()

    signature = request.headers.get(
        "X-Line-Signature"
    )

    if not verify_signature(
        body,
        signature,
    ):
        print(
            "LINE 簽章驗證失敗"
        )
        abort(400)

    json_body = json.loads(
        body.decode("utf-8")
    )

    events = json_body.get(
        "events",
        [],
    )

    for event in events:
        event_type = event.get(
            "type"
        )

        line_user_id = (
            event
            .get(
                "source",
                {},
            )
            .get("userId")
        )

        print(
            "===== EVENT ====="
        )

        print(
            json.dumps(
                event,
                indent=2,
                ensure_ascii=False,
            )
        )

        # LINE 按鈕 / postback
        if event_type == "postback":
            handle_postback(
                event
            )
            continue

        # 非文字訊息先忽略
        if event_type != "message":
            continue

        message = event.get(
            "message",
            {},
        )

        if (
            message.get("type")
            != "text"
        ):
            continue

        text = message.get(
            "text",
            "",
        )

        reply_token = event.get(
            "replyToken"
        )

        print(
            "使用者輸入：",
            text,
        )

        if reply_token:
            handle_text_message(
                text,
                reply_token,
                line_user_id,
            )

    return "OK"



@app.route("/api/camp/send-schedule", methods=["POST"])
@require_login(admin=True)
def camp_send_schedule():
    """主管按「LINE 發送班表」：每位系統老師收到自己的營隊班表。preview=true 只回傳會收到的人。"""
    payload = request.get_json(silent=True) or {}
    camp_id = str(payload.get("camp_id") or "")
    if not camp_id:
        return {"success": False, "message": "缺少營隊"}, 400
    me = request.workspace_user.get("id")
    if payload.get("test"):
        return camp_notify_service.send_test(camp_id, me, str(payload.get("staff_id") or "") or None)
    if payload.get("preview"):
        people = camp_notify_service.recipients_preview(camp_id, exclude_teacher_id=me)
        return {"success": True, "people": people, "names": [p["name"] for p in people]}
    return camp_notify_service.send_full_schedule(camp_id, exclude_teacher_id=me)


# ---------------------------------------------------------
# 寒假作業登記（老師專屬連結，不用登入）
# ---------------------------------------------------------
def _hw_public_base():
    return os.getenv("API_PUBLIC_URL", "https://beast-workspace-api.onrender.com").rstrip("/")


def _hw_resp(resp, status=200):
    from flask import make_response

    r = make_response(resp, status)
    r.headers["Cache-Control"] = "no-store"
    r.headers["X-Robots-Tag"] = "noindex"
    r.headers["Referrer-Policy"] = "no-referrer"
    return r


@app.route("/api/bus-fee/boss-access", methods=["GET", "POST"])
@require_login(admin=True)
def bus_fee_boss_access():
    """主管開關：總校主管（檢視帳號）能不能看遊覽車費用。"""
    from services import bus_fee_service

    enabled = None
    if request.method == "POST":
        enabled = bool((request.get_json(silent=True) or {}).get("enabled"))
    body, status = bus_fee_service.boss_access(enabled)
    return body, status


@app.route("/api/bus-fee/push", methods=["POST"])
@require_login(admin=True)
def bus_fee_push():
    """鎖單後推 LINE 給主管和總校主管。"""
    from services import bus_fee_service

    body, status = bus_fee_service.push_month(str((request.get_json(silent=True) or {}).get("month") or ""))
    return body, status


@app.route("/api/bus-fee/payment", methods=["POST"])
def bus_fee_payment():
    """填遊覽車費用的匯款日期：主管或有權限的總校主管。"""
    from services import bus_fee_service

    header = request.headers.get("Authorization", "")
    token = header.split(" ", 1)[1].strip() if header.startswith("Bearer ") else ""
    if not token:
        return {"success": False, "message": "請先登入"}, 401
    viewer = bus_fee_service.viewer_from_token(token)
    if not viewer:
        return {"success": False, "message": "沒有遊覽車費用權限"}, 403
    payload = request.get_json(silent=True) or {}
    body, status = bus_fee_service.report_payment(str(payload.get("month") or ""), payload.get("paid_on") or "", "總校主管")
    return body, status


def _xlsx_response(data, filename):
    from urllib.parse import quote

    from flask import Response

    r = Response(data, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    r.headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(filename)}"
    r.headers["Cache-Control"] = "no-store"
    r.headers["X-Robots-Tag"] = "noindex"
    return r


@app.route("/api/bus-fee/xlsx", methods=["POST"])
def bus_fee_xlsx():
    """主管或有權限的總校主管：用畫面上算好的資料產生 Excel。"""
    from services import bus_fee_excel, bus_fee_service
    from services.auth_service import get_request_user

    user = get_request_user()
    if not (user and user.get("role") == "admin"):
        header = request.headers.get("Authorization", "")
        token = header.split(" ", 1)[1].strip() if header.startswith("Bearer ") else ""
        if not token or not bus_fee_service.viewer_from_token(token):
            return {"success": False, "message": "沒有權限"}, 403
    p = request.get_json(silent=True) or {}
    month = str(p.get("month") or "")
    if len(month) != 7:
        return {"success": False, "message": "月份不正確"}, 400
    data, name = bus_fee_excel.build(month, p.get("days") or [], p.get("taxis") or [], p.get("prices") or {})
    return _xlsx_response(data, name)


@app.route("/bus/<token>/xlsx", methods=["GET"])
def bus_vendor_xlsx(token):
    from services import bus_fee_excel, bus_fee_service

    if not bus_fee_service.get_link(token):
        return _hw_resp(jsonify({"success": False, "message": "連結已失效"}), 404)
    month = request.args.get("month") or ""
    m = next((x for x in bus_fee_service.vendor_data()["months"] if x["month"] == month), None)
    if not m:
        return _hw_resp(jsonify({"success": False, "message": "找不到這個月"}), 404)
    data, name = bus_fee_excel.build(month, m["days"], m["taxis"], m["prices"])
    return _xlsx_response(data, name)


@app.route("/bus/<token>", methods=["GET"])
def bus_vendor_page(token):
    from flask import Response
    from services import bus_fee_service

    if not bus_fee_service.get_link(token):
        return _hw_resp(Response("<!doctype html><meta charset=utf-8><meta name=robots content=noindex><meta name=viewport content='width=device-width,initial-scale=1'><p style='font-family:sans-serif;padding:24px'>這個連結已經失效，請跟倍思學院拿新的連結。</p>", mimetype="text/html"), 404)
    return _hw_resp(Response(bus_fee_service.PAGE, mimetype="text/html"))


@app.route("/bus/<token>/data", methods=["GET"])
def bus_vendor_data(token):
    from services import bus_fee_service

    if not bus_fee_service.get_link(token):
        return _hw_resp(jsonify({"success": False, "message": "連結已失效"}), 404)
    return _hw_resp(jsonify({"success": True, **bus_fee_service.vendor_data()}))


@app.route("/camp/hw/<token>", methods=["GET"])
def camp_hw_page(token):
    from flask import Response
    from services.camp_homework_page import PAGE

    if not camp_homework_service.get_link(token):
        return _hw_resp(Response("<!doctype html><meta charset=utf-8><meta name=robots content=noindex><meta name=viewport content='width=device-width,initial-scale=1'><p style='font-family:sans-serif;padding:24px'>這個連結已經失效，請跟秋萍老師拿新的連結。</p>", mimetype="text/html"), 404)
    return _hw_resp(Response(PAGE, mimetype="text/html"))


@app.route("/camp/hw/<token>/data", methods=["GET"])
def camp_hw_data(token):
    link = camp_homework_service.get_link(token)
    if not link:
        return _hw_resp(jsonify({"success": False, "message": "連結已失效"}), 404)
    return _hw_resp(jsonify({"success": True, **camp_homework_service.page_data(link, request.args.get("date"))}))


@app.route("/camp/hw/<token>/save", methods=["POST"])
def camp_hw_save(token):
    link = camp_homework_service.get_link(token)
    if not link:
        return _hw_resp(jsonify({"success": False, "message": "連結已失效"}), 404)
    result = camp_homework_service.save(link, request.get_json(silent=True) or {})
    return _hw_resp(jsonify(result), 200 if result.get("success") else 400)


@app.route("/camp/hw/<token>/record", methods=["POST"])
def camp_hw_record(token):
    link = camp_homework_service.get_link(token)
    if not link:
        return _hw_resp(jsonify({"success": False, "message": "連結已失效"}), 404)
    result = camp_homework_service.add_record(link, request.get_json(silent=True) or {})
    return _hw_resp(jsonify(result), 200 if result.get("success") else 400)


@app.route("/camp/hw/<token>/record/delete", methods=["POST"])
def camp_hw_record_delete(token):
    link = camp_homework_service.get_link(token)
    if not link:
        return _hw_resp(jsonify({"success": False, "message": "連結已失效"}), 404)
    result = camp_homework_service.delete_record(link, str((request.get_json(silent=True) or {}).get("id") or ""))
    return _hw_resp(jsonify(result), 200 if result.get("success") else 400)


@app.route("/camp/hw/<token>/copy-from", methods=["GET"])
def camp_hw_copy_from(token):
    link = camp_homework_service.get_link(token)
    if not link:
        return _hw_resp(jsonify({"success": False, "message": "連結已失效"}), 404)
    return _hw_resp(jsonify({"success": True, "list": camp_homework_service.copy_candidates(link, str(request.args.get("student_id") or ""))}))


@app.route("/camp/hw/<token>/copy", methods=["POST"])
def camp_hw_copy(token):
    link = camp_homework_service.get_link(token)
    if not link:
        return _hw_resp(jsonify({"success": False, "message": "連結已失效"}), 404)
    p = request.get_json(silent=True) or {}
    result = camp_homework_service.copy_items(link, str(p.get("from_id") or ""), str(p.get("to_id") or ""), str(p.get("date") or ""))
    return _hw_resp(jsonify(result), 200 if result.get("success") else 400)


@app.route("/api/camp/hw-links", methods=["POST"])
@require_login(admin=True)
def camp_hw_links():
    """主管：取得（沒有就產生）每位工作人員的作業登記連結；reset_staff_id 會停用舊的再產生新的。"""
    p = request.get_json(silent=True) or {}
    camp_id = str(p.get("camp_id") or "")
    if not camp_id:
        return {"success": False, "message": "缺少營隊"}, 400
    if p.get("reset_staff_id"):
        camp_homework_service.reset_link(camp_id, str(p["reset_staff_id"]))
    links = camp_homework_service.ensure_links(camp_id, _hw_public_base())
    if links is None:
        return {"success": False, "message": "找不到這個營隊"}, 404
    me = request.workspace_user.get("id")
    mine = next((l["url"] for l in links if l.get("teacher_id") and l["teacher_id"] == me), None)
    return {"success": True, "links": links, "mine": mine}


@app.route("/api/makeup/discuss-resolve", methods=["POST"])
@require_login(admin=True)
def makeup_discuss_resolve():
    """主管處理「需要商討」的補課：照原時間／改時間／取消，並 LINE 通知安親老師。"""
    from services import makeup_import_notify_service

    p = request.get_json(silent=True) or {}
    result = makeup_import_notify_service.resolve_discussion(
        str(p.get("id") or ""),
        str(p.get("action") or ""),
        request.workspace_user.get("id"),
        p.get("date"),
        p.get("start"),
        p.get("end"),
    )
    return result, 200 if result.get("success") else 400


@app.route("/api/camp/hw-links/send", methods=["POST"])
@require_login(admin=True)
def camp_hw_links_send():
    """主管：現在用 LINE 把登記連結傳給系統裡的老師（preview=True 只回傳會收到的人）。"""
    from services import camp_notify_service

    p = request.get_json(silent=True) or {}
    camp_id = str(p.get("camp_id") or "")
    if not camp_id:
        return {"success": False, "message": "缺少營隊"}, 400
    result = camp_notify_service.send_hw_links(camp_id, _hw_public_base(), preview=bool(p.get("preview")), exclude_teacher_id=request.workspace_user.get("id"))
    return result, 200 if result.get("success") else 400


@app.route("/api/dinner/boss-access", methods=["GET", "POST"])
@require_login(admin=True)
def dinner_boss_access():
    """主管開關：總校主管（綁定的檢視帳號）能不能登入查看晚餐月結。"""
    sb = dinner_service.supabase
    rows = sb.table("line_recipients").select("viewer_id").eq("key", "boss").limit(1).execute().data or []
    viewer_id = rows[0].get("viewer_id") if rows else None
    if not viewer_id:
        return {"success": False, "message": "總校主管還沒連結檢視帳號"}, 400
    if request.method == "POST":
        enabled = bool((request.get_json(silent=True) or {}).get("enabled"))
        existing = sb.table("workspace_viewer_permissions").select("id").eq("viewer_id", viewer_id).eq("module_key", "dinner").limit(1).execute().data or []
        if existing:
            sb.table("workspace_viewer_permissions").update({"can_view": enabled}).eq("id", existing[0]["id"]).execute()
        elif enabled:
            sb.table("workspace_viewer_permissions").insert({"viewer_id": viewer_id, "module_key": "dinner", "can_view": True}).execute()
    perm = sb.table("workspace_viewer_permissions").select("can_view").eq("viewer_id", viewer_id).eq("module_key", "dinner").limit(1).execute().data or []
    viewer = sb.table("workspace_viewers").select("display_name, username").eq("id", viewer_id).limit(1).execute().data or [{}]
    return {
        "success": True,
        "enabled": bool(perm and perm[0].get("can_view")),
        "name": viewer[0].get("display_name"),
        "username": viewer[0].get("username"),
    }


@app.route("/api/dinner/payment-report", methods=["POST"])
def dinner_payment_report():
    """檢視帳號（有晚餐月結權限）在系統裡填匯款日期。"""
    header = request.headers.get("Authorization", "")
    token = header.split(" ", 1)[1].strip() if header.startswith("Bearer ") else ""
    if not token:
        return {"success": False, "message": "請先登入"}, 401
    try:
        user = getattr(dinner_service.supabase.auth.get_user(token), "user", None)
    except Exception:  # noqa: BLE001
        user = None
    if not user:
        return {"success": False, "message": "請先登入"}, 401
    viewers = (
        dinner_service.supabase.table("workspace_viewers").select("id, display_name, is_active").eq("auth_user_id", user.id).limit(1).execute().data
        or []
    )
    if not viewers or not viewers[0].get("is_active"):
        return {"success": False, "message": "沒有權限"}, 403
    perm = (
        dinner_service.supabase.table("workspace_viewer_permissions")
        .select("can_view").eq("viewer_id", viewers[0]["id"]).eq("module_key", "dinner").limit(1).execute().data
        or []
    )
    if not perm or not perm[0].get("can_view"):
        return {"success": False, "message": "沒有晚餐月結權限"}, 403
    payload = request.get_json(silent=True) or {}
    month = str(payload.get("month") or "")
    payee = str(payload.get("payee") or "")
    if len(month) != 7 or not payee:
        return {"success": False, "message": "資料不完整"}, 400
    link = {"month": month, "who": "總校主管"}
    changed = dinner_service.save_pay_report(link, {payee: payload.get("paid_on") or ""}, only=[payee])
    return {"success": True, "changed": len(changed)}

# ---------------------------------------------------------
# 晚餐月結：匯款回報頁（不用登入，LINE 卡片上的專屬連結）
# ---------------------------------------------------------
def _pay_page(title, body):
    from flask import Response

    html = f"""<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>{title}</title>
<style>
*{{box-sizing:border-box}}
body{{margin:0;font-family:-apple-system,"PingFang TC","Noto Sans TC",sans-serif;background:#f6f1e6;color:#24324a;-webkit-text-size-adjust:100%}}
.wrap{{max-width:480px;margin:0 auto;padding:20px 16px calc(110px + env(safe-area-inset-bottom))}}
.hero{{background:#1f3563;color:#fff;border-radius:18px;padding:18px 18px 16px;margin-bottom:14px}}
.hero h1{{font-size:20px;margin:0}} .hero .sub{{opacity:.8;font-size:13px;margin-top:4px}}
.hero .sum{{display:flex;justify-content:space-between;margin-top:14px;font-size:14px}}
.hero .sum b{{font-size:22px;display:block;margin-top:2px}}
.list{{background:#fff;border-radius:16px;overflow:hidden;border:1px solid #ece3cf}}
.row{{padding:14px 16px;border-top:1px solid #f1ebdd}} .row:first-child{{border-top:0}}
.top{{display:flex;align-items:baseline;justify-content:space-between;gap:8px}}
.name{{font-size:17px;font-weight:700}} .amt{{font-size:17px;font-weight:700;color:#2f7a55;white-space:nowrap}}
.bottom{{display:flex;align-items:center;gap:8px;margin-top:10px}}
.pill{{font-size:12px;font-weight:700;padding:3px 9px;border-radius:999px;white-space:nowrap}}
.pill.no{{background:#fdecec;color:#b42318}} .pill.yes{{background:#e7f5ec;color:#1f7a45}}
.date{{position:relative;flex:1;min-width:0}}
.date input{{-webkit-appearance:none;appearance:none;display:block;width:100%;height:40px;border:1px solid #d9cfb8;border-radius:10px;background:#fbf9f4;font-size:16px;color:#24324a;padding:0 10px;text-align:left}}
.date input::-webkit-date-and-time-value{{text-align:left}}
.mini{{border:0;background:#eef2f8;color:#1f3563;font-size:13px;font-weight:600;border-radius:10px;height:40px;padding:0 10px;white-space:nowrap}}
.mini.x{{background:none;color:#b42318;padding:0 4px}}
.bar{{position:fixed;left:0;right:0;bottom:0;padding:12px 16px calc(12px + env(safe-area-inset-bottom));background:linear-gradient(transparent,#f6f1e6 30%)}}
.bar button{{display:block;width:100%;max-width:448px;margin:0 auto;height:52px;font-size:18px;font-weight:700;border:0;border-radius:14px;background:#1f3563;color:#fff;box-shadow:0 6px 16px rgba(31,53,99,.25)}}
.ok{{background:#e7f5ec;color:#1f7a45;border-radius:12px;padding:12px 14px;font-size:15px;margin-bottom:12px;font-weight:600}}
.acct{{display:block;text-align:center;margin-top:14px;padding:12px;border-radius:12px;background:rgba(37,108,172,.1);color:#1b5285;font-weight:700;text-decoration:none;font-size:15px}}
.note{{font-size:12px;color:#8a8170;text-align:center;margin-top:14px;line-height:1.6}}
</style></head><body><div class="wrap">{body}</div></body></html>"""
    resp = Response(html, mimetype="text/html")
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["X-Robots-Tag"] = "noindex"
    return resp


@app.route("/dinner/pay/<token>", methods=["GET", "POST"])
def dinner_pay_page(token):
    from html import escape
    from datetime import date as _date

    link = dinner_service.get_pay_link(token)
    if not link:
        return _pay_page("連結已失效", "<div class='hero'><h1>這個連結已經失效</h1><div class='sub'>請跟秋萍老師拿新的月結卡片。</div></div>"), 404
    month = link["month"]
    m_label = int(month.split("-")[1])
    start, _end, last_friday = dinner_service.billing_range(month)
    saved_msg = ""
    if request.method == "POST":
        form = {}
        i = 0
        while f"n_{i}" in request.form:
            form[request.form.get(f"n_{i}")] = request.form.get(f"d_{i}", "")
            i += 1
        changed = dinner_service.save_pay_report(link, form)
        saved_msg = "<div class='ok'>✅ 已送出，秋萍老師會收到通知</div>" if changed else "<div class='ok'>沒有變更</div>"
    items = dinner_service.load_pay_items(month)
    from zoneinfo import ZoneInfo
    today = datetime.now(ZoneInfo("Asia/Taipei")).date().isoformat()
    total = sum(int(it["amount"]) for it in items)
    paid = sum(int(it["amount"]) for it in items if it.get("paid_on"))
    rows = []
    for i, it in enumerate(items):
        name = escape(it["payee"])
        shown = escape(it.get("label") or it["payee"])
        value = escape(str(it["paid_on"])) if it.get("paid_on") else ""
        pill = "<span class='pill yes'>已匯</span>" if value else "<span class='pill no'>未匯</span>"
        rows.append(
            f"""<div class="row"><div class="top"><span class="name">{shown}</span><span class="amt">{int(it['amount']):,} 元</span></div>
<input type="hidden" name="n_{i}" value="{name}">
<div class="bottom">{pill}
<div class="date"><input type="date" name="d_{i}" id="d_{i}" value="{value}" aria-label="匯款日期"></div>
<button type="button" class="mini" onclick="document.getElementById('d_{i}').value='{today}'">今天</button>
<button type="button" class="mini x" onclick="document.getElementById('d_{i}').value=''">清除</button>
</div></div>"""
        )
    body = f"""<div class="hero"><h1>🍱 {m_label} 月晚餐匯款回報</h1>
<div class="sub">帳期 {start.month}/{start.day}～{last_friday.month}/{last_friday.day}</div>
<div class="sum"><span>應付合計<b>{total:,} 元</b></span><span style="text-align:right">已匯<b>{paid:,} 元</b></span></div></div>
{saved_msg}<form method="post" novalidate><div class="list">{''.join(rows) or '<div class="row">這期沒有要付款的項目。</div>'}</div>
<a class="acct" href="{dinner_service.WEB_APP_URL}/?page=dinner&tab=month">查看匯款帳號（需登入）</a>
<div class="note">匯了哪筆就選日期，還沒匯的空著；可以分次填。<br>此連結僅供本期使用，請勿轉傳。</div>
<div class="bar"><button type="submit">送出</button></div></form>"""
    return _pay_page(f"{m_label} 月晚餐匯款回報", body)


@app.route("/dinner/vendor/<token>", methods=["GET"])
def dinner_vendor_page(token):
    from html import escape
    from datetime import timedelta
    from zoneinfo import ZoneInfo

    found = dinner_service.get_vendor_by_token(token)
    if not found:
        return _pay_page("連結無效", "<div class='hero'><h1>這個連結已經失效</h1><div class='sub'>請跟倍思學院四維分校聯絡。</div></div>"), 404
    vendor = found["vendor"]
    if not found["active"]:
        return _pay_page("連結已停用", "<div class='hero'><h1>這個查詢頁已停用</h1><div class='sub'>請跟倍思學院四維分校聯絡。</div></div>"), 403

    today = datetime.now(ZoneInfo("Asia/Taipei")).date()
    friday = today + timedelta(days=(4 - today.weekday()))
    y, m = friday.year, friday.month
    months = []
    for _ in range(6):
        months.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12

    weekdays = "一二三四五六日"
    cards = []
    for i, month in enumerate(months):
        info = dinner_service.vendor_month_summary(vendor, month)
        if i > 0 and not info["count"]:
            continue
        m_label = int(month.split("-")[1])
        if not info["direct"]:
            pill = "<span class='pill no' style='background:#eef2f8;color:#556577'>款項由倍思學院統一處理</span>"
        elif info["paid_on"]:
            d = info["paid_on"] if not isinstance(info["paid_on"], str) else __import__("datetime").date.fromisoformat(info["paid_on"])
            pill = f"<span class='pill yes'>已匯款 {d.month}/{d.day}</span>"
        else:
            pill = "<span class='pill no'>尚未匯款</span>"
        rows = "".join(
            f"<div class='dline'><span>{int(k[5:7])}/{int(k[8:10])}（{weekdays[__import__('datetime').date.fromisoformat(k).weekday()]}）</span><span>{v['count']} 份</span><span>{int(round(v['amount'])):,} 元</span></div>"
            for k, v in info["days"]
        ) or "<div class='dline'><span>這期還沒有訂單</span></div>"
        miss = f"<div class='note' style='text-align:left;margin-top:6px'>有 {info['missing']} 份價錢還沒確定，金額未含。</div>" if info["missing"] else ""
        cards.append(
            f"""<div class="mcard"><div class="top"><span class="name">{m_label} 月</span>{pill}</div>
<div class="sub2">帳期 {info['start'].month}/{info['start'].day}～{info['last_friday'].month}/{info['last_friday'].day}</div>
<div class="sum2"><span>共 <b>{info['count']}</b> 份</span><span><b>{info['amount']:,}</b> 元</span></div>
<details{' open' if i == 0 else ''}><summary>每天份數</summary>{rows}</details>{miss}</div>"""
        )
    body = f"""<div class="hero"><h1>{escape(vendor['name'])}｜訂餐與付款查詢</h1>
<div class="sub">倍思學院四維分校</div></div>
{''.join(cards)}
<div class="note">金額以系統紀錄為準，有疑問請跟秋萍老師聯絡。<br>此連結為貴店專用，請勿轉傳。</div>"""
    extra = """<style>.mcard{background:#fff;border:1px solid #ece3cf;border-radius:16px;padding:14px 16px;margin-bottom:12px}
.sub2{color:#6b7a8c;font-size:13px;margin-top:2px}.sum2{display:flex;justify-content:space-between;margin:10px 0 6px;font-size:16px}
.sum2 b{font-size:22px;color:#1d3350}details summary{cursor:pointer;color:#256cac;font-size:14px;padding:6px 0}
.dline{display:grid;grid-template-columns:1.4fr 1fr 1fr;padding:6px 0;border-top:1px solid #f1ebdd;font-size:14px}.dline span:last-child{text-align:right}</style>"""
    return _pay_page(f"{vendor['name']} 訂餐查詢", extra + body)


if __name__ == "__main__":
    app.run(
        port=5000,
        debug=True,
    )