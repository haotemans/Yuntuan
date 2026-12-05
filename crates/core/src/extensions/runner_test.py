"""Portable protocol tests, plus real Docker coverage in tests/extensions_docker.rs."""
import base64
import hashlib
import importlib.util
import io
from pathlib import Path
import stat
import sys
import tempfile
import unittest
import zipfile

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('runner', Path(__file__).with_name('runner.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        runner.ROOT = Path(self.temp.name) / 'package'

    def tearDown(self):
        self.temp.cleanup()

    def install(self, data, filename='SKILL.md', **kw):
        return runner.run(dict(operation='install', kind='skill', content_base64=base64.b64encode(data).decode(),
                               sha256=hashlib.sha256(data).hexdigest(), filename=filename, **kw))

    def test_skill_resources_and_read(self):
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, 'w') as z:
            z.writestr('repo-main/SKILL.md', '---\nname: example\n---\nUse scripts/check.py')
            z.writestr('repo-main/scripts/check.py', 'print("hello")')
        result = self.install(archive.getvalue(), 'skill.zip')
        self.assertTrue(result['success'])
        self.assertTrue((runner.ROOT / 'scripts/check.py').is_file())
        self.assertIn('scripts/check.py', runner.run(dict(operation='read', entrypoint='SKILL.md'))['instructions'])

    def test_archive_traversal_and_symlink_rejected(self):
        for name, mode in [('../escape', 0o100644), ('link', stat.S_IFLNK | 0o777)]:
            with self.subTest(name=name):
                archive = io.BytesIO()
                with zipfile.ZipFile(archive, 'w') as z:
                    info = zipfile.ZipInfo(name)
                    info.external_attr = mode << 16
                    z.writestr(info, 'target')
                runner.ROOT = Path(self.temp.name) / str(mode)
                with self.assertRaises(ValueError):
                    self.install(archive.getvalue(), 'unsafe.zip')

    def test_checksum_failure_never_unpacks(self):
        with self.assertRaises(ValueError):
            runner.run(dict(operation='install', content_base64='dGVzdA==', sha256='wrong'))
        self.assertFalse(runner.ROOT.exists())

    def test_mutated_symlink_cannot_escape_on_read(self):
        runner.ROOT.mkdir()
        target = Path(self.temp.name) / 'private'
        target.write_text('private')
        try:
            (runner.ROOT / 'SKILL.md').symlink_to(target)
        except OSError:
            self.skipTest('symlink privilege unavailable')
        with self.assertRaises(ValueError):
            runner.run(dict(operation='read', entrypoint='SKILL.md'))


if __name__ == '__main__':
    unittest.main()
