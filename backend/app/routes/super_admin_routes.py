from flask import Blueprint, current_app, g, request, session
from flask_wtf.csrf import generate_csrf

from app.database.connection import get_db
from app.extensions import limiter
from app.middleware.authentication import super_admin_required
from app.models.audit_model import serialize_audit_events
from app.models.user_model import serialize_user
from app.services.admin_service import get_admin_spam_and_reports
from app.services.audit_service import AUDIT_ACTIONS, record_event, verify_audit_chain
from app.services.notification_service import (
    count_unread_notifications,
    list_user_notifications,
    mark_all_notifications_read,
    mark_notification_read,
)
from app.services.profile_service import update_profile
from app.services.super_admin_auth_service import (
    SUPER_ADMIN_SECURITY_QUESTIONS,
    cancel_super_admin_forgot_password,
    complete_super_admin_forgot_password_reset,
    setup_super_admin_security_questions,
    start_super_admin_forgot_password,
    update_super_admin_security_questions,
    validate_super_admin_reset_token,
    verify_super_admin_email,
    verify_super_admin_forgot_password_answers,
    verify_super_admin_password,
    verify_super_admin_security_questions,
)
from app.services.super_admin_service import (
    change_super_admin_password,
    create_security_incident,
    get_admin_settings,
    get_admin_user_detail,
    get_api_performance_metrics,
    get_backup_monitoring_status,
    get_document_metadata_statistics,
    get_recovery_and_retention_overview,
    get_security_monitoring_overview,
    get_security_policy_status,
    get_sharing_analytics_overview,
    get_super_admin_analytics,
    get_super_admin_dashboard_summary,
    get_system_health_status,
    list_security_incidents,
    record_backup_checkpoint,
    review_or_escalate_report,
    update_admin_settings,
    update_security_incident,
)
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict

super_admin_bp = Blueprint("super_admin", __name__, url_prefix="/api/admin")


def _as_str(val) -> str:
    return val if isinstance(val, str) else ""


def _establish_admin_session(user: dict) -> dict:
    session.clear()
    session.permanent = True
    session["user_id"] = str(user["_id"])
    session["session_version"] = int(user.get("session_version", 1))
    regenerate_fn = getattr(current_app.session_interface, "regenerate", None)
    if callable(regenerate_fn):
        regenerate_fn(session)
    serialized = serialize_user(user)
    csrf_tok = generate_csrf()
    return {"user": serialized, "csrf_token": csrf_tok}


def _normalize_sa_questions(items: list[dict] | None) -> list[dict]:
    return [
        {
            "id": q.get("id"),
            "question": q.get("question") or q.get("prompt") or "",
            "prompt": q.get("prompt") or q.get("question") or "",
        }
        for q in (items or [])
    ]


# =====================================================================
# Super Admin Multi-Step Authentication
# =====================================================================


@super_admin_bp.post("/auth/email-verify")
@super_admin_bp.post("/auth/email")
@limiter.limit("10 per minute")
def sa_email_verify():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, v_err = verify_super_admin_email(
        db,
        email_raw=_as_str(data.get("email")),
        request_id=getattr(g, "request_id", None),
    )
    if v_err or payload is None:
        extra = {k: v for k, v in (payload or {}).items() if k in ("locked",)}
        return error_response(v_err or "Super Admin verification failed.", status_code, **extra)

    enriched = {**payload, "challenge_id": payload.get("auth_token")}
    return ok_response(data=enriched, message="Super Admin email verified.", **enriched)


@super_admin_bp.post("/auth/login")
@super_admin_bp.post("/auth/password")
@limiter.limit("10 per minute")
def sa_password_verify():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, v_err = verify_super_admin_password(
        db,
        auth_token=_as_str(data.get("auth_token") or data.get("challenge_id")),
        password=_as_str(data.get("password")),
        request_id=getattr(g, "request_id", None),
    )
    if v_err or payload is None:
        extra = {
            k: v
            for k, v in (payload or {}).items()
            if k in ("locked", "attempts_remaining", "retry_after_seconds")
        }
        return error_response(v_err or "Invalid Super Admin credentials.", status_code, **extra)

    needs_setup = bool(payload.get("needs_security_questions_setup"))
    enriched: dict = {
        **payload,
        "challenge_id": payload.get("step_token"),
        "mode": "setup" if needs_setup else "verify",
    }
    if "predefined_questions" in payload:
        qs = _normalize_sa_questions(payload["predefined_questions"])
        enriched["predefined_questions"] = qs
        enriched["question_bank"] = qs
    if "questions" in payload:
        enriched["questions"] = _normalize_sa_questions(payload["questions"])
    return ok_response(data=enriched, message="Password verified. Security questions required.", **enriched)


