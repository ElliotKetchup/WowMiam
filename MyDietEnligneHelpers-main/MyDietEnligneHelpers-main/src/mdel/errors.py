class MdelError(Exception):
    """Base error for everything talking to madietenligne.fr."""


class MissingCredentialsError(MdelError):
    """A login is needed but no email/password were provided."""


class LoginError(MdelError):
    """The login form was rejected (bad credentials or unexpected page)."""


class SessionExpiredError(MdelError):
    """Still redirected to the login page right after a fresh login."""
