#!/usr/bin/python3
"""Hỏi Ubuntu xem mật khẩu đọc từ stdin có đúng là mật khẩu của người đang chạy không.

  mat-khau.py           thoát 0 là đúng, 1 là sai
  mat-khau.py mo-khoa   đúng thì mở khóa màn hình luôn
Mật khẩu không đi qua tham số lệnh, vì chương trình khác xem được tham số.
"""
import ctypes
import os
import pwd
import subprocess
import sys


class Msg(ctypes.Structure):
    _fields_ = [('style', ctypes.c_int), ('msg', ctypes.c_char_p)]


class Resp(ctypes.Structure):
    _fields_ = [('resp', ctypes.c_void_p), ('retcode', ctypes.c_int)]


CONVERSE = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_int, ctypes.POINTER(ctypes.POINTER(Msg)), ctypes.POINTER(ctypes.POINTER(Resp)), ctypes.c_void_p)


class Conv(ctypes.Structure):
    _fields_ = [('conv', CONVERSE), ('data', ctypes.c_void_p)]


def check(secret, user):
    if not secret or b'\0' in secret:
        return False
    pam, libc = ctypes.CDLL('libpam.so.0'), ctypes.CDLL(None)
    libc.calloc.restype = libc.strdup.restype = ctypes.c_void_p
    libc.calloc.argtypes = [ctypes.c_size_t, ctypes.c_size_t]
    libc.strdup.argtypes = [ctypes.c_char_p]

    def converse(n, msgs, out, _data):
        answers = ctypes.cast(libc.calloc(n, ctypes.sizeof(Resp)), ctypes.POINTER(Resp))
        for i in range(n):
            if msgs[i].contents.style == 1:  # hỏi mật khẩu
                answers[i].resp = libc.strdup(secret)
        out[0] = answers
        return 0

    conv, handle = Conv(CONVERSE(converse), None), ctypes.c_void_p()
    pam.pam_start.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.POINTER(Conv), ctypes.POINTER(ctypes.c_void_p)]
    pam.pam_authenticate.argtypes = pam.pam_end.argtypes = [ctypes.c_void_p, ctypes.c_int]
    if pam.pam_start(b'login', user.encode(), ctypes.byref(conv), ctypes.byref(handle)):
        return False
    rc = pam.pam_authenticate(handle, 1)  # 1: không nhận mật khẩu trống
    pam.pam_end(handle, rc)
    return rc == 0


def unlock(user):
    """Nhờ hệ thống mở khóa phiên đang ngồi ở máy, nên không phải gõ mật khẩu vào màn hình khóa."""
    session = subprocess.run(['loginctl', 'show-user', user, '-p', 'Display', '--value'], capture_output=True, text=True, timeout=5).stdout.strip()
    return bool(session) and subprocess.run(['loginctl', 'unlock-session', session], timeout=5).returncode == 0


def main(args, secret):
    user = pwd.getpwuid(os.getuid()).pw_name
    return 0 if check(secret, user) and (args != ['mo-khoa'] or unlock(user)) else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:], sys.stdin.buffer.read(4096)))
