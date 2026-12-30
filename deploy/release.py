"""Switch the existing Compose service to a staged, smoke-tested CI release."""
from __future__ import annotations

import argparse
import os
import sqlite3
import subprocess
import time
import urllib.request
from contextlib import closing
from pathlib import Path

from retention import (
    ACTIVE, COMPONENTS, DB, LABEL, MANIFEST, RECEIPT, REPOS, RUNTIME, SHA, Release,
    clean, digest, directory, docker, history, image_id, regular, require, verify_images,
    verify_snapshot,
)
from workspaces import prepare

COMPOSE = ("compose", "-f", "deploy/compose.yml")
CONFIG = ("deploy/compose.yml", "deploy/yuantuan-config.toml", "deploy/yuantuan-providers.toml")
LIVE_DB = Path("deploy/data") / DB


def host(*args):
    return docker("runtime", *args)


def inspect(name, template):
    return host("container", "inspect", "-f", template, name)


def staged(root, revision):
    folder = directory(root / "releases" / revision)
    require(regular(folder / "smoke-passed").read_text().strip() == revision, "missing smoke test")
    ids = {}
    for component in COMPONENTS:
        prefix = "yuantuan-" + component
        expected = regular(folder / (prefix + ".sha256")).read_text().split()[0]
        require(digest(folder / (prefix + ".tar.gz")) == expected, f"bad {component} artifact")
        ids[component] = image_id(component, REPOS[component] + ":ci-" + revision, revision)
    binary = regular(folder / "yuantuan-binary.sha256").read_text().split()[0]
    actual = host("image", "inspect", "-f", '{{index .Config.Labels "org.yuantuan.artifact.sha256"}}',
                  ids["runtime"])
    require(actual == binary, "binary label mismatch")
    return ids


def require_idle():
    checks = (
        "messages WHERE processed_at IS NULL AND sender_bot=0 AND sender_pid<>'self' "
        "AND decision_state IN ('deciding','executing','pending')",
        "tasks WHERE state NOT IN ('finished','failed','cancelled','canceled','done')",
        "task_outbox WHERE state IN ('ready','queued','sending','pending','running')",
        "media_tasks WHERE state IN ('pending','queued','generating','sending','running')",
        "task_archive_queue", "task_browser_wait",
        "message_images WHERE status='processing' AND observed_at>unixepoch()-90",
    )
    with closing(sqlite3.connect(LIVE_DB.absolute().as_uri() + "?mode=ro", uri=True)) as db:
        for query in checks:
            require(not db.execute("SELECT 1 FROM " + query + " LIMIT 1").fetchone(),
                    f"busy {query.split()[0]}")
    require(not docker("browser", "ps", "-q"), "sandbox is busy")


def verify_config(folder):
    subprocess.run(["sha256sum", "-c", "--quiet", str(folder / "configs.sha256")], check=True)


def snapshot(root, revision, previous, ids):
    folder = root / "backups" / ("pre-" + revision[:9])
    folder.mkdir(mode=0o700)
    directory(folder)
    with (folder / "configs.sha256").open("x") as settings:
        subprocess.run(["sha256sum", *CONFIG], stdout=settings, check=True)
    with closing(sqlite3.connect(LIVE_DB.absolute().as_uri() + "?mode=ro", uri=True)) as source, \
            closing(sqlite3.connect(folder / DB)) as copy:
        source.backup(copy, pages=1024)
    receipt = Release(revision, previous.revision, ids["runtime"], ids["browser"],
                      regular(folder / DB).stat().st_mtime_ns)
    (folder / "rollback-tag").write_text(receipt.rollback("runtime") + "\n")
    (folder / "previous-browser").write_text(previous.browser + "\n")
    subprocess.run(["tar", "--one-file-system", "--exclude=deploy/data/yuantuan.db*",
                    "--exclude=deploy/data/backups/*", "-czf", str(folder / "runtime.tgz"),
                    *CONFIG, "plugins", "deploy/data"], check=True)
    with (folder / "snapshot-files").open("x") as listing:
        subprocess.run(["tar", "-tzf", str(folder / "runtime.tgz")], stdout=listing, check=True)
    require({*CONFIG, "plugins/", "deploy/data/plugins/"} <= set(
        (folder / "snapshot-files").read_text().splitlines()), "missing runtime data")
    with (folder / MANIFEST).open("x") as manifest:
        subprocess.run(["sha256sum", DB, *RUNTIME], cwd=folder, stdout=manifest, check=True)
    verify_snapshot(folder)
    verify_config(folder)
    return receipt


def switch(root, revision, previous, ids):
    require(host(*COMPOSE, "config", "--images", "yuantuan") == ACTIVE["runtime"],
            "unexpected Compose image")
    require_idle()
    receipt = snapshot(root, revision, previous, ids)
    for component in COMPONENTS:
        old_id = getattr(previous, component)
        require(image_id(component, ACTIVE[component], previous.revision) == old_id,
                "active image changed")
        docker(component, "tag", old_id, receipt.rollback(component))
        require(image_id(component, receipt.rollback(component), previous.revision) == old_id,
                "missing rollback image")
    require_idle()
    verify_config(root / "backups" / receipt.snapshot)
    for component in COMPONENTS:
        docker(component, "tag", ids[component], ACTIVE[component])
    host(*COMPOSE, "up", "-d", "--no-deps", "--no-build", "yuantuan")
    return receipt


