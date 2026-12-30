"""Temporary deployment files. Only a verified release can own a cleanup plan."""
from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import subprocess
from pathlib import Path

WORK = "deployment-work"
OWNER = ".yuantuan-release"
INVENTORY = "reviewed-work.json"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def directory(path: Path):
    require(path.resolve(strict=True) == path and path.is_dir() and not path.is_mount(),
            f"unsafe directory {path}")
    return path


def regular(path: Path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and path.resolve() == path,
            f"unsafe file {path}")
    return path


def digest(path):
    with regular(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def prepare(root, revision):
    """Reserve a private scratch tree for CI downloads, test copies and executables."""
    require(re.fullmatch("[a-f0-9]{40}", revision), "expected full commit SHA")
    release = directory(root / "releases") / revision
    release.mkdir(mode=0o700, exist_ok=True)
    directory(release)
    require(not os.path.lexists(release / "deployed.json"), "release already deployed")
    work = release / WORK
    if not work.exists():
        work.mkdir(mode=0o700)
        with (work / OWNER).open("x") as stream:
            stream.write(revision + "\n")
    require(regular(directory(work) / OWNER).read_text().strip() == revision,
            "workspace belongs to a different release")
    return work


def _legacy_path(root, name):
    """Only explicitly reviewed files in the old deployment layouts are eligible."""
    require(isinstance(name, str) and not any(p in ("", ".", "..") for p in name.split("/")),
            "invalid historical path")
    parts = name.split("/")
    if parts[0] == root.name and len(parts) >= 2:
        if len(parts) == 2:
            require(re.fullmatch(r"yuantuan-(runtime|browser)-[a-f0-9]{7,40}\.tar\.gz", parts[1]),
                    "not a deployment archive")
            return root / parts[1], root
        require(re.fullmatch(r"deploy-(?:[a-z0-9-]+-)?[a-f0-9]{7,40}|stage-[a-f0-9]{7,40}(?:-[\w-]+)?",
                             parts[1]), "not a deployment directory")
        parent = root / parts[1]
    else:
        require(len(parts) > 1 and re.fullmatch(r"yuantuan-[a-z0-9-]+-verify-[0-9]{8}", parts[0]),
                "not a verification directory")
        parent = root.parent / parts[0]
    require(".git" not in parts and parts[-1] not in ("deployed.json", "yuantuan-sandbox.tar.gz"),
            "protected workspace file")
    return root.parent / name, parent


def _stamp(path):
    info = regular(path).lstat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


class WorkPlan:
    def __init__(self):
        self.files = {}
        self.directories = set()
        self.markers = set()

    def add(self, path, boundary, checksum=None):
        require(path.is_relative_to(boundary) and path != boundary, "outside workspace")
        parent = path.parent
        while parent != boundary:
            if parent not in self.directories:
                self.directories.add(directory(parent))
            parent = parent.parent
        directory(boundary)
        stamp = _stamp(path)
        if checksum is not None:
            require(digest(path) == checksum, f"changed deployment file {path}")
        self.files[path] = stamp

    def marker(self, path):
        self.add(path, path.parent)
        self.markers.add(path)

    def collect(self, root, revision):
        folder = directory(root / "releases" / revision)
        work = folder / WORK
        if work.exists() or work.is_symlink():
            directory(work)
            marker = work / OWNER
            if marker.exists() or marker.is_symlink():
                require(regular(marker).read_text().strip() == revision, "wrong deployment workspace")
                self.marker(marker)
                self.directories.add(work)
                for base, folders, files in os.walk(work, onerror=_raise):
                    for name in folders:
                        self.directories.add(directory(Path(base) / name))
                    for name in files:
                        self.add(Path(base) / name, work)

        manifest = folder / INVENTORY
        if manifest.exists() or manifest.is_symlink():
            data = json.loads(regular(manifest).read_text())
            require(data["revision"] == revision and isinstance(data["files"], dict),
                    "invalid historical inventory")
            for name, checksum in data["files"].items():
                path, boundary = _legacy_path(root, name)
                if not path.exists() and not path.is_symlink():
                    continue  # An interrupted cleanup may already have retired this file.
                require(re.fullmatch("[a-f0-9]{64}", checksum), "missing historical digest")
                self.add(path, boundary, checksum)
                if boundary != root:
                    self.directories.add(boundary)
            self.marker(manifest)

    def check(self, mounts):
        if not self.files:
            return
        for folder in self.directories:
            directory(folder)
        for path, before in self.files.items():
            require(_stamp(path) == before, f"deployment file changed {path}")
        paths = self.files.keys() | self.directories
        # is_mount() alone does not recognize a bind mount on the same filesystem.
        with open("/proc/self/mountinfo", encoding="utf-8", errors="surrogateescape") as mounts_file:
            for line in mounts_file:
                target = re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), line.split()[4])
                require(Path(target) not in paths, "host mount inside deployment workspace")
        ancestors = {parent for path in paths for parent in path.parents}
        for source in mounts():
            require(source not in paths and source not in ancestors and not paths.intersection(source.parents),
                    "deployment files still mounted by a container")
        held = _open_ids()
        require(not any((s.st_dev, s.st_ino) in held for s in map(Path.stat, paths)),
                "deployment files still in use")

    def retire(self):
        # Receipts and the ownership marker must survive any partial failure.
        for path in sorted(self.files, key=lambda p: p in self.markers):
            parent = os.open(directory(path.parent), os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                require(_stamp(path) == self.files[path], f"deployment file changed {path}")
                info = os.stat(path.name, dir_fd=parent, follow_symlinks=False)
                require((info.st_dev, info.st_ino) == self.files[path][:2], "file replaced")
                os.unlink(path.name, dir_fd=parent)
            finally:
                os.close(parent)
        for path in sorted(self.directories, key=lambda p: len(p.parts), reverse=True):
            if not any(directory(path).iterdir()):
                path.rmdir()


def _raise(error):
    raise error


def _open_ids():
    # Use the system tool for cross-user visibility. Neither paths nor credentials
    # are requested. Excluding thread duplicates greatly reduces the output.
    command = ["/usr/bin/lsof", "-nP", "-w", "-Ki", "-FfDi"]
    if os.geteuid():
        command = ["/usr/bin/sudo", "-n", *command]
    with open(__file__, "rb") as probe:
        info = os.fstat(probe.fileno())
        data = subprocess.check_output(command, timeout=45)
    held = {(int(dev, 16), int(ino))
            for dev, ino in re.findall(rb"^D(0x[0-9a-fA-F]+)\ni([0-9]+)$", data, re.M)}
    require((info.st_dev, info.st_ino) in held, "cannot confirm open-file visibility")
    return held
