def configure_security_headers(app, talisman):
    """Configure HTTPS enforcement, HSTS, CSP, frame protections, and cookie flags."""
    is_prod = app.config.get("ENV") == "production"
    talisman.init_app(
        app,
        force_https=is_prod,
        strict_transport_security=is_prod,
        session_cookie_secure=app.config.get("SESSION_COOKIE_SECURE", False),
        session_cookie_http_only=app.config.get("SESSION_COOKIE_HTTPONLY", True),
        session_cookie_samesite=app.config.get("SESSION_COOKIE_SAMESITE", "Lax"),
        content_security_policy={
            "default-src": "'self'",
            "object-src": "'none'",
            "frame-ancestors": "'none'",
        },
        frame_options="DENY",
    )
