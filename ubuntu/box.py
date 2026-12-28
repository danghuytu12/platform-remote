#!/usr/bin/python3
"""Hộp khóa cho lệnh Claude tự chạy trên Ubuntu, dùng Landlock và seccomp có sẵn trong nhân Linux, không cần quyền quản trị.

  box.py look <lệnh>   chỉ xem: không ghi, không ra mạng, không gọi được chương trình khác qua D-Bus
  box.py work <lệnh>   tạo mới được, không xóa, không đổi tên, không đụng tới cấu hình và chỗ chứa bí mật
Không khóa được thì không chạy.
"""
import ctypes
import os
import re
import struct
import sys
import time

HOME = os.path.realpath(os.path.expanduser('~'))
EXECUTE, WRITE, READ, READ_DIR, RMDIR, UNLINK, MKDIR, MKREG, MKFIFO, MKSYM, REFER, TRUNCATE = (1 << n for n in (0, 1, 2, 3, 4, 5, 7, 8, 10, 12, 13, 14))
FILE_ONLY = EXECUTE | WRITE | READ | TRUNCATE
SEE = EXECUTE | READ | READ_DIR
MAKE = WRITE | MKDIR | MKREG | MKFIFO | MKSYM | TRUNCATE
DROP = UNLINK | RMDIR | REFER

SECRET = re.compile(r'^(\.env.*|\.(netrc|npmrc|pypirc|git-credentials)|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|p8|kdbx|keystore|jks|ovpn))$', re.I)
# Thư mục ẩn trong nhà đều bị chặn, trừ các công cụ lập trình.
TOOLS = ['.nvm', '.cargo', '.rustup', '.pyenv', '.bun', '.deno', '.sdkman', '.local/bin', '.local/lib', '.local/share/pnpm', '.local/share/claude']
CACHE = ['.cache/pip', '.cache/yarn', '.cache/go-build', '.cache/node', '.npm']

libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long


def stop(why):
    print(f'Hộp khóa không bật được nên lệnh chưa chạy: {why}', file=sys.stderr)
    sys.exit(126)


def syscall(n, *args):
    r = libc.syscall(ctypes.c_long(n), *args)
    if r < 0:
        raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()))
    return r


class Landlock:
    def __init__(self):
        try:
            self.abi = syscall(444, None, ctypes.c_size_t(0), ctypes.c_uint(1))
        except OSError as err:
            stop(f'nhân Linux chưa có Landlock ({err.strerror})')
        self.all = (1 << {1: 13, 2: 14}.get(self.abi, 15)) - 1
        attr = struct.pack('Q', self.all)
        self.fd = syscall(444, attr, ctypes.c_size_t(len(attr)), ctypes.c_uint(0))

    def allow(self, path, rights):
        try:
            fd = os.open(path, os.O_PATH | os.O_CLOEXEC | os.O_NOFOLLOW)
        except OSError:
            return
        try:
            mode = os.fstat(fd).st_mode & 0o170000
            if mode == 0o120000:
                return  # đường tắt: nơi nó trỏ tới phải tự được phép
            rights &= self.all if mode == 0o040000 else self.all & FILE_ONLY
            if rights:
                syscall(445, ctypes.c_int(self.fd), ctypes.c_uint(1), struct.pack('=Qi', rights, fd), ctypes.c_uint(0))
        finally:
            os.close(fd)

    def lock(self):
        if libc.prctl(38, ctypes.c_ulong(1), ctypes.c_ulong(0), ctypes.c_ulong(0), ctypes.c_ulong(0)):
            stop('no_new_privs')
        syscall(446, ctypes.c_int(self.fd), ctypes.c_uint(0))


class Scan:
    """Tìm file bí mật nằm lẫn trong thư mục thường. Landlock chỉ biết cho phép, nên thư mục có bí mật thì cho phép từng mục còn lại."""

    def __init__(self, box, rights, drop):
        self.box, self.rights, self.drop, self.end, self.skipped = box, rights, drop, time.monotonic() + 3, 0

    def grant(self, path):
        clean = self.walk(path)
        if clean:
            self.box.allow(path, self.rights)

    def walk(self, path):
        """True nếu cả cây không có bí mật. Có thì tự cho phép từng phần rồi trả về False."""
        if time.monotonic() > self.end:
            self.skipped += 1
            return False
        good, clean = [], True
        try:
            with os.scandir(path) as it:
                for e in it:
                    if SECRET.match(e.name):
                        clean = False
                    elif e.is_symlink():
                        continue
                    elif e.name == '.git' and self.drop:
                        self.box.allow(e.path, self.rights | DROP)
                        good.append(e.path)
                    elif e.is_dir(follow_symlinks=False) and e.name not in ('node_modules', '.git'):
                        if self.walk(e.path):
                            good.append(e.path)
                        else:
                            clean = False
                    else:
                        good.append(e.path)
        except OSError:
            return True  # không mở được thì lệnh cũng không mở được
        if not clean:
            for p in good:
                self.box.allow(p, self.rights)
            self.box.allow(path, self.rights & MAKE)
        return clean


