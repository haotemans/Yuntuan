import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

import release
import retention as rt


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
        with patch.object(rt, "verify_images"), patch.object(rt, "expired_images", return_value=[]):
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
        with self.assertRaisesRegex(RuntimeError, "changed release"):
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
