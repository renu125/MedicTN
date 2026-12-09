import logging
import os
import secrets
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, jsonify, redirect, request, session
from flask_login import LoginManager, UserMixin, current_user, login_user
from flask_sqlalchemy import SQLAlchemy
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport import requests as grequests
from google.oauth2 import id_token
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from werkzeug.security import check_password_hash, generate_password_hash

load_dotenv(Path(__file__).resolve().parent / ".env")  # local only; Vercel sets real variables

MAX_TRIES = 5
IS_PRODUCTION = bool(os.getenv("VERCEL"))
PROTECTED = {"/api/chat", "/api/recommend", "/api/nearby"}
UNAVAILABLE = "Sign-in is temporarily unavailable. Please try again in a minute."
REQUIRED = ("GEMINI_API_KEY", "MODEL_NAME", "QDRANT_URL", "QDRANT_API_KEY",
            "GOOGLE_CLIENT_ID", "SECRET_KEY", "DATABASE_URL")


class ConfigError(ValueError):
    """A setup mistake whose message is safe to show (it never contains a value)."""


def env(name):
    return os.getenv(name, "").strip().strip("\"'")


def describe(error):
    """Short error description without connection strings or keys."""
    if isinstance(error, ConfigError):
        return str(error)
    missing = getattr(error, "name", None) if isinstance(error, ImportError) else None
    return type(error).__name__ + (f": {missing}" if missing else "")