@super_admin_bp.get("/auth/security-questions/predefined")
def sa_predefined_questions():
    qs = _normalize_sa_questions(SUPER_ADMIN_SECURITY_QUESTIONS)
    return ok_response(data={"questions": qs}, questions=qs)


@super_admin_bp.post("/auth/security-questions/setup")
@limiter.limit("10 per minute")
def sa_sq_setup():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    raw_a1 = data.get("a1") if data.get("a1") is not None else data.get("answer1")
    raw_a2 = data.get("a2") if data.get("a2") is not None else data.get("answer2")
    user, status_code, setup_err = setup_super_admin_security_questions(
        db,
        step_token=_as_str(data.get("step_token") or data.get("challenge_id")),
        q1_id_raw=_as_str(data.get("q1_id") or data.get("question1_id")),
        a1_raw=_as_str(raw_a1),
        q2_id_raw=_as_str(data.get("q2_id") or data.get("question2_id")),
        a2_raw=_as_str(raw_a2),
        request_id=getattr(g, "request_id", None),
    )
    if setup_err or user is None:
        return error_response(setup_err or "Failed to configure security questions.", status_code)

    auth_payload = _establish_admin_session(user)
    return ok_response(
        data=auth_payload,
        message="Security questions configured and Super Admin session authenticated.",
        **auth_payload,
    )


@super_admin_bp.post("/auth/security-questions/verify")
@limiter.limit("10 per minute")
def sa_sq_verify():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    raw_a1 = data.get("a1") if data.get("a1") is not None else data.get("answer1")
    raw_a2 = data.get("a2") if data.get("a2") is not None else data.get("answer2")
    result, status_code, v_err = verify_super_admin_security_questions(
        db,
        step_token=_as_str(data.get("step_token") or data.get("challenge_id")),
        a1_raw=_as_str(raw_a1),
        a2_raw=_as_str(raw_a2),
        request_id=getattr(g, "request_id", None),
    )
    if v_err or result is None:
        extra = {
            k: v
            for k, v in (result or {}).items()
            if k in ("locked", "attempts_remaining", "retry_after_seconds")
        }
        return error_response(v_err or "Security question verification failed.", status_code, **extra)

    auth_payload = _establish_admin_session(result)
    return ok_response(
        data=auth_payload,
        message="Super Admin signed in successfully.",
        **auth_payload,
    )


@super_admin_bp.post("/auth/logout")
@super_admin_required
def sa_logout():
    db = get_db()
    if db is not None:
        record_event(
            db,
            action="ADMIN_LOGOUT",
            outcome="SUCCESS",
            actor_id=g.current_user["_id"],
            actor_role="super_admin",
            request_id=getattr(g, "request_id", None),
        )
    session.clear()
    return ok_response(message="Super Admin signed out successfully.")


@super_admin_bp.get("/auth/session")
@super_admin_required
def sa_session():
    serialized = serialize_user(g.current_user)
    csrf_tok = generate_csrf()
    return ok_response(data={"user": serialized, "csrf_token": csrf_tok}, user=serialized, csrf_token=csrf_tok)


@super_admin_bp.post("/auth/security-questions/update")
@super_admin_required
@limiter.limit("10 per minute")
def sa_sq_update():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    raw_a1 = data.get("a1") if data.get("a1") is not None else data.get("answer1")
    raw_a2 = data.get("a2") if data.get("a2") is not None else data.get("answer2")
    payload, status_code, upd_err = update_super_admin_security_questions(
        db,
        admin_user=g.current_user,
        current_password=_as_str(data.get("current_password")),
        q1_id_raw=_as_str(data.get("q1_id") or data.get("question1_id")),
        a1_raw=_as_str(raw_a1),
        q2_id_raw=_as_str(data.get("q2_id") or data.get("question2_id")),
        a2_raw=_as_str(raw_a2),
        request_id=getattr(g, "request_id", None),
    )
    if upd_err or payload is None:
        return error_response(upd_err or "Failed to update security questions.", status_code)
    return ok_response(data=payload, message="Super Admin security questions updated.", **payload)


