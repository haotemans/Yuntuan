import json
import os
import sqlite3
import tempfile
import unittest
import zipfile
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

import release
import retention as rt
import workspaces as ws


def sha(n):
    return f"{n:040x}"[::-1]


def image(n):
    return "sha256:" + f"{n:064x}"


def stamp(day, hour=0, minute=0):
    return int(datetime(day.year, day.month, day.day, hour, minute,
                        tzinfo=rt.ZONE).timestamp()) * 1_000_000_000


class CalendarTests(unittest.TestCase):
    def test_china_midnight_last_seven_days_and_burst(self):
        today = date(2027, 1, 2)
        stamps = {n: stamp(today - timedelta(days=n)) for n in range(9)}
        stamps.update(a=stamp(today, 6), b=stamp(today, 7), c=stamp(today, 8),
                      evening=stamp(today - timedelta(days=1), 23, 59))
        self.assertEqual(rt.select_databases(stamps, today),
                         {"a", "b", "c", "evening", 2, 3, 4, 5, 6})
        with self.assertRaisesRegex(RuntimeError, "future"):
            rt.select_databases({"future": stamp(today + timedelta(days=1))}, today)

    def test_sparse_deployments_still_keep_three(self):
        today = date(2026, 12, 30)
        stamps = {n: stamp(today - timedelta(days=n * 21)) for n in range(4)}
        self.assertEqual(rt.select_databases(stamps, today), {0, 1, 2})


class RetentionTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.backups = self.root / "backups"
        self.backups.mkdir()
        (self.root / "releases").mkdir()
        today = datetime.now(rt.ZONE).date()
        self.records = []
        for n, (days, hour) in enumerate([(0, 3), (0, 2), (0, 1), (1, 4), (1, 3), (8, 5)]):
            item = rt.Release(sha(n), sha(n + 1), image(n), image(n + 100),
                              stamp(today - timedelta(days=days), hour))
            self.records.append(item)
            folder = self.backups / item.snapshot
            folder.mkdir()
            with closing(sqlite3.connect(folder / rt.DB)) as db:
                db.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY)")
            os.utime(folder / rt.DB, ns=(item.timestamp_ns, item.timestamp_ns))
            for name in rt.RUNTIME:
                (folder / name).write_text("fixture")
            (folder / "previous-browser").write_text(image(n + 101))
            (folder / "rollback-tag").write_text(item.rollback("runtime"))
            (folder / rt.MANIFEST).write_text("".join(
                f"{rt.digest(folder / name)}  {name}\n" for name in [rt.DB, *rt.RUNTIME]))
            output = self.root / "releases" / item.revision
            output.mkdir()
            item.save(self.root)
            for component in rt.COMPONENTS:
                archive = output / f"yuantuan-{component}.tar.gz"
                archive.write_text("archive")
                (output / f"yuantuan-{component}.sha256").write_text(rt.digest(archive))

    def folder(self, n):
        return self.backups / self.records[n].snapshot

    def inventory(self):
        return {str(p.relative_to(self.root)): rt.digest(p) for p in self.root.rglob("*") if p.is_file()}

    def clean(self, apply=True, check=lambda: None):
        with patch.object(rt, "verify_images"), patch.object(rt, "expired_images", return_value=[]), \
                patch.object(rt, "mount_sources", return_value=[]), \
                patch.object(ws, "_open_ids", return_value=set()):
            rt.clean(self.root, sha(0), apply, check)

    def test_preview_apply_idempotence_and_unknown_data(self):
        staged = self.root / "releases" / sha(20)
        staged.mkdir()
        unverified = staged / "yuantuan-browser.tar.gz"
        unverified.write_text("pending")
        manual = self.backups / "pre-fffffffff"
        manual.mkdir()
        (manual / rt.DB).write_text("user data")
        before = self.inventory()
        self.clean(False)
        self.assertEqual(self.inventory(), before)
        self.clean()
        for n in range(3):
            rt.verify_snapshot(self.folder(n))
            self.assertTrue((self.root / "releases" / sha(n) / "yuantuan-runtime.tar.gz").is_file())
        self.assertEqual({p.name for p in self.folder(3).iterdir()}, {rt.DB, rt.DAILY})
        rt.verify_snapshot(self.folder(3), daily=True)
        for n in (4, 5):
            self.assertFalse(self.folder(n).exists())
        for n in range(3, 6):
            self.assertFalse(list((self.root / "releases" / sha(n)).glob("*.tar.gz")))
        self.assertTrue(unverified.exists())
        self.assertEqual((manual / rt.DB).read_text(), "user data")
        after = self.inventory()
        self.clean()
        self.assertEqual(self.inventory(), after)

    def test_unverified_live_or_damaged_rollback_prevents_retirement(self):
        before = self.inventory()
        with self.assertRaisesRegex(RuntimeError, "gateway"):
            self.clean(check=Mock(side_effect=RuntimeError("gateway")))
        self.assertEqual(self.inventory(), before)
        with self.assertRaisesRegex(RuntimeError, "latest"):
            rt.history(self.root, sha(1))
        (self.folder(1) / "runtime.tgz").write_text("corrupt")
        with self.assertRaisesRegex(RuntimeError, "checksum"):
            self.clean()
        self.assertTrue(self.folder(5).exists())

    def test_archive_changed_or_active_rollback_missing(self):
        path = self.root / "releases" / sha(4) / "yuantuan-browser.tar.gz"
        path.write_text("replaced")
        with self.assertRaisesRegex(RuntimeError, "changed deployment"):
            self.clean()
        self.assertTrue(self.folder(5).exists())
        with patch.object(rt, "image_id", return_value=image(99)):
            with self.assertRaisesRegex(RuntimeError, "protected image"):
                rt.verify_images(self.records)

    def test_real_sqlite_and_tar_snapshot_excludes_panel_backups(self):
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)
        Path("deploy/data/plugins").mkdir(parents=True)
        Path("deploy/data/backups").mkdir()
        Path("deploy/data/backups/private").write_text("do not copy")
        Path("plugins").mkdir()
        for name in release.CONFIG:
            Path(name).write_text("settings")
        release.LIVE_DB.write_bytes((self.folder(0) / rt.DB).read_bytes())
        new = release.snapshot(self.root, sha(21), self.records[0],
                               {"runtime": image(21), "browser": image(121)})
        folder = self.backups / new.snapshot
        rt.verify_snapshot(folder)
        listing = (folder / "snapshot-files").read_text()
        self.assertNotIn("private", listing)
        self.assertNotIn("yuantuan.db", listing)
        self.assertIn("deploy/data/plugins/", listing)
        with self.assertRaises(FileExistsError):
            release.snapshot(self.root, sha(21), self.records[0], {})

    def test_gateway_must_have_reconnected_after_last_disconnect(self):
        ready = "任务浏览器已就绪 Docker 开发沙箱已就绪 QQ 官方机器人网关已连接"
        offline = ready + " QQ 官方机器人将重连"
        with patch.object(release, "inspect", return_value="healthy"), \
                patch.object(release.subprocess, "check_output", side_effect=[
                    offline.encode(), (offline + ready).encode(), (ready + " panicked at").encode()]):
            self.assertFalse(release.ready())
            self.assertTrue(release.ready())
            self.assertFalse(release.ready())

    def test_no_links_unknown_files_or_uncheckpointed_wal(self):
        for name in ("pointer", "hardlink", "extra", "wal"):
            path = self.folder(4) / (rt.DB + "-wal" if name == "wal" else name)
            if name == "pointer":
                path.symlink_to(self.folder(0))
            elif name == "hardlink":
                os.link(self.folder(0) / rt.DB, path)
            else:
                path.write_text("preserve")
            with self.subTest(name=name), self.assertRaises(RuntimeError):
                self.clean()
            self.assertTrue(self.folder(5).exists())
            path.unlink()

    def test_unregistered_daily_legacy_requires_explicit_manifest(self):
        old = self.backups / "nsh-00aabbcc"
        old.mkdir()
        db = old / rt.DB
        db.write_bytes((self.folder(0) / rt.DB).read_bytes())
        os.utime(db, (1, 1))
        self.clean()
        self.assertTrue(db.exists())
        (old / rt.DAILY).write_text(f"{rt.digest(db)}  {rt.DB}\n")
        self.clean()
        self.assertFalse(old.exists())

    def test_both_docker_daemons_shared_aliases_and_stopped_containers(self):
        def fake(component, *args):
            if args[:2] == ("image", "ls"):
                return "\n".join(getattr(item, component) for item in self.records)
            if args[0] == "ps":
                self.assertIn("-aq", args)
                return "stopped"
            self.assertEqual(args[:2], ("container", "inspect"))
            return getattr(self.records[4], component)

        def tags(component, identity, rev):
            refs = {rt.REPOS[component] + ":ci-" + rev}
            if rev == sha(5):
                refs.add("other-service:stable")
            return refs

        with patch.object(rt, "docker", side_effect=fake), patch.object(rt, "image_tags", side_effect=tags):
            images = rt.expired_images(self.records)
        self.assertEqual([(c, rev) for c, _, rev, _ in images], [(c, sha(3)) for c in rt.COMPONENTS])
        with patch.object(rt, "used_images", return_value={image(3)}), patch.object(rt, "docker") as cmd:
            with self.assertRaisesRegex(RuntimeError, "changed"):
                rt.retire_image(*images[0])
            cmd.assert_not_called()

    def test_recheck_each_tag_and_never_force(self):
        tags = {"yuantuan:ci-" + sha(3), self.records[2].rollback("runtime")}
        with patch.object(rt, "used_images", return_value=set()), \
                patch.object(rt, "image_tags", return_value=tags), \
                patch.object(rt, "image_id", return_value=image(3)) as inspect, \
                patch.object(rt, "docker") as cmd:
            rt.retire_image("runtime", image(3), sha(3), tags)
            self.assertEqual(inspect.call_count, 2)
            cmd.assert_called_once_with("runtime", "image", "rm", "--no-prune", *sorted(tags))

    def test_workspace_joins_retention_only_after_success(self):
        rev = sha(19)
        with self.assertRaises(RuntimeError):
            ws.prepare(self.root, "../outside")
        with self.assertRaises(RuntimeError):
            ws.prepare(self.root, sha(0))
        work = ws.prepare(self.root, rev)
        self.assertEqual(ws.prepare(self.root, rev), work)
        (work / "copy.test/data").mkdir(parents=True)
        (work / "copy.test/data/yuantuan.db").write_bytes(b"test copy")
        (work / "yuantuan").write_text("test binary")
        (work / "verified-runtime.zip").write_bytes(b"temporary download")
        proof = work.parent / "smoke-passed"
        proof.write_text(rev)
        self.clean()
        self.assertTrue(work.is_dir())  # Staging or a failed switch has no receipt.
        rt.Release(rev, sha(20), image(19), image(119), 1).save(self.root)
        self.clean(False)
        self.assertTrue(work.exists())
        with self.assertRaisesRegex(RuntimeError, "offline"):
            self.clean(check=Mock(side_effect=RuntimeError("offline")))
        self.assertTrue(work.exists())
        self.clean()
        self.assertFalse(work.exists())
        self.assertEqual(proof.read_text(), rev)
        self.assertTrue((work.parent / rt.RECEIPT).is_file())

    def test_protected_release_keeps_one_verified_archive_and_evidence(self):
        folder = self.root / "releases" / sha(1)
        binary = folder / "yuantuan"
        binary.write_bytes(b"standalone program")
        (folder / "yuantuan-binary.sha256").write_text(rt.digest(binary))
        archive = folder / "yuantuan-browser.tar.gz"
        download = folder / "verified-browser.zip"
        with zipfile.ZipFile(download, "w") as bundle:
            bundle.write(archive, archive.name)
        work = folder / ws.WORK
        work.mkdir()
        (work / ws.OWNER).write_text(sha(1))
        (work / "test.log").write_text("temp")
        user_file = folder / "user.zip"
        user_file.write_bytes(b"not a managed download")
        self.clean()
        self.assertTrue(archive.exists() and user_file.exists())
        self.assertTrue((folder / "yuantuan-binary.sha256").exists())
        self.assertFalse(work.exists() or binary.exists() or download.exists())
        with zipfile.ZipFile(download, "w") as bundle:
            bundle.write(archive, archive.name)
        archive.unlink()
        self.clean()
        self.assertTrue(download.exists())

    def test_bad_archive_or_unexpected_zip_member_fails_before_writes(self):
        folder = self.root / "releases" / sha(0)
        archive = folder / "yuantuan-runtime.tar.gz"
        download = folder / "verified-runtime.zip"
        with zipfile.ZipFile(download, "w") as bundle:
            bundle.write(archive, archive.name)
            bundle.writestr("private.txt", "user content")
        original = self.inventory()
        with self.assertRaisesRegex(RuntimeError, "unexpected CI download"):
            self.clean()
        self.assertEqual(self.inventory(), original)
        archive.write_text("bad")
        with self.assertRaisesRegex(RuntimeError, "rollback archive"):
            self.clean()
        self.assertTrue(download.exists())

    def test_historical_files_require_explicit_review_and_match(self):
        folder = self.root / "releases" / sha(0)
        legacy = self.root / "deploy-trial-af1098d"
        copy = legacy / "smoke.fixture/data/yuantuan.db"
        copy.parent.mkdir(parents=True)
        copy.write_bytes(b"database copy")
        proof = legacy / "deployment-proof.json"
        proof.write_text("{}")
        untouched = folder / ws.WORK
        untouched.mkdir()
        (untouched / "manual").write_text("no marker")
        self.clean()
        self.assertTrue(copy.exists())
        inventory = folder / ws.INVENTORY
        name = str(copy.relative_to(self.root.parent))
        inventory.write_text(json.dumps({"revision": sha(0), "files": {name: rt.digest(copy)}}))
        copy.write_text("different")
        with self.assertRaisesRegex(RuntimeError, "changed deployment"):
            self.clean()
        self.assertTrue(copy.exists() and inventory.exists())
        copy.write_bytes(b"database copy")
        self.clean()
        self.assertFalse(copy.exists() or inventory.exists())
        self.assertTrue((untouched / "manual").exists() and proof.exists())

    def test_never_adopt_live_data_or_follow_links(self):
        folder = self.root / "releases" / sha(1)
        manifest = folder / ws.INVENTORY
        for candidate in ("/etc/passwd", "a/../b", f"{self.root.name}/src/deploy/data/yuantuan.db",
                          f"{self.root.name}/backups/pre-123456789/yuantuan.db",
                          f"{self.root.name}/deploy-aba3456/yuantuan-sandbox.tar.gz"):
            manifest.write_text(json.dumps({"revision": sha(1), "files": {candidate: "0" * 64}}))
            with self.subTest(path=candidate), self.assertRaises(RuntimeError):
                self.clean()
        manifest.unlink()
        work = folder / ws.WORK
        work.mkdir()
        marker = work / ws.OWNER
        marker.write_text(sha(0))
        with self.assertRaisesRegex(RuntimeError, "wrong deployment workspace"):
            self.clean()
        marker.write_text(sha(1))
        link = work / "link"
        link.symlink_to(self.backups)
        with self.assertRaisesRegex(RuntimeError, "unsafe directory"):
            self.clean()
        link.unlink()
        os.link(self.folder(0) / rt.DB, link)
        with self.assertRaisesRegex(RuntimeError, "unsafe file"):
            self.clean()
        self.assertTrue(marker.exists() and self.folder(5).exists())

    def test_busy_mount_open_file_and_replacement_are_protected(self):
        folder = self.root / "releases" / sha(0)
        path = folder / "temporary"
        path.write_text("temp")
        plan = ws.WorkPlan()
        plan.add(path, folder)
        with self.assertRaisesRegex(RuntimeError, "mounted"):
            plan.check(lambda: [folder])
        info = path.stat()
        with patch.object(ws, "_open_ids", return_value={(info.st_dev, info.st_ino)}):
            with self.assertRaisesRegex(RuntimeError, "in use"):
                plan.check(lambda: [])
        path.write_text("changed")
        with self.assertRaisesRegex(RuntimeError, "changed"):
            plan.retire()
        self.assertTrue(path.exists())

    def test_open_file_probe_fails_closed_and_mount_query_covers_stopped_containers(self):
        probe = Path(ws.__file__).stat()
        sample = f"p1\nf1\nD{probe.st_dev:#x}\ni{probe.st_ino}\nf3\nD0x21\ni1234\n"
        with patch.object(ws.subprocess, "check_output", return_value=sample.encode()):
            self.assertIn((33, 1234), ws._open_ids())
        with patch.object(ws.subprocess, "check_output", return_value=b""):
            with self.assertRaisesRegex(RuntimeError, "visibility"):
                ws._open_ids()
        with patch.object(rt, "docker", side_effect=["stopped", "/app\n", "sandbox", "/test\n"]) as cmd:
            self.assertEqual(list(rt.mount_sources()), [Path("/app"), Path("/test")])
            self.assertTrue(all("-aq" in call.args for call in cmd.call_args_list[::2]))

    def test_deploy_only_cleans_after_postflight(self):
        (self.root / "src/deploy/data").mkdir(parents=True)
        (self.root / "src/deploy/data" / rt.DB).write_text("fixture")
        new = rt.Release(sha(20), sha(0), image(20), image(120), self.records[0].timestamp_ns + 1)
        output = self.root / "releases" / new.revision
        output.mkdir()
        self.addCleanup(os.chdir, Path.cwd())
        with patch.object(release, "inspect", side_effect=lambda name, _: sha(0) if name == "yuantuan" else "nap"), \
                patch.object(release, "staged", return_value={"runtime": new.runtime, "browser": new.browser}), \
                patch.object(release, "switch", return_value=new), patch.object(release, "ready", return_value=True), \
                patch.object(release, "verify_images"), patch.object(release, "verify_config"), \
                patch.object(release, "verify_db_live"), patch.object(release, "clean") as clean, \
                patch.object(release, "image_id", side_effect=lambda c, *_: getattr(new, c)), \
                patch.object(release, "check_live", side_effect=[None, RuntimeError("QQ offline"), None, None]):
            with self.assertRaisesRegex(RuntimeError, "QQ offline"):
                release.run(self.root, new.revision, "deploy")
            clean.assert_not_called()
            self.assertFalse((output / rt.RECEIPT).exists())
            release.run(self.root, new.revision, "deploy")
            self.assertTrue((output / rt.RECEIPT).is_file())
            self.assertEqual(clean.call_args.args[:3], (self.root, new.revision, True))
