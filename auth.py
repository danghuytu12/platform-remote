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
import unicodedata

ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"   # bỏ ký tự dễ nhầm: i l o 0 1
SESSION_HOURS = 12
REMEMBER_DAYS = 30     # khi người dùng chọn "Nhớ điện thoại này"
REMEMBER_MAX = 10      # nhớ nhiều nhất chừng này điện thoại
MIN_LENGTH = 8


def _hash(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1).hex()


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def write_private(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(data)


def _store(path, password, exact):
    # Ghi ra tệp tạm rồi đổi tên, để công cụ đang chạy không bao giờ đọc phải tệp dở dang.
    salt, tmp = secrets.token_bytes(16), path.with_suffix(".tmp")
    write_private(tmp, json.dumps({"salt": salt.hex(), "hash": _hash(password, salt), "exact": exact}))
    os.replace(tmp, path)


def new_password(path):
    """Mật khẩu ngẫu nhiên: gõ hoa hay thường đều được."""
    password = "-".join("".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(3))
    _store(path, password, exact=False)
    return password


def weakness(password):
    """Lý do mật khẩu tự đặt chưa dùng được; chuỗi rỗng nếu dùng được."""
    if len(password) < MIN_LENGTH:
        return f"Mật khẩu cần ít nhất {MIN_LENGTH} ký tự."
    if len(password) > 200:
        return "Mật khẩu quá dài."
    if password != password.strip():
        return "Mật khẩu không được bắt đầu hoặc kết thúc bằng dấu cách."
    if password.isdigit():
        return "Mật khẩu chỉ có số thì dễ đoán, hãy thêm chữ."
    if len(set(password.lower())) < 5:
        return "Mật khẩu lặp lại quá nhiều ký tự giống nhau."
    if any(w in password.lower() for w in ("password", "matkhau", "12345678", "qwerty")):
        return "Mật khẩu này quá phổ biến, hãy chọn mật khẩu khác."
    return ""


def set_password(path, password):
    """Mật khẩu tự đặt: phải gõ đúng cả chữ hoa, chữ thường."""
    if why := weakness(password):
        raise ValueError(why)
    _store(path, unicodedata.normalize("NFC", password), exact=True)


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
        self.path, self.stamp = path, None
        self.phones_file = path.with_name("phones.json")
        self.tokens, self.phones, self.lock = {}, {}, threading.Lock()
        self._reload()

    def _reload(self):
        """Mật khẩu vừa đổi thì dùng ngay, và mọi máy đang đăng nhập phải đăng nhập lại."""
        with self.lock:
            st = os.stat(self.path)
            stamp = (st.st_ino, st.st_mtime_ns)
            if stamp != self.stamp:
                with open(self.path) as f:
                    self.cfg = json.load(f)
                self.stamp, self.tokens = stamp, {}
                self.phones = self._load_phones()

    # Điện thoại được nhớ: chỉ lưu bản băm của mã phiên, kèm muối của mật khẩu lúc đó.
    # Đổi mật khẩu thì muối đổi theo, nên mọi điện thoại đã nhớ tự hết hiệu lực.
    def _load_phones(self):
        try:
            data = json.loads(self.phones_file.read_text())
            if data["for"] != self.cfg["salt"]:
                return {}
            return {str(k): float(v) for k, v in data["phones"].items()}
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return {}

    def _save_phones(self):
        tmp = self.phones_file.with_suffix(".tmp")
        write_private(tmp, json.dumps({"for": self.cfg["salt"], "phones": self.phones}))
        os.replace(tmp, self.phones_file)

    def check_password(self, password):
        self._reload()
        cfg = self.cfg
        password = (unicodedata.normalize("NFC", password) if cfg.get("exact")
                    else password.strip().lower())
        return hmac.compare_digest(_hash(password, bytes.fromhex(cfg["salt"])), cfg["hash"])

    def create(self, remember=False):
        token = secrets.token_urlsafe(32)
        with self.lock:
            now = time.time()
            if remember:
                keep = sorted(((e, k) for k, e in self.phones.items() if e > now), reverse=True)
                self.phones = {k: e for e, k in keep[:REMEMBER_MAX - 1]}
                self.phones[_digest(token)] = now + REMEMBER_DAYS * 86400
                self._save_phones()
            else:
                self.tokens = {t: e for t, e in self.tokens.items() if e > now}
                self.tokens[token] = now + SESSION_HOURS * 3600
        return token

    def remembered(self, token):
        with self.lock:
            return self.phones.get(_digest(token), 0) > time.time()

    def valid(self, token):
        self._reload()
        with self.lock:
            return max(self.tokens.get(token, 0), self.phones.get(_digest(token), 0)) > time.time()

    def drop(self, token):
        with self.lock:
            self.tokens.pop(token, None)
            if self.phones.pop(_digest(token), None):
                self._save_phones()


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