@super_admin_bp.post("/auth/forgot-password")
@limiter.limit("15 per minute")
def sa_forgot_password():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, rec_err = start_super_admin_forgot_password(
        db,
        email_raw=_as_str(data.get("email")),
    )
    if rec_err:
        extra = {
            k: v
            for k, v in (payload or {}).items()
            if k not in ("success", "error", "message", "data", "status_code")
        }
        return error_response(rec_err, status_code, **extra)
    top_level = {k: v for k, v in payload.items() if k not in ("data", "message", "status_code", "success")}
    return ok_response(data=payload, message=payload.get("message"), **top_level)


@super_admin_bp.post("/auth/forgot-password/verify")
@limiter.limit("15 per minute")
def sa_forgot_password_verify():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    raw_a1 = data.get("a1") if data.get("a1") is not None else data.get("answer1")
    if raw_a1 is None:
        raw_a1 = data.get("predefined_answer")
    raw_a2 = data.get("a2") if data.get("a2") is not None else data.get("answer2")
    if raw_a2 is None:
        raw_a2 = data.get("custom_answer")

    payload, status_code, v_err = verify_super_admin_forgot_password_answers(
        db,
        email_raw=_as_str(data.get("email")),
        a1_raw=_as_str(raw_a1),
        a2_raw=_as_str(raw_a2),
        challenge_id=data.get("challenge_id") if isinstance(data.get("challenge_id"), str) else None,
        request_id=getattr(g, "request_id", None),
    )
    if v_err or payload is None:
        extra = {
            k: v
            for k, v in (payload or {}).items()
            if k not in ("success", "error", "message", "data", "status_code")
        }
        return error_response(v_err or "Unable to verify security answers.", status_code, **extra)
    top_level = {k: v for k, v in payload.items() if k not in ("data", "message", "status_code", "success")}
    return ok_response(data=payload, message="Super Admin security answers verified.", **top_level)


@super_admin_bp.post("/auth/forgot-password/cancel")
@limiter.limit("15 per minute")
def sa_forgot_password_cancel():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload = cancel_super_admin_forgot_password(
        db,
        email_raw=data.get("email") if isinstance(data.get("email"), str) else None,
        reset_token=data.get("reset_token") if isinstance(data.get("reset_token"), str) else None,
        challenge_id=data.get("challenge_id") if isinstance(data.get("challenge_id"), str) else None,
    )
    return ok_response(data=payload, message="Super Admin password recovery cancelled.", cancelled=True)


@super_admin_bp.post("/auth/reset-password/validate")
@limiter.limit("15 per minute")
def sa_reset_password_validate():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    ok, status_code, msg = validate_super_admin_reset_token(
        db,
        email_raw=_as_str(data.get("email")),
        reset_token=_as_str(data.get("reset_token") or data.get("token")),
    )
    if not ok:
        return error_response(msg, status_code)
    return ok_response(data={"valid": True}, message=msg, valid=True)


@super_admin_bp.post("/auth/reset-password")
@limiter.limit("10 per minute")
def sa_reset_password():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    raw_pw = data.get("new_password") if data.get("new_password") is not None else data.get("password")
    raw_cp = data.get("confirm_password")
    ok, status_code, msg = complete_super_admin_forgot_password_reset(
        db,
        email_raw=_as_str(data.get("email")),
        reset_token=_as_str(data.get("reset_token") or data.get("token")),
        new_password=_as_str(raw_pw),
        confirm_password=raw_cp if isinstance(raw_cp, str) else None,
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)
    if session.get("user_id"):
        session.clear()
    csrf_tok = generate_csrf()
    return ok_response(data={"csrf_token": csrf_tok}, message=msg, csrf_token=csrf_tok)


# =====================================================================
# 20 Super Admin Sections (Strict @super_admin_required)
# =====================================================================


@super_admin_bp.get("/dashboard/summary")
@super_admin_required
def sa_dashboard_summary():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_super_admin_dashboard_summary(current_app, db)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/analytics")
@super_admin_required
def sa_analytics():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    try:
        days = int(request.args.get("days", 30))
    except (TypeError, ValueError):
        days = 30
    payload = get_super_admin_analytics(db, days=days)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/users/<user_id>")
