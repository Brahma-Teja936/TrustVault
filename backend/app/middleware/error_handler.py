from flask_wtf.csrf import CSRFError

from app.utils.responses import error_response


def register_error_handlers(app):
    """Register safe JSON error handlers that never leak stack traces or credentials."""

    @app.errorhandler(CSRFError)
    def handle_csrf_error(_err):
        return error_response("CSRF token missing or invalid.", 400)

    @app.errorhandler(404)
    def handle_not_found(_err):
        return error_response("Resource not found.", 404)

    @app.errorhandler(405)
    def handle_method_not_allowed(_err):
        return error_response("Method not allowed.", 405)

    @app.errorhandler(413)
    def handle_payload_too_large(_err):
        return error_response("File exceeds maximum allowed size.", 413)

    @app.errorhandler(429)
    def handle_rate_limit(_err):
        return error_response("Too many requests. Please try again later.", 429)

    @app.errorhandler(500)
    def handle_internal_error(err):
        app.logger.exception("Unhandled internal error: %s", err)
        return error_response("An unexpected internal error occurred.", 500)
