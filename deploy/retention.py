"""Retention for successful deployments only. Call under the deployment lock."""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import subprocess
import zipfile
from contextlib import closing
from dataclasses import asdict, dataclass
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from workspaces import WorkPlan, digest, directory, regular, require

ZONE = ZoneInfo("Asia/Shanghai")
DB = "yuantuan.db"
RUNTIME = ("runtime.tgz", "configs.sha256", "previous-browser", "rollback-tag", "snapshot-files")
MANIFEST = "checksums"
DAILY = "retained-db.sha256"
RECEIPT = "deployed.json"
COMPONENTS = ("runtime", "browser")
REPOS = {"runtime": "yuantuan", "browser": "yuantuan-task-browser"}
ACTIVE = {"runtime": "yuantuan:local", "browser": "yuantuan-task-browser:v1"}
SHA = re.compile(r"[0-9a-f]{40}")
IMAGE = re.compile(r"sha256:[0-9a-f]{64}")
LABEL = 'index .Config.Labels "org.opencontainers.image.revision"'


def verify_db(path):
    with closing(sqlite3.connect(regular(path).as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)]
                and db.execute("SELECT 1 FROM sqlite_master WHERE name='messages'").fetchone(),
                f"bad database {path}")


def verify_snapshot(folder: Path, daily=False):
    manifest = DAILY if daily else MANIFEST
    expected = {DB} if daily else {DB, *RUNTIME}
    lines = regular(folder / manifest).read_text().splitlines()
    hashes = {}
    for line in lines:
        checksum, filename = line.split("  ", 1)
        require(filename in expected and filename not in hashes and re.fullmatch("[0-9a-f]{64}", checksum),
                f"unexpected entry in {folder / manifest}")
        hashes[filename] = checksum
    require(hashes.keys() == expected, f"incomplete snapshot {folder}")
    for name, checksum in hashes.items():
        require(digest(folder / name) == checksum, f"checksum mismatch {folder / name}")
    verify_db(folder / DB)
    return hashes[DB]


@dataclass(frozen=True)
class Release:
    revision: str
    previous: str
    runtime: str
    browser: str
    timestamp_ns: int

    def __post_init__(self):
        require(SHA.fullmatch(self.revision) and SHA.fullmatch(self.previous)
                and self.revision != self.previous and IMAGE.fullmatch(self.runtime)
                and IMAGE.fullmatch(self.browser) and type(self.timestamp_ns) is int
                and self.timestamp_ns > 0, "bad deployment receipt")

    @property
    def snapshot(self):
        return "pre-" + self.revision[:9]

    def rollback(self, component):
        if component == "runtime":
            return f"yuantuan:rollback-{self.previous[:7]}-before-{self.revision[:9]}"
        return f"yuantuan-task-browser:before-{self.revision[:9]}"

    def save(self, root):
        path = directory(root / "releases" / self.revision) / RECEIPT
        if path.exists():
            require(json.loads(regular(path).read_text()) == asdict(self), "deployment receipt changed")
            return
        with path.open("x") as stream:
            json.dump(asdict(self), stream, sort_keys=True)
            stream.write("\n")


def history(root, current):
    releases = []
    for entry in directory(root / "releases").iterdir():
        if not SHA.fullmatch(entry.name):
            continue
        path = directory(entry) / RECEIPT
        if path.exists() or path.is_symlink():
            item = Release(**json.loads(regular(path).read_text()))
            require(item.revision == entry.name, f"misplaced receipt {entry}")
            releases.append(item)
    releases.sort(key=lambda item: item.timestamp_ns, reverse=True)
    require(releases and releases[0].revision == current, "latest successful deployment must be live")
    require(len({r.snapshot for r in releases}) == len(releases), "ambiguous deployment prefix")
    for newer, older in zip(releases[:2], releases[1:3]):
        require(newer.previous == older.revision and newer.timestamp_ns > older.timestamp_ns,
                "rollback history is incomplete")
    return releases


