class ContextFenceError(Exception):
    """The request itself was wrong. Freshness outcomes are return values, not exceptions."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(f"{code}: {message}")
        self.status = status
        self.code = code


class InvalidRequest(ContextFenceError):
    pass


class AccessDenied(ContextFenceError):
    pass


class NotFound(ContextFenceError):
    pass


class VersionConflict(ContextFenceError):
    """Somebody else updated the source first, or the slug is taken."""
