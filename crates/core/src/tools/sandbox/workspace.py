"""Trusted file bridge, invoked with Python -I -S -B in a networkless task container."""
import base64
import codecs
import json
import os
import stat
import sys

MAX_FILE = 8 * 1024 * 1024
MAX_PREVIEW = 16384
DIRECTORY = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY


def require(condition, message):
    if not condition:
        raise ValueError(message)


def component(name):
    return (name and not name.startswith(".") and not name.endswith(".") and name == name.strip()
            and len(name.encode("utf-8")) <= 160
            and all(c.isalnum() or c in "_-. ()" for c in name))


def descend(parts, create):
    fd = os.open("/workspace", DIRECTORY)
    for name in parts:
        if create:
            try:
                os.mkdir(name, 0o700, dir_fd=fd)
            except FileExistsError:
                pass
        child = os.open(name, DIRECTORY, dir_fd=fd)
        os.close(fd)
        fd = child
    return fd


def listing(fd, offset):
    items = []
    with os.scandir(fd) as entries:
        for n, entry in enumerate(entries):
            require(n < 5000, "当前目录超过 5000 项，请选择子目录")
            if not component(entry.name):
                continue
            meta = entry.stat(follow_symlinks=False)
            folder = stat.S_ISDIR(meta.st_mode)
            if folder or (stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1):
                items.append(dict(name=entry.name, directory=folder,
                                  size_bytes=None if folder else meta.st_size))
    items.sort(key=lambda item: (not item["directory"], item["name"]))
    return dict(entries=items[offset:offset + 50], total=len(items),
                has_more=len(items) > offset + 50)


def read_file(fd, name, export):
    raw = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(raw, "rb") as handle:
        meta = os.fstat(raw)
        require(stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1, "只允许普通文件")
        if export:
            require(0 < meta.st_size <= MAX_FILE, "成果必须为 1 字节至 8 MiB")
            data = handle.read(MAX_FILE + 1)
            require(len(data) == meta.st_size, "文件大小已改变")
            return dict(content=base64.b64encode(data).decode("ascii"))
        data = handle.read(MAX_PREVIEW + 1)
        truncated = len(data) > MAX_PREVIEW
        try:
            text = codecs.getincrementaldecoder("utf-8")().decode(data[:MAX_PREVIEW], final=not truncated)
        except UnicodeDecodeError:
            text = None
        if text is None or "\x00" in text:
            return dict(binary=True, size_bytes=meta.st_size)
        return dict(text=text, truncated=truncated, size_bytes=meta.st_size)


def create_file(fd, name, data):
    require(len(data) <= MAX_FILE, "写入文件不能超过 8 MiB")
    tmp = ".task-" + os.urandom(16).hex()
    raw = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
    try:
        with os.fdopen(raw, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(raw)
        # Link once instead of overwriting an existing file through rename().
        os.link(tmp, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
    finally:
        os.unlink(tmp, dir_fd=fd)
    return dict(size_bytes=len(data))


def run(request):
    action = request["op"]
    path = request["path"]
    parts = [] if not path and action == "list" else path.split("/")
    require(len(parts) <= 16 and all(component(p) for p in parts), "请使用工作区内的相对路径")
    if action == "list":
        return listing(descend(parts, False), request["offset"])
    fd = descend(parts[:-1], action == "write")
    if action == "write":
        return create_file(fd, parts[-1], base64.b64decode(request["content"], validate=True))
    require(action in ("read", "export"), "未知文件操作")
    return read_file(fd, parts[-1], action == "export")


try:
    result = run(json.load(sys.stdin))
except FileExistsError:
    result = {"error": "同名文件已存在，请换个名称"}
except (FileNotFoundError, NotADirectoryError):
    result = {"error": "文件或目录不存在"}
except ValueError as exc:
    result = {"error": str(exc)[:100]}
except OSError:
    result = {"error": "无法访问，仅允许工作区内的普通文件或目录"}
print(json.dumps(result, ensure_ascii=False))
