"""Gửi và lấy tệp giữa iPhone và thư mục cá nhân trên máy Ubuntu."""
import os
import shutil
import subprocess
from pathlib import Path

RESERVE = 1 << 30      # luôn chừa lại 1 GB trống trên máy


class FileError(Exception):
    """Lỗi có thể đưa thẳng cho người dùng đọc."""


def resolve(root, rel):
    """Đổi đường dẫn iPhone gửi lên thành đường dẫn thật. Không cho ra ngoài `root`, không cho mục ẩn."""
    parts = [p for p in str(rel).split("/") if p]
    if "\0" in str(rel) or any(p.startswith(".") for p in parts):
        raise FileError("Không mở được mục này.")
    root = root.resolve()
    path = root.joinpath(*parts).resolve()
    if path != root and root not in path.parents:
        raise FileError("Không mở được mục này.")
    if any(p.startswith(".") for p in path.relative_to(root).parts):   # lối tắt trỏ tới mục ẩn
        raise FileError("Không mở được mục này.")
    return path


def listing(root, rel):
    folder, out = resolve(root, rel), []
    try:
        for e in os.scandir(folder):
            if e.name.startswith("."):
                continue
            try:
                st = e.stat()
                out.append({"name": e.name, "dir": e.is_dir(), "size": st.st_size, "time": st.st_mtime})
            except OSError:
                continue       # lối tắt hỏng
    except OSError as e:
        raise FileError("Không mở được thư mục này.") from e
    out.sort(key=lambda f: (not f["dir"], -f["time"] if not f["dir"] else 0, f["name"].lower()))
    return out


def user_dir(kind, fallback):
    """Thư mục chuẩn của người dùng, ví dụ DOWNLOAD hoặc PICTURES."""
    try:
        got = subprocess.run(["xdg-user-dir", kind], capture_output=True, text=True, timeout=3).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        got = ""
    path = Path(got) if got else Path.home() / fallback
    path.mkdir(parents=True, exist_ok=True)
    return path


def download_dir():
    return user_dir("DOWNLOAD", "Downloads")


def clean_name(name):
    name = "".join(c for c in str(name).replace("\\", "/").split("/")[-1] if c.isprintable()).strip()
    name = name.lstrip(".") or "tep-tu-iphone"
    stem, ext = os.path.splitext(name)
    while len((stem + ext).encode()) > 200:
        stem, ext = (stem[:-1], ext) if stem else (ext[:50], "")
    return stem + ext


def save(folder, name, stream, size, alive=lambda: None):
    """Ghi tệp vào `folder`, không bao giờ đè lên tệp có sẵn. Đứt giữa chừng thì bỏ phần dở dang."""
    if shutil.disk_usage(folder).free - size < RESERVE:
        raise FileError("Máy Ubuntu không còn đủ chỗ trống.")
    stem, ext = os.path.splitext(clean_name(name))
    n = 0
    while True:
        path = folder / (f"{stem} ({n}){ext}" if n else stem + ext)
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
            break
        except FileExistsError:
            n += 1
    try:
        with os.fdopen(fd, "wb") as f:
            left = size
            while left:
                block = stream.read(min(left, 1 << 18))
                if not block:
                    raise ConnectionResetError("iPhone ngắt giữa chừng")
                f.write(block)
                left -= len(block)
                alive()
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return path