def database_url():
    url = env("DATABASE_URL")
    if url.startswith("psql "):  # Neon can show the address as a psql command
        url = url[5:].strip().strip("\"'")
    for prefix in ("postgres://", "postgresql://", "postgresql+psycopg2://", "postgresql+psycopg://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    if IS_PRODUCTION:  # never fall back to SQLite on the deployed site
        raise ConfigError("DATABASE_URL is missing or does not start with postgresql://")
    return url or "sqlite:///medictn.db"


GOOGLE_CLIENT_ID = env("GOOGLE_CLIENT_ID")

app = Flask(__name__, static_folder="public", static_url_path="")
app.config["SECRET_KEY"] = os.getenv("SECRET_KEY") or secrets.token_hex(32)
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_SECURE"] = IS_PRODUCTION

db = SQLAlchemy()
login_manager = LoginManager(app)
db_config_error = None
db_error = None
_db_ready = False

try:
    url = database_url()
    app.config["SQLALCHEMY_DATABASE_URI"] = url
    if url.startswith("postgresql"):
        app.config["SQLALCHEMY_ENGINE_OPTIONS"] = {
            "pool_pre_ping": True,   # Neon closes idle connections
            "pool_recycle": 300,
            "connect_args": {"connect_timeout": 10, "prepare_threshold": None},
        }
    db.init_app(app)
except Exception as error:
    db_config_error = describe(error)
    logging.error("Database is not configured: %s", db_config_error)


class User(UserMixin, db.Model):
    id = db.Column(db.Integer, primary_key=True)
    google_id = db.Column(db.String(64), unique=True, nullable=False)
    email = db.Column(db.String(255), nullable=True)
    username = db.Column(db.String(40), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)


def database_ready():
    """Create the tables on first use. A failure is retried on the next request."""
    global _db_ready, db_error
    if _db_ready:
        return True
    if db_config_error:
        db_error = db_config_error
        return False
    try:
        with app.app_context():
            db.create_all()
        _db_ready, db_error = True, None
    except Exception as error:
        db_error = describe(error)
        app.logger.exception("Database connection or table creation failed")
    return _db_ready


def auth_available():
    if IS_PRODUCTION and not os.getenv("SECRET_KEY"):
        app.logger.error("SECRET_KEY is not set, so sign-in is disabled")
        return False
    return database_ready()


def signed_in():
    return auth_available() and current_user.is_authenticated


@login_manager.user_loader
def load_user(user_id):
    if not database_ready():
        return None
    return db.session.get(User, int(user_id))


@login_manager.unauthorized_handler
def unauthorized():
    return jsonify(error="Please sign in first."), 401


@app.errorhandler(SQLAlchemyError)
def database_failed(error):
    app.logger.error("Database request failed: %s", describe(error))
    try:
        db.session.rollback()
    except Exception:
        app.logger.exception("rollback failed")
    return jsonify(error=UNAVAILABLE), 503


@app.before_request
def gate():
    path = request.path
    if path in ("/login", "/signin"):
        return redirect("/login.html")
    if path in PROTECTED:
        if not auth_available():
            return jsonify(error=UNAVAILABLE), 503
        if not current_user.is_authenticated:
            return jsonify(error="Please sign in first."), 401
    if path in ("/", "/index.html") and not signed_in():
        return redirect("/login.html")  # the chatbot page opens only after sign-in
    if path == "/login.html" and signed_in():
        return redirect("/")


@app.route("/")
def home():
    return app.send_static_file("index.html")


@app.route("/api/config")
def config():
    # The Client ID is public by design. Never put the Client Secret anywhere in this project.
    return jsonify(google_client_id=GOOGLE_CLIENT_ID)


@app.route("/api/health")
def health():
    """Live checks. Shows names and error types only, never values."""
    checks = {}
    if database_ready():
        try:
            db.session.execute(text("SELECT 1"))
            checks["database"] = "ok"
        except Exception as error:
            checks["database"] = describe(error)
    else:
        checks["database"] = db_error

    try:
        import rag
    except Exception as error:
        app.logger.exception("rag failed to load")
        checks["chatbot_code"] = describe(error)
    else:
        checks["chatbot_code"] = "ok"
        for label, name in (("qdrant_hospitals", rag.sett.collection_name),
                            ("qdrant_info", rag.sett.info_collection),
                            ("qdrant_guide", rag.sett.guide_collection)):
            try:
                count = rag._qdrant.count(name).count
                checks[label] = "ok" if count else "empty: run the ingest command"
            except Exception as error:
                checks[label] = describe(error)
        for label, model in (("gemini_chat_model", rag.sett.model_name),
                             ("gemini_embed_model", rag.sett.embed_model)):
            try:
                rag._gemini.models.get(model=model)
                checks[label] = "ok"
            except Exception as error:
                checks[label] = describe(error)

    missing = [name for name in REQUIRED if not env(name)]
    ok = all(value == "ok" for value in checks.values()) and not (IS_PRODUCTION and missing)
    return jsonify(ok=ok, checks=checks, missing=missing), 200 if ok else 503


def _body():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _credentials():
    data = _body()
    return str(data.get("username") or "").strip().lower(), str(data.get("password") or "")


def _pending_stage():
    pend = session.get("pending")
    if not pend:
        return None
    return "confirm" if User.query.filter_by(google_id=pend["sub"]).first() else "setup"


@app.route("/api/user")
def get_user():
    # "accounts" stays true: sign-in is always required. "available" says if it works now.
    if not auth_available():
        return jsonify(user=None, accounts=True, available=False, stage=None)
    user = {"username": current_user.username} if current_user.is_authenticated else None
    stage = None if user else _pending_stage()
    return jsonify(user=user, accounts=True, available=True, stage=stage)


# Step 1: Google. The server checks Google's signed token itself. It never trusts an
# email or name sent by the page.
@app.route("/api/google-login", methods=["POST"])
def google_login():
    if not auth_available():
        return jsonify(error=UNAVAILABLE), 503
    if not GOOGLE_CLIENT_ID:
        return jsonify(error="Google sign-in is not set up."), 503
    token = _body().get("credential")
    if not token:
        return jsonify(error="Missing Google credential."), 400
    try:
        info = id_token.verify_oauth2_token(
            token, grequests.Request(), GOOGLE_CLIENT_ID, clock_skew_in_seconds=10
        )
    except TransportError:
        app.logger.exception("could not reach Google")
        return jsonify(error="Could not reach Google to verify sign-in. Try again."), 503
    except (ValueError, GoogleAuthError) as error:
        app.logger.warning("Google token rejected: %s", describe(error))
        return jsonify(error="Google sign-in could not be verified."), 401
    if not info.get("email_verified"):
        return jsonify(error="Your Google email is not verified."), 401

    session.clear()
    session["pending"] = {"sub": info["sub"], "email": info.get("email", ""), "tries": 0}
    return jsonify(stage=_pending_stage(), name=info.get("name", ""))


# Step 2 (first visit only): create a username and password.
@app.route("/api/setup", methods=["POST"])
def setup():
    if not auth_available():
        return jsonify(error=UNAVAILABLE), 503
    pend = session.get("pending")
    if not pend:
        return jsonify(error="Please sign in with Google first."), 401
    if User.query.filter_by(google_id=pend["sub"]).first():
        return jsonify(error="Your account is already set up. Please confirm instead."), 400
    username, password = _credentials()
    if not (3 <= len(username) <= 40) or not username.replace("_", "").isalnum():
        return jsonify(error="Username must be 3-40 letters, numbers or underscores."), 400
    if not (8 <= len(password) <= 128):
        return jsonify(error="Password must be 8 to 128 characters."), 400
    if User.query.filter_by(username=username).first():
        return jsonify(error="That username is taken."), 400
    db.session.add(User(
        google_id=pend["sub"], email=pend["email"], username=username,
        password_hash=generate_password_hash(password),
    ))
    try:
        db.session.commit()
    except IntegrityError:  # taken between the check above and the save
        db.session.rollback()
        return jsonify(error="That username is taken."), 400
    return jsonify(stage="confirm")  # not signed in yet: confirm next


# Step 3: confirm with the username and password. This is what completes the sign-in.
@app.route("/api/confirm", methods=["POST"])
def confirm():
    if not auth_available():
        return jsonify(error=UNAVAILABLE), 503
    pend = session.get("pending")
    if not pend:
        return jsonify(error="Please sign in with Google first."), 401
    user = User.query.filter_by(google_id=pend["sub"]).first()
    if not user:
        return jsonify(error="Create your username and password first."), 400
    username, password = _credentials()
    if user.username == username and check_password_hash(user.password_hash, password):
        session.pop("pending", None)
        login_user(user)
        return jsonify(user={"username": user.username})
    pend["tries"] = pend.get("tries", 0) + 1
    if pend["tries"] >= MAX_TRIES:
        session.pop("pending", None)
        return jsonify(error="Too many wrong attempts. Please sign in with Google again."), 429
    session["pending"] = pend
    return jsonify(error="Wrong username or password."), 401


@app.route("/api/logout", methods=["POST"])
def logout():
    session.clear()  # needs no database, so signing out always works
    return jsonify(message="Signed out.")


# rag is imported inside each route so a chatbot problem can never break sign-in.
@app.route("/api/chat", methods=["POST"])
def chat():
    data = _body()
    question = str(data.get("question") or "").strip()
    if not question:
        return jsonify(error="Please type a question."), 400
    try:
        import rag
        return jsonify(rag.get_resp(question, data.get("city") or None))
    except Exception:
        app.logger.exception("chat failed")
        return jsonify(error="Something went wrong. Please try again."), 500


@app.route("/api/recommend", methods=["POST"])
def recommend_route():
    data = _body()
    specialty = str(data.get("specialty") or "").strip().lower()
    if not specialty:
        return jsonify(error="Please choose a specialty."), 400
    try:
        import rag
        return jsonify(
            rag.recommend(specialty, data.get("city") or None, data.get("shown_ids") or [])
        )
    except Exception:
        app.logger.exception("recommend failed")
        return jsonify(error="Something went wrong. Please try again."), 500


@app.route("/api/nearby", methods=["POST"])
def nearby_route():
    data = _body()
    try:
        lat = float(data["lat"])
        lng = float(data["lng"])
    except (KeyError, TypeError, ValueError):
        return jsonify(error="Location is missing or invalid."), 400
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return jsonify(error="Location is invalid."), 400
    try:
        import rag
        return jsonify(
            rag.nearby(lat, lng, data.get("type") or None, data.get("shown_ids") or [])
        )
    except Exception:
        app.logger.exception("nearby failed")  # coordinates are never logged
        return jsonify(error="Something went wrong. Please try again."), 500