def calendar_day(timestamp_ns):
    return datetime.fromtimestamp(timestamp_ns // 1_000_000_000, ZONE).date()


def select_databases(timestamps: dict[Path, int], today: date):
    """Union of three newest snapshots and last snapshot per local day, including today."""
    ordered = sorted(timestamps, key=timestamps.get, reverse=True)
    days = {}
    for path in ordered:
        day = calendar_day(timestamps[path])
        require(day <= today, f"future snapshot {path}")
        if (today - day).days < 7:
            days.setdefault(day, path)
    return set(ordered[:3]) | set(days.values())


def docker(component, *args):
    command = ["docker"]
    if component == "browser":
        command.extend(["exec", "yuantuan", "docker"])
    return subprocess.check_output([*command, *args], text=True, timeout=90).strip()


def image_id(component, tag, revision):
    value = docker(component, "image", "inspect", "-f", "{{.Id}} {{" + LABEL + "}}", tag)
    identity, label = value.split()
    require(IMAGE.fullmatch(identity) and label == revision, f"unexpected revision for {tag}")
    return identity


def verify_images(releases):
    for component in COMPONENTS:
        for i, item in enumerate(releases[:3]):
            ref = ACTIVE[component] if i == 0 else releases[i - 1].rollback(component)
            for tag in (ref, REPOS[component] + ":ci-" + item.revision):
                require(image_id(component, tag, item.revision) == getattr(item, component),
                        f"missing protected image {tag}")


def used_images(component):
    containers = docker(component, "ps", "-aq", "--no-trunc").split()
    if not containers:
        return set()
    return set(docker(component, "container", "inspect", "-f", "{{.Image}}", *containers).split())


def image_tags(component, identity, revision):
    data = docker(component, "image", "inspect", "-f",
                  "{{" + LABEL + "}} {{json .RepoTags}}", identity)
    label, tags = data.split(" ", 1)
    require(label == revision, f"unexpected image label {identity}")
    return set(json.loads(tags) or [])


def expired_images(releases):
    result = []
    for component in COMPONENTS:
        repo = REPOS[component]
        present = set(docker(component, "image", "ls", "--no-trunc", "-q", repo).split())
        used = used_images(component)
        protected = {getattr(r, component) for r in releases[:3]}
        for item in releases[3:]:
            identity = getattr(item, component)
            if identity not in present:
                continue
            allowed = {repo + ":ci-" + item.revision}
            allowed.update(r.rollback(component) for r in releases if r.previous == item.revision)
            tags = image_tags(component, identity, item.revision)
            if identity in protected | used or not tags or not tags <= allowed:
                print("skip referenced or shared image", component, item.revision[:9])
                continue
            result.append((component, identity, item.revision, tags))
    return result


def retire_image(component, identity, revision, tags):
    require(identity not in used_images(component) and image_tags(component, identity, revision) == tags,
            f"image references changed {identity}")
    for tag in sorted(tags):
        require(image_id(component, tag, revision) == identity, f"tag changed {tag}")
    docker(component, "image", "rm", "--no-prune", *sorted(tags))


def snapshot_plan(root, releases, today):
    backups = directory(root / "backups")
    known = {item.snapshot: item for item in releases}
    complete = {item.snapshot for item in releases[:3]}
    timestamps, files = {}, {}
    for folder in backups.iterdir():
        # Old daily copies are enrolled explicitly, never by age or name alone.
        if folder.name not in known:
            if not re.fullmatch(r"(?:pre-[0-9a-f]{9}|nsh-[0-9a-f]{8})", folder.name):
                continue
            if not (directory(folder) / DAILY).exists():
                continue
        entries = {regular(path).name for path in directory(folder).iterdir()}
        allowed = {DB, DAILY}
        if folder.name in known:
            allowed.update((*RUNTIME, MANIFEST, DB + "-wal", DB + "-shm"))
        require(DB in entries and entries <= allowed, f"unexpected snapshot contents {folder}")
        if DB + "-wal" in entries:
            require((folder / (DB + "-wal")).stat().st_size == 0, f"nonempty WAL {folder}")
        stamp = (folder / DB).stat().st_mtime_ns
        if folder.name in known:
            item = known[folder.name]
            require(item.timestamp_ns == stamp, f"snapshot changed {folder}")
            if folder.name in complete:
                require(DAILY not in entries, f"missing full backup {folder}")
                require((folder / "rollback-tag").read_text().strip() == item.rollback("runtime"),
                        f"rollback mismatch {folder}")
        timestamps[folder] = stamp
        files[folder] = entries

    require(complete <= {folder.name for folder in files}, "missing protected snapshot")
    for newer, older in zip(releases[:2], releases[1:3]):
        require((backups / newer.snapshot / "previous-browser").read_text().strip() == older.browser,
                f"browser rollback mismatch {newer.snapshot}")
    keep = select_databases(timestamps, today)
    require(complete <= {folder.name for folder in keep}, "more recent untracked database")
    remove, promote = [], {}
    for folder, entries in files.items():
        daily = DAILY in entries
        # Expired copies must also match a known manifest before deletion.
        checksum = verify_snapshot(folder, daily)
        if folder.name in complete:
            continue
        if folder in keep and not daily:
            promote[folder] = checksum
        preserve = {DB, DAILY} if folder in keep else set()
        remove.extend(folder / name for name in sorted(entries - preserve))
    return keep, promote, remove


def mount_sources():
    for component in COMPONENTS:
        containers = docker(component, "ps", "-aq", "--no-trunc").split()
        if containers:
            sources = docker(component, "container", "inspect", "-f",
                             "{{range .Mounts}}{{println .Source}}{{end}}", *containers)
            yield from (Path(line) for line in sources.splitlines() if line.strip())


def deployment_files(root, releases):
    work = WorkPlan()
    for index, item in enumerate(releases):
        work.collect(root, item.revision)
        folder = root / "releases" / item.revision
        for binary in (folder / "yuantuan", folder / "yuantuan-linux-x86_64"):
            if binary.exists() or binary.is_symlink():
                checksum = regular(folder / "yuantuan-binary.sha256").read_text().split()[0]
                work.add(binary, folder, checksum)
        for component in COMPONENTS:
            prefix = "yuantuan-" + component
            archive = folder / (prefix + ".tar.gz")
            download = folder / f"verified-{component}.zip"
            if not (archive.exists() or archive.is_symlink() or download.exists() or download.is_symlink()):
                continue
            checksum = regular(folder / (prefix + ".sha256")).read_text().split()[0]
            if archive.exists() or archive.is_symlink():
                if index < 3:
                    require(digest(archive) == checksum, f"changed rollback archive {archive}")
                else:
                    work.add(archive, folder, checksum)
            if download.exists() or download.is_symlink():
                # Older downloads may sit next to the verified image. Keep the last
                # usable archive for a protected version if the .tar.gz is absent.
                if index < 3 and not archive.exists():
                    continue
                with zipfile.ZipFile(regular(download)) as bundle:
                    entries = [m for m in bundle.infolist() if not m.is_dir()]
                    allowed = {archive.name, prefix + ".sha256", "yuantuan-binary.sha256"}
                    names = [Path(m.filename).name for m in entries]
                    require(len(names) == len(set(names)) and set(names) <= allowed and archive.name in names,
                            f"unexpected CI download {download}")
                    with bundle.open(entries[names.index(archive.name)]) as stream:
                        require(hashlib.file_digest(stream, "sha256").hexdigest() == checksum,
                                f"changed CI download {download}")
                work.add(download, folder)
    return work


def clean(root, revision, apply, check_live):
    releases = history(root, revision)
    verify_images(releases)
    keep, promote, remove = snapshot_plan(root, releases, datetime.now(ZONE).date())
    work = deployment_files(root, releases)
    images = expired_images(releases)
    fingerprints = {path: regular(path).stat() for path in remove}
    work.check(mount_sources)
    print("apply" if apply else "preview", "keep versions", [r.revision[:9] for r in releases[:3]],
          "keep databases", sorted(p.name for p in keep))
    work_bytes = sum(stamp[2] for stamp in work.files.values())
    print("deployment files", len(work.files), "bytes", work_bytes, "directories", len(work.directories))
    print("retire", len(remove) + len(work.files), "files,",
          sum(s.st_size for s in fingerprints.values()) + work_bytes, "bytes,",
          [(part, sha[:9]) for part, _, sha, _ in images], "images")
    check_live()
    if not apply:
        return
    work.check(mount_sources)
    for folder, checksum in promote.items():
        with (directory(folder) / DAILY).open("x") as stream:
            stream.write(f"{checksum}  {DB}\n")
    for component, identity, version, tags in images:
        retire_image(component, identity, version, tags)
    for path, before in fingerprints.items():
        require(regular(path).stat() == before, f"file changed {path}")
        path.unlink()
    for folder in {path.parent for path in remove if path.parent.parent == root / "backups"}:
        if not any(directory(folder).iterdir()):
            folder.rmdir()
    verify_images(releases)
    work.retire()
    print("deployment retention complete")