@super_admin_required
def sa_user_detail(user_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload, status_code, err_msg = get_admin_user_detail(db, target_user_id_raw=user_id)
    if err_msg or payload is None:
        return error_response(err_msg or "User not found.", status_code)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/recovery")
@super_admin_required
def sa_recovery_monitoring():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_recovery_and_retention_overview(db)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/documents/statistics")
@super_admin_required
def sa_document_statistics():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_document_metadata_statistics(db)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/sharing")
@super_admin_required
def sa_sharing_activity():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_sharing_analytics_overview(db)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/reports")
@super_admin_required
def sa_reports_list():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    status_filter = request.args.get("status", "ALL")
    payload = get_admin_spam_and_reports(db, status_filter=status_filter, limit=150)
    return ok_response(data=payload, **payload)


@super_admin_bp.patch("/reports/<report_id>")
@super_admin_required
def sa_report_review(report_id):
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    raw_reason = data.get("reason") if data.get("reason") is not None else data.get("admin_notes", "")
    payload, status_code, r_err = review_or_escalate_report(
        db,
        admin_user=g.current_user,
        report_id_raw=report_id,
        action=_as_str(data.get("action") or data.get("decision")),
        reason=_as_str(raw_reason),
        request_id=getattr(g, "request_id", None),
    )
    if r_err or payload is None:
        return error_response(r_err or "Failed to update report.", status_code)
    return ok_response(data={"report": payload}, message="Report updated.", report=payload)


@super_admin_bp.get("/security/events")
@super_admin_required
def sa_security_events():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    severity = request.args.get("severity", "ALL")
    category = request.args.get("category", "ALL")
    try:
        days = int(request.args.get("days", 30))
    except (TypeError, ValueError):
        days = 30
    payload = get_security_monitoring_overview(db, severity=severity, category=category, days=days)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/security/policy")
@super_admin_required
def sa_security_policy():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_security_policy_status(current_app, db)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/incidents")
@super_admin_required
def sa_incidents_list():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    incidents = list_security_incidents(db, status=request.args.get("status", "ALL"))
    return ok_response(data={"incidents": incidents}, incidents=incidents)


@super_admin_bp.post("/incidents")
@super_admin_required
def sa_incident_create():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    rel_uid = data.get("related_user_id")
    inc, status_code, c_err = create_security_incident(
        db,
        admin_user=g.current_user,
        title=_as_str(data.get("title")),
        severity=_as_str(data.get("severity") or "medium"),
        description=_as_str(data.get("description")),
        related_user_id_raw=rel_uid if isinstance(rel_uid, str) else None,
        request_id=getattr(g, "request_id", None),
    )
    if c_err or inc is None:
        return error_response(c_err or "Failed to create incident.", status_code)
    return ok_response(data={"incident": inc}, status_code=201, incident=inc)


@super_admin_bp.patch("/incidents/<incident_id>")
@super_admin_required
def sa_incident_update(incident_id):
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    inc, status_code, u_err = update_security_incident(
        db,
        admin_user=g.current_user,
        incident_id_raw=incident_id,
        status=_as_str(data.get("status")),
        reason=_as_str(data.get("reason")),
        request_id=getattr(g, "request_id", None),
    )
    if u_err or inc is None:
        return error_response(u_err or "Failed to update incident.", status_code)
    return ok_response(data={"incident": inc}, incident=inc)


@super_admin_bp.get("/audit-logs")
@super_admin_required
def sa_audit_logs():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    try:
        limit = max(1, min(int(request.args.get("limit", 200)), 500))
    except (TypeError, ValueError):
        limit = 200

    query: dict = {}
    action_filter = request.args.get("action")
    outcome_filter = request.args.get("outcome")
    search_q = (request.args.get("q") or "").strip().lower()
    if isinstance(action_filter, str) and action_filter in AUDIT_ACTIONS:
        query["action"] = action_filter
    if isinstance(outcome_filter, str) and outcome_filter in ("SUCCESS", "FAILURE", "DENIED"):
        query["outcome"] = outcome_filter

    total = int(db.audit_logs.count_documents(query))
    events = list(db.audit_logs.find(query).sort("sequence_number", -1).limit(limit if not search_q else 500))
    verification = verify_audit_chain(db)
    serialized = serialize_audit_events(db, events)
    if search_q:
        serialized = [
            ev
            for ev in serialized
            if search_q
            in f"{ev.get('event_id', '')} {ev.get('actor_email', '')} {ev.get('actor_role', '')} {ev.get('document_filename', '')} {ev.get('action', '')}".lower()
        ][:limit]
        total = len(serialized)
    return ok_response(
        data={"events": serialized, "total": total, "verification": verification},
        events=serialized,
        total=total,
        verification=verification,
    )


@super_admin_bp.get("/activity")
@super_admin_required
def sa_admin_activity():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    events = list(
        db.audit_logs.find({"actor_role": {"$in": ["super_admin", "ADMIN"]}})
        .sort("sequence_number", -1)
        .limit(150)
    )
    serialized = serialize_audit_events(db, events)
    return ok_response(data={"events": serialized}, events=serialized)


@super_admin_bp.get("/system/health")
@super_admin_required
def sa_system_health():
    db = get_db()
    payload = get_system_health_status(current_app, db)
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/system/performance")
@super_admin_required
def sa_system_performance():
    payload = get_api_performance_metrics()
    return ok_response(data=payload, **payload)


@super_admin_bp.get("/system/backups")
@super_admin_required
def sa_system_backups():
    db = get_db()
    payload = get_backup_monitoring_status(db)
    return ok_response(data=payload, **payload)


@super_admin_bp.post("/system/backups")
@super_admin_required
def sa_system_backup_create():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    snap, code, s_err = record_backup_checkpoint(
        db,
        admin_user=g.current_user,
        note=_as_str(data.get("note")),
        request_id=getattr(g, "request_id", None),
    )
    if s_err or snap is None:
        return error_response(s_err or "Failed to record backup checkpoint.", code)
    return ok_response(data={"snapshot": snap}, status_code=201, snapshot=snap)


@super_admin_bp.get("/notifications")
@super_admin_required
def sa_notifications():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    items = list_user_notifications(db, g.current_user["_id"], limit=100)
    unread = count_unread_notifications(db, g.current_user["_id"])
    return ok_response(
        data={"notifications": items, "unread_count": unread},
        notifications=items,
        unread_count=unread,
    )


@super_admin_bp.patch("/notifications/<notif_id>/read")
@super_admin_required
def sa_notification_read(notif_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    item, code, err_msg = mark_notification_read(db, user_id=g.current_user["_id"], notification_id_raw=notif_id)
    if err_msg or item is None:
        return error_response(err_msg or "Notification not found.", code)
    return ok_response(data={"notification": item}, notification=item)


@super_admin_bp.post("/notifications/read-all")
@super_admin_bp.patch("/notifications/read-all")
@super_admin_required
def sa_notifications_read_all():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    updated = mark_all_notifications_read(db, user_id=g.current_user["_id"])
    return ok_response(data={"updated_count": updated}, updated_count=updated)


@super_admin_bp.get("/settings")
@super_admin_required
def sa_settings_get():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_admin_settings(current_app, db, admin_user=g.current_user)
    return ok_response(data=payload, **payload)


@super_admin_bp.patch("/settings")
@super_admin_required
def sa_settings_patch():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    prefs, code, s_err = update_admin_settings(
        db, admin_user=g.current_user, payload=data, request_id=getattr(g, "request_id", None)
    )
    if s_err or prefs is None:
        return error_response(s_err or "Failed to update settings.", code)
    return ok_response(data=prefs, message="Admin settings updated.", security_preferences=prefs, **prefs)


@super_admin_bp.post("/settings/password")
@super_admin_required
def sa_password_change():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    cp = data.get("confirm_password")
    a1 = data.get("answer1")
    a2 = data.get("answer2")
    ok, code, msg = change_super_admin_password(
        db,
        admin_user=g.current_user,
        current_password=_as_str(data.get("current_password")),
        new_password=_as_str(data.get("new_password")),
        confirm_password=cp if isinstance(cp, str) else None,
        answer1=a1 if isinstance(a1, str) else None,
        answer2=a2 if isinstance(a2, str) else None,
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, code)
    # Keep active session aligned with bumped session_version
    updated_sa = db.users.find_one({"_id": g.current_user["_id"]})
    if updated_sa is not None:
        session["session_version"] = int(updated_sa.get("session_version", 1))
    return ok_response(message=msg)


@super_admin_bp.get("/profile")
@super_admin_required
def sa_profile_get():
    serialized = serialize_user(g.current_user)
    return ok_response(data={"user": serialized}, user=serialized)


@super_admin_bp.patch("/profile")
@super_admin_required
def sa_profile_patch():
    data, err = require_json_dict(request)
    if err or data is None:
        return error_response(err or "Invalid JSON payload.", 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    updated, code, p_err = update_profile(
        db, user=g.current_user, payload=data, request_id=getattr(g, "request_id", None)
    )
    if p_err or updated is None:
        return error_response(p_err or "Failed to update profile.", code)
    return ok_response(data={"user": updated}, message="Super Admin profile updated.", user=updated)