def ready():
    if inspect("yuantuan", "{{.State.Health.Status}}") != "healthy":
        return False
    # Only consider messages from this process. Never print the raw log.
    started = inspect("yuantuan", "{{.State.StartedAt}}")
    log = subprocess.check_output(["docker", "logs", "--since", started, "--tail", "8000", "yuantuan"],
                                  stderr=subprocess.STDOUT, timeout=20).decode(errors="replace")
    return (log.rfind("QQ 官方机器人网关已连接") > log.rfind("QQ 官方机器人将重连")
            and "Docker 开发沙箱已就绪" in log and "任务浏览器已就绪" in log
            and "panicked at" not in log)


def check_live(root, revision, napcat, *, before_switch=False):
    require(inspect("napcat", "{{.Id}} {{.State.StartedAt}}") == napcat, "NapCat changed")
    require(inspect("yuantuan", "{{.Id}}") == host(*COMPOSE, "ps", "-q", "yuantuan"),
            "unexpected Compose container")
    require(inspect("yuantuan", "{{.Image}}") == image_id("runtime", ACTIVE["runtime"], revision),
            "running image mismatch")
    image_id("browser", ACTIVE["browser"], revision)
    binary = regular(root / "releases" / revision / "yuantuan-binary.sha256").read_text().split()[0]
    require(host("exec", "yuantuan", "sha256sum", "/usr/local/bin/yuantuan").split()[0] == binary,
            "running binary mismatch")
    with urllib.request.urlopen("http://127.0.0.1:8085/healthz", timeout=6) as response:
        require(response.status == 200, "health check failed")
    if before_switch:
        # The previous process may have rotated its startup log.
        require(inspect("yuantuan", "{{.State.Health.Status}}") == "healthy", "service is unhealthy")
        return
    require(ready(), "health, QQ gateway, sandbox or browser not ready")
    print("verified running revision, health, QQ gateway, sandbox, browser and NapCat", revision)


def resume(root, revision, ids):
    """A retry after a slow gateway reconnect must not switch or take a second backup."""
    folder = directory(root / "backups" / ("pre-" + revision[:9]))
    verify_snapshot(folder)
    tag = (folder / "rollback-tag").read_text().strip()
    previous = host("image", "inspect", "-f", "{{" + LABEL + "}}", tag)
    last = history(root, previous)[0]
    receipt = Release(revision, previous, ids["runtime"], ids["browser"],
                      regular(folder / DB).stat().st_mtime_ns)
    require(tag == receipt.rollback("runtime"), "unexpected rollback tag")
    for component in COMPONENTS:
        require(image_id(component, receipt.rollback(component), previous) == getattr(last, component),
                "rollback image changed")
    return receipt


def run(root, revision, mode):
    require(SHA.fullmatch(revision), "expected the full CI commit SHA")
    for folder in (root, root / "src", root / "backups", root / "releases", root / "src/deploy/data"):
        directory(folder)
    os.chdir(root / "src")
    regular(LIVE_DB.absolute())
    napcat = inspect("napcat", "{{.Id}} {{.State.StartedAt}}")
    current = inspect("yuantuan", "{{" + LABEL + "}}")
    registered = (root / "releases" / revision / RECEIPT).exists()
    if mode == "deploy" and not registered:
        ids = staged(root, revision)
        if current == revision:
            receipt = resume(root, revision, ids)
        else:
            releases = history(root, current)
            verify_images(releases)
            check_live(root, current, napcat, before_switch=True)
            receipt = switch(root, revision, releases[0], ids)
        for _ in range(60):
            if ready():
                break
            time.sleep(2)
        check_live(root, revision, napcat)
        for component in COMPONENTS:
            require(image_id(component, ACTIVE[component], revision) == ids[component],
                    "live image differs from staged image")
        verify_config(root / "backups" / receipt.snapshot)
        verify_db_live()
        receipt.save(root)
    else:
        require(current == revision, "cleanup requires the live revision")
        check_live(root, revision, napcat)
    clean(root, revision, mode != "plan", lambda: check_live(root, revision, napcat))


def verify_db_live():
    with closing(sqlite3.connect(LIVE_DB.absolute().as_uri() + "?mode=ro", uri=True)) as db:
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "live SQLite check failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("revision")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--plan", action="store_true", help="preview retention for the live revision")
    group.add_argument("--cleanup", action="store_true", help="retry retention without switching services")
    group.add_argument("--workspace", action="store_true", help="reserve temporary files for a new release")
    args = parser.parse_args()
    root = Path.home() / "yuantuan"
    if args.workspace:
        print(prepare(root, args.revision))
    else:
        run(root, args.revision, "plan" if args.plan else "cleanup" if args.cleanup else "deploy")
