"""Mật khẩu của công cụ, phiên đăng nhập, chống dò mật khẩu, và kiểm tra mật khẩu Ubuntu."""
import ctypes
import ctypes.util
import getpass
import hashlib
import hmac
import json
import os
import secrets
import threading
import time

ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"   # bỏ ký tự dễ nhầm: i l o 0 1
SESSION_HOURS = 12


def _hash(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1).hex()


def write_private(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(data)


def new_password(path):
    password = "-".join("".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(3))
    salt = secrets.token_bytes(16)
    write_private(path, json.dumps({"salt": salt.hex(), "hash": _hash(password, salt)}))
    return password


class Throttle:
    """Sai 5 lần thì phải chờ 1 phút, sai tiếp thì chờ gấp đôi, tối đa 15 phút."""

    def __init__(self, free=5, base=60, cap=900, clock=time.monotonic):
        self.free, self.base, self.cap, self.clock = free, base, cap, clock
        self.items, self.lock = {}, threading.Lock()

    def wait(self, key):
        with self.lock:
            return max(0, round(self.items.get(key, (0, 0))[1] - self.clock()))

    def fail(self, key):
        with self.lock:
            n = self.items.get(key, (0, 0))[0] + 1
            pause = min(self.base * 2 ** (n - self.free), self.cap) if n >= self.free else 0
            self.items[key] = (n, self.clock() + pause)

    def ok(self, key):
        with self.lock:
            self.items.pop(key, None)


class Sessions:
    def __init__(self, path):
        with open(path) as f:
            self.cfg = json.load(f)
        self.tokens, self.lock = {}, threading.Lock()

    def check_password(self, password):
        got = _hash(password.strip().lower(), bytes.fromhex(self.cfg["salt"]))
        return hmac.compare_digest(got, self.cfg["hash"])

    def create(self):
        token = secrets.token_urlsafe(32)
        with self.lock:
            now = time.time()
            self.tokens = {t: e for t, e in self.tokens.items() if e > now}
            self.tokens[token] = now + SESSION_HOURS * 3600
        return token

    def valid(self, token):
        with self.lock:
            return self.tokens.get(token, 0) > time.time()

    def drop(self, token):
        with self.lock:
            self.tokens.pop(token, None)


# --- Mật khẩu Ubuntu (PAM): cùng cách màn hình khoá của máy kiểm tra ------------
class _Msg(ctypes.Structure):
    _fields_ = [("style", ctypes.c_int), ("msg", ctypes.c_char_p)]


class _Resp(ctypes.Structure):
    _fields_ = [("resp", ctypes.c_void_p), ("retcode", ctypes.c_int)]


_CONV = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_int, ctypes.POINTER(ctypes.POINTER(_Msg)),
                         ctypes.POINTER(ctypes.POINTER(_Resp)), ctypes.c_void_p)


class _Conv(ctypes.Structure):
    _fields_ = [("conv", _CONV), ("data", ctypes.c_void_p)]


def check_ubuntu_password(password, user=None):
    if "\0" in password:
        return False
    pam = ctypes.CDLL("libpam.so.0")
    libc = ctypes.CDLL(None)
    libc.calloc.restype = ctypes.c_void_p
    libc.calloc.argtypes = [ctypes.c_size_t, ctypes.c_size_t]
    libc.strdup.restype = ctypes.c_void_p
    libc.strdup.argtypes = [ctypes.c_char_p]
    secret = password.encode()

    def converse(n, msgs, out, _data):
        arr = ctypes.cast(libc.calloc(n, ctypes.sizeof(_Resp)), ctypes.POINTER(_Resp))
        for i in range(n):
            if msgs[i].contents.style == 1:     # hỏi mật khẩu
                arr[i].resp = libc.strdup(secret)
        out[0] = arr
        return 0

    conv, handle = _Conv(_CONV(converse), None), ctypes.c_void_p()
    pam.pam_start.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.POINTER(_Conv),
                              ctypes.POINTER(ctypes.c_void_p)]
    pam.pam_authenticate.argtypes = pam.pam_acct_mgmt.argtypes = pam.pam_end.argtypes = [
        ctypes.c_void_p, ctypes.c_int]
    rc = pam.pam_start(b"login", (user or getpass.getuser()).encode(),
                       ctypes.byref(conv), ctypes.byref(handle))
    if rc:
        return False
    try:
        DISALLOW_EMPTY = 1
        rc = pam.pam_authenticate(handle, DISALLOW_EMPTY)
        return rc == 0
    finally:
        pam.pam_end(handle, rc)
