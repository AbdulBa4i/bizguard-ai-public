"""Local accounts with salted scrypt passwords and revocable opaque sessions."""
import hashlib
import hmac
import os
import re
import secrets
import time
import uuid
from collections import deque
from threading import Lock
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.exc import IntegrityError
from database.db import SessionLocal, User, AuthSession

router = APIRouter(prefix="/api/auth")
COOKIE = "bizguard_session"
SESSION_ACCOUNT_HEADER = "X-BizGuard-Account"
SESSION_SECONDS = 8 * 60 * 60
DEPLOYMENT = os.environ.get("BIZGUARD_DEPLOYMENT", "local")
if DEPLOYMENT not in {"local", "production"}:
    raise RuntimeError("BIZGUARD_DEPLOYMENT must be local or production.")
PRODUCTION = DEPLOYMENT == "production"
_attempts = {}
_lock = Lock()


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value):
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address.")
        return value


class Registration(Credentials):
    name: str = Field(min_length=1, max_length=128)
    organization: str = Field(default="", max_length=128)
    password: str = Field(min_length=12, max_length=128)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value):
        if not value.strip():
            raise ValueError("Name is required.")
        return value.strip()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    value = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
    return salt + ":" + value


# Perform one scrypt calculation for either login outcome.
_dummy_password_hash = password_hash("invalid-account-placeholder")


def public_user(user):
    return {"id": user.id, "name": user.name, "email": user.email, "organization": user.organization}


def rate_limit(request):
    now = time.time()
    key = request.client.host if request.client else "unknown"
    with _lock:
        for old in [k for k, values in _attempts.items() if not values or values[-1] < now - 60]:
            del _attempts[old]
        attempts = _attempts.setdefault(key, deque())
        while attempts and attempts[0] < now - 60:
            attempts.popleft()
        if len(attempts) >= 10 or len(_attempts) > 4096:
            raise HTTPException(429, "Too many authentication attempts. Try again in a minute.")
        attempts.append(now)
    # ponytail: process-local limits suit one local worker; shared limits needed for multiple workers.


def cookie_options():
    return {"httponly": True, "samesite": "strict",
            "secure": PRODUCTION or os.environ.get("BIZGUARD_COOKIE_SECURE", "false").lower() == "true", "path": "/"}


def issue_session(user_id, request, response, db):
    token = secrets.token_urlsafe(32)
    now = time.time()
    db.query(AuthSession).filter(AuthSession.expires_at <= now).delete()
    previous = request.cookies.get(COOKIE)
    if previous:
        db.query(AuthSession).filter_by(token_hash=hashlib.sha256(previous.encode()).hexdigest()).delete()
    db.add(AuthSession(token_hash=hashlib.sha256(token.encode()).hexdigest(), user_id=user_id,
                       expires_at=now + SESSION_SECONDS))
    db.commit()
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, **cookie_options())


def session_account(request):
    token = request.cookies.get(COOKIE, "")
    with SessionLocal() as db:
        session = db.get(AuthSession, hashlib.sha256(token.encode()).hexdigest())
        now = time.time()
        if session is None or session.expires_at <= now:
            raise HTTPException(401, "Sign in to use your private analyses.")
        expected = request.headers.get(SESSION_ACCOUNT_HEADER)
        if expected is not None and expected != session.user_id:
            raise HTTPException(401, "Your account changed. Reopen the private workspace.")
        user = db.get(User, session.user_id)
        if user is None:
            raise HTTPException(401, "Session is no longer valid.")
        return public_user(user), int((session.expires_at - now) * 1000)


def current_user(request: Request):
    return session_account(request)[0]


@router.post("/signup", status_code=201)
def signup(data: Registration, request: Request, response: Response):
    rate_limit(request)
    with SessionLocal() as db:
        user = User(id=str(uuid.uuid4()), email=data.email, name=data.name,
                    organization=data.organization.strip(), password_hash=password_hash(data.password))
        db.add(user)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "Account could not be created. Try signing in or use another email.") from None
        # issue_session commits the new account and session in one transaction.
        issue_session(user.id, request, response, db)
        return public_user(user)


@router.post("/login")
def login(data: Credentials, request: Request, response: Response):
    rate_limit(request)
    with SessionLocal() as db:
        user = db.query(User).filter_by(email=data.email).first()
        stored = user.password_hash if user else _dummy_password_hash
        valid = hmac.compare_digest(password_hash(data.password, stored.split(":")[0]), stored)
        if user is None or not valid:
            raise HTTPException(401, "Email or password is incorrect.")
        issue_session(user.id, request, response, db)
        return public_user(user)


@router.get("/me")
def me(request: Request):
    user, remaining = session_account(request)
    return user | {"session_remaining_ms": remaining}


@router.post("/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE, "")
    expected = request.headers.get(SESSION_ACCOUNT_HEADER)
    with SessionLocal() as db:
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        session = db.get(AuthSession, token_hash)
        if session and session.expires_at > time.time() and expected is not None and expected != session.user_id:
            raise HTTPException(409, "Your account changed. Check the active account before signing out.")
        db.query(AuthSession).filter_by(token_hash=token_hash).delete()
        db.commit()
    response.delete_cookie(COOKIE, **cookie_options())
    return {"signed_out": True}
