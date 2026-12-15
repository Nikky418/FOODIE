import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
ROOT_DIR = BASE_DIR.parent

# Load local settings from .env beside run.bat.
load_dotenv(ROOT_DIR / ".env")


def database_uri():
    url = os.environ.get("DATABASE_URL", f"sqlite:///{BASE_DIR / 'foodie.db'}")
    scheme, separator, address = url.partition("://")

    if separator and scheme in ("postgres", "postgresql"):
        return f"postgresql+psycopg://{address}"

    return url


class Config:
    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-change-me")

    SQLALCHEMY_DATABASE_URI = database_uri()
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    if SQLALCHEMY_DATABASE_URI.startswith(("mysql://", "mysql+pymysql://")):
        SQLALCHEMY_ENGINE_OPTIONS = {"connect_args": {"ssl": {}}}
    elif SQLALCHEMY_DATABASE_URI.startswith("postgresql+psycopg://"):
        SQLALCHEMY_ENGINE_OPTIONS = {"pool_pre_ping": True}

    JWT_EXPIRE_HOURS = int(os.environ.get("JWT_EXPIRE_HOURS", "24"))

    UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", ROOT_DIR / "uploads"))
    MAX_CONTENT_LENGTH = 40 * 1024 * 1024
    MAX_UPLOAD_MB = 5

    FRONTEND_DIR = ROOT_DIR / "frontend"

    ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@foodie.com")
    ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "admin123")

    # ---- outgoing email (password reset codes). See mailer.py for the options.
    MAIL_FROM = os.environ.get("MAIL_FROM", "")                  # e.g. "Foodie <you@gmail.com>"
    MAIL_FROM_NAME = os.environ.get("MAIL_FROM_NAME", "Foodie")
    BREVO_API_KEY = os.environ.get("BREVO_API_KEY", "")
    RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
    MAIL_SERVER = os.environ.get("MAIL_SERVER", "")
    MAIL_PORT = int(os.environ.get("MAIL_PORT", "587"))
    MAIL_USERNAME = os.environ.get("MAIL_USERNAME", "")
    MAIL_PASSWORD = os.environ.get("MAIL_PASSWORD", "")
    MAIL_USE_SSL = os.environ.get("MAIL_USE_SSL", "0") == "1"
    MAIL_USE_TLS = os.environ.get("MAIL_USE_TLS", "1") == "1"

    RESET_CODE_MINUTES = int(os.environ.get("RESET_CODE_MINUTES", "10"))
