"""Tài khoản cục bộ. Chỉ cấp tài khoản qua lệnh trong container."""

import hashlib
import hmac
import os
import secrets
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from getpass import getpass

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from pymongo import MongoClient

COOKIE = "spikelens_session"
TTL = 8 * 3600
# Giới hạn bộ nhớ của scrypt khi nhiều yêu cầu đăng nhập đến cùng lúc.
HASH_LOCK = threading.Lock()


def digest(password, salt):
    with HASH_LOCK:
        return hashlib.scrypt(password.encode(), salt=salt, n=2**17, r=8, p=1, maxmem=256 * 1024**2)


def credentials(password):
    salt = secrets.token_bytes(16)
    return {"salt": salt, "hash": digest(password, salt)}


class Login(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class Password(BaseModel):
    current: str = Field(max_length=256)
    next: str = Field(min_length=8, max_length=256)


class Chart(BaseModel):
    drawings: list[dict] = Field(max_length=200)
    indicators: dict | None = None


def session_key(token):
    return hashlib.sha256(token.encode()).hexdigest()


def account_router(db, pair):
    router = APIRouter(prefix="/account")
    users, sessions = db.web_users, db.web_sessions

    def current(request: Request):
        key = session_key(request.cookies.get(COOKIE, ""))
        session = sessions.find_one({"_id": key, "expires": {"$gt": datetime.now(timezone.utc)}})
        if session:
            user = users.find_one({"_id": session["username"], "salt": session["salt"]})
            if user:
                return user
        raise HTTPException(401, "Phiên đăng nhập đã hết hạn.")

    def issue(response, user):
        token = secrets.token_urlsafe(32)
        sessions.insert_one({"_id": session_key(token), "username": user["_id"], "salt": user["salt"],
                             "expires": datetime.now(timezone.utc) + timedelta(seconds=TTL)})
        response.set_cookie(COOKIE, token, max_age=TTL, httponly=True, samesite="strict")
        return {"username": user["_id"]}

    @router.post("/login")
    def login(data: Login, response: Response):
        user = users.find_one({"_id": data.username})
        candidate = digest(data.password, user["salt"] if user else bytes(16))
        if not user or not hmac.compare_digest(user["hash"], candidate):
            raise HTTPException(401, "Tên đăng nhập hoặc mật khẩu không đúng.")
        sessions.create_index("expires", expireAfterSeconds=0)
        return issue(response, user)

    @router.post("/logout")
    def logout(request: Request, response: Response):
        sessions.delete_one({"_id": session_key(request.cookies.get(COOKIE, ""))})
        response.delete_cookie(COOKIE)

    @router.get("/session")
    def session(request: Request):
        if COOKIE not in request.cookies:
            return None
        return {"username": current(request)["_id"]}

    @router.get("")
    def profile(request: Request):
        user = current(request)
        return dict(username=user["_id"], created_ms=user["created_ms"], rules_total=0, rules_enabled=0,
                    drawings_total=sum(len(c["drawings"]) for c in user.get("charts", {}).values()))

    @router.post("/password")
    def password(data: Password, request: Request, response: Response):
        user = current(request)
        if not hmac.compare_digest(user["hash"], digest(data.current, user["salt"])):
            raise HTTPException(400, "Mật khẩu hiện tại không đúng.")
        updated = credentials(data.next)
        result = users.update_one({"_id": user["_id"], "salt": user["salt"]}, {"$set": updated})
        if not result.matched_count:
            raise HTTPException(401, "Hãy đăng nhập lại.")
        return issue(response, {**user, **updated})

    @router.get("/chart/{symbol}")
    def chart(symbol: str, request: Request):
        return current(request).get("charts", {}).get(pair(symbol), {"drawings": [], "indicators": None})

    @router.put("/chart/{symbol}")
    def save(symbol: str, data: Chart, request: Request):
        user = current(request)
        users.update_one({"_id": user["_id"]}, {"$set": {"charts." + pair(symbol): data.model_dump()}})

    return router


if __name__ == "__main__":
    username = sys.argv[1].strip()
    password = getpass("Mật khẩu: ") if sys.stdin.isatty() else sys.stdin.readline().rstrip("\r\n")
    if not 1 <= len(username) <= 64 or not 1 <= len(password) <= 256:
        sys.exit("Tên hoặc mật khẩu không hợp lệ.")
    with MongoClient(os.environ["MONGO_URI"]) as client:
        result = client.crypto.web_users.update_one(
            {"_id": username}, {"$setOnInsert": dict(created_ms=int(time.time() * 1000), **credentials(password))},
            upsert=True)
        print("Đã tạo tài khoản." if result.upserted_id else "Tài khoản đã tồn tại, giữ nguyên mật khẩu.")