def files(mode):
    box = Landlock()
    work = mode == 'work'
    box.allow('/', READ_DIR)
    for name in os.listdir('/'):
        if name not in ('home', 'root', 'run', 'mnt', 'media', 'srv', 'tmp', 'lost+found'):
            box.allow(f'/{name}', SEE)
    for p in ('/run/systemd/resolve', '/run/NetworkManager/resolv.conf'):
        box.allow(p, SEE)
    for p in ('/dev/null', '/dev/zero', '/dev/full', '/dev/tty', '/dev/ptmx', '/dev/pts'):
        box.allow(p, SEE | WRITE)
    for p in ('/tmp', '/var/tmp', '/dev/shm') if work else ('/tmp', '/var/tmp'):
        box.allow(p, SEE | (MAKE | DROP if work else 0))
    scan = Scan(box, SEE | (MAKE if work else 0), work)
    for name in sorted(os.listdir(HOME)):
        path = os.path.join(HOME, name)
        if not name.startswith('.') and name != 'snap' and not SECRET.match(name) and not os.path.islink(path):
            scan.grant(path)
    for p in ('/mnt', '/media', '/srv'):
        scan.grant(p)
    if work:
        for p in TOOLS:
            box.allow(os.path.join(HOME, p), SEE)
        for p in CACHE:
            box.allow(os.path.join(HOME, p), SEE | MAKE | DROP)
    if scan.skipped:
        print('[Có nhiều file quá nên vài thư mục chưa xem được]', file=sys.stderr)
    return box


class Arg(ctypes.Structure):
    _fields_ = [('arg', ctypes.c_uint), ('op', ctypes.c_int), ('a', ctypes.c_uint64), ('b', ctypes.c_uint64)]


def calls(mode):
    """Chặn các lời gọi hệ thống. Không có ổ cắm nội bộ thì lệnh không nhờ được chương trình ngoài hộp làm hộ."""
    try:
        sec = ctypes.CDLL('libseccomp.so.2')
    except OSError as err:
        stop(err)
    sec.seccomp_init.restype = ctypes.c_void_p
    sec.seccomp_init.argtypes = [ctypes.c_uint32]
    sec.seccomp_rule_add_array.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint, ctypes.POINTER(Arg)]
    sec.seccomp_load.argtypes = [ctypes.c_void_p]
    ctx = sec.seccomp_init(0x7fff0000)
    deny = 0x00050000 | 1  # EPERM

    def add(name, *args):
        n = sec.seccomp_syscall_resolve_name(name.encode())
        if n >= 0 and sec.seccomp_rule_add_array(ctx, deny, n, len(args), (Arg * len(args))(*args)):
            stop(f'seccomp {name}')

    banned = ['io_uring_setup', 'ptrace', 'process_vm_readv', 'process_vm_writev', 'pidfd_getfd', 'mount', 'umount2', 'unshare', 'setns', 'bpf', 'userfaultfd',
              'keyctl', 'add_key', 'request_key', 'perf_event_open']
    if mode == 'look':
        add('socket', Arg(0, 1, 16, 0))  # chỉ còn AF_NETLINK, để xem được địa chỉ mạng
        banned += ['kill', 'tkill', 'tgkill', 'rt_sigqueueinfo', 'pidfd_send_signal', 'chmod', 'fchmod', 'fchmodat', 'fchmodat2', 'chown', 'fchown', 'lchown', 'fchownat',
                   'truncate', 'utime', 'utimes', 'utimensat', 'futimesat', 'setxattr', 'lsetxattr', 'fsetxattr', 'removexattr', 'lremovexattr', 'fremovexattr']
    else:
        add('socket', Arg(0, 4, 1, 0))  # AF_UNIX
    for name in banned:
        add(name)
    if not ctx or sec.seccomp_load(ctx):
        stop('seccomp')


def main():
    mode, command = sys.argv[1:3]
    if mode not in ('look', 'work'):
        stop(mode)
    box = files(mode)
    box.lock()
    calls(mode)
    os.execv('/bin/bash', ['bash', '--noprofile', '--norc', *(['-o', 'noclobber'] if mode == 'work' else []), '-c', command])


if __name__ == '__main__':
    try:
        main()
    except OSError as problem:
        stop(problem)
