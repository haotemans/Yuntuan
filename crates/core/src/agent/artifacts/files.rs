//! Filesystem boundary for task copies. Only the configured data root is trusted.
use anyhow::{ensure, Context, Result};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;

pub const MAX_BYTES: u64 = 30 * 1024 * 1024;

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128
        && id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.trim() == name && !name.starts_with('.') && !name.ends_with('.') && name.len() <= 200
        && name.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' ' | '(' | ')'))
}

fn media_type(bytes: &[u8]) -> &'static str {
    match image::guess_format(bytes) {
        Ok(image::ImageFormat::Png) => "image/png",
        Ok(image::ImageFormat::Jpeg) => "image/jpeg",
        Ok(image::ImageFormat::WebP) => "image/webp",
        Ok(image::ImageFormat::Gif) => "image/gif",
        _ if bytes.get(4..8) == Some(b"ftyp") && matches!(
            bytes.get(8..12), Some(b"isom" | b"mp41" | b"mp42" | b"avc1" | b"iso2")
        ) => "video/mp4",
        _ if bytes.starts_with(b"%PDF-") => "application/pdf",
        _ if bytes.starts_with(b"PK\x03\x04") => "application/zip",
        _ => "application/octet-stream",
    }
}

fn checked_read(file: File) -> Result<Vec<u8>> {
    let meta = file.metadata()?;
    ensure!(meta.is_file() && (1..=MAX_BYTES).contains(&meta.len()), "附件无效或超过 30 MiB");
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        ensure!(meta.nlink() == 1, "不接受硬链接");
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(meta.len() + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 == meta.len(), "附件大小已变化");
    Ok(bytes)
}

pub struct CopyFile {
    pub id: String,
    pub key: String,
    pub creator: String,
    pub name: String,
    pub mime: &'static str,
    pub size: i64,
    pub digest: String,
    parent: directory::Dir,
    dir: directory::Dir,
    pub published: bool,
}

impl Drop for CopyFile {
    fn drop(&mut self) {
        if !self.published {
            self.dir.remove("staged", false);
            self.dir.remove("content", false);
            self.parent.remove(&self.id, true);
        }
    }
}

fn key(task: &str, id: &str) -> String {
    format!("artifacts/tasks/{task}/{id}/content")
}

pub fn stage(root: &Path, task: &str, source: &Path) -> Result<CopyFile> {
    ensure!(valid_id(task), "无效任务");
    let root = root.canonicalize()?;
    let base = root.join("plugins");
    let relative = source.strip_prefix(&base)?;
    let mut parts = relative.iter();
    let plugin = parts.next().and_then(|p| p.to_str()).context("缺少插件名")?;
    ensure!(valid_id(plugin) && parts.next() == Some(std::ffi::OsStr::new("artifacts")), "不是插件附件");
    let name = parts.next().and_then(|p| p.to_str()).context("缺少文件名")?;
    ensure!(valid_name(name) && parts.next().is_none(), "无效文件名");

    let data = directory::Dir::root(&root)?;
    let in_dir = data.child("plugins", false)?.child(plugin, false)?.child("artifacts", false)?;
    let bytes = checked_read(in_dir.read(name)?)?;
    stage_bytes(&root, task, name, &format!("plugin:{plugin}"), &bytes)
}

pub(super) fn stage_bytes(root: &Path, task: &str, name: &str, creator: &str, bytes: &[u8]) -> Result<CopyFile> {
    ensure!(valid_id(task) && valid_name(name), "无效任务或文件名");
    ensure!((1..=MAX_BYTES).contains(&(bytes.len() as u64)), "文件为空或超过上限");
    let data = directory::Dir::root(&root.canonicalize()?)?;
    let parent = data.child("artifacts", true)?.child("tasks", true)?.child(task, true)?;
    let id = format!("{:032x}", rand::random::<u128>());
    let dir = parent.fresh(&id)?;
    let copy = CopyFile {
        key: key(task, &id), id, creator: creator.into(), name: name.into(),
        size: bytes.len() as i64, mime: if creator=="workspace" && !bytes.contains(&0)
            && std::str::from_utf8(bytes).is_ok() { "text/plain" } else { media_type(bytes) },
        digest: format!("{:x}", Sha256::digest(bytes)),
        parent, dir, published: false,
    };
    {
        let mut temp = copy.dir.create("staged")?;
        temp.write_all(bytes)?;
        temp.sync_all()?;
    }
    copy.dir.publish()?;
    Ok(copy)
}

pub fn download(root: &Path, task: &str, id: &str, stored: &str, size: i64, digest: &str) -> Result<Vec<u8>> {
    ensure!(valid_id(task) && valid_id(id) && stored == key(task, id), "无效成果");
    let dir = directory::Dir::root(&root.canonicalize()?)?
        .child("artifacts", false)?.child("tasks", false)?.child(task, false)?.child(id, false)?;
    let bytes = checked_read(dir.read("content")?)?;
    ensure!(bytes.len() as i64 == size && format!("{:x}", Sha256::digest(&bytes)) == digest,
        "成果校验失败");
    Ok(bytes)
}

// An existing snapshot may be verified but never replaced, even after a restart.
pub(crate) fn archive(root: &Path, task: &str, version: i64, bytes: &[u8], create: bool) -> Result<()> {
    ensure!(valid_id(task) && version > 0 && !bytes.is_empty(), "无效归档");
    let name = if version == 1 { format!("{task}.json") } else { format!("{task}.v{version}.json") };
    let dir = directory::Dir::root(&root.canonicalize()?)?
        .child("archive", create)?.child("tasks", create)?;
    if create && dir.read(&name).is_err() {
        let tmp = format!(".{:032x}.tmp", rand::random::<u128>());
        let mut f = dir.create(&tmp)?;
        let write = (|| -> Result<()> {
            f.write_all(bytes)?;
            f.sync_all()?;
            drop(f);
            dir.link(&tmp, &name)?;
            Ok(())
        })();
        dir.remove(&tmp, false);
        if write.is_err() && dir.read(&name).is_err() { return write; }
    }
    let file = dir.read(&name)?;
    ensure!(file.metadata()?.len() == bytes.len() as u64 && checked_read(file)? == bytes, "归档校验失败");
    Ok(())
}

// Pin every directory while traversing it. A concurrent rename or symlink
// substitution cannot redirect an open descriptor to a different subtree.
#[cfg(unix)]
mod directory {
    use rustix::fs::{linkat, mkdirat, open, openat, renameat, unlinkat, AtFlags, Mode, OFlags};
    use rustix::io::{Errno, Result};
    use std::{fs::File, path::Path};

    pub struct Dir(File);

    fn flags() -> OFlags {
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC
    }

    impl Dir {
        pub fn root(path: &Path) -> Result<Self> {
            Ok(Self(open(path, flags(), Mode::empty())?.into()))
        }
        pub fn child(&self, name: &str, create: bool) -> Result<Self> {
            if create {
                match mkdirat(&self.0, name, Mode::RWXU) {
                    Ok(()) | Err(Errno::EXIST) => (),
                    Err(e) => return Err(e),
                }
            }
            Ok(Self(openat(&self.0, name, flags(), Mode::empty())?.into()))
        }
        pub fn fresh(&self, name: &str) -> Result<Self> {
            mkdirat(&self.0, name, Mode::RWXU)?;
            self.child(name, false)
        }
        pub fn read(&self, name: &str) -> Result<File> {
            let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK;
            Ok(openat(&self.0, name, flags, Mode::empty())?.into())
        }
        pub fn create(&self, name: &str) -> Result<File> {
            let flags = OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC;
            Ok(openat(&self.0, name, flags, Mode::RUSR | Mode::WUSR)?.into())
        }
        pub fn publish(&self) -> Result<()> {
            renameat(&self.0, "staged", &self.0, "content")
        }
        pub fn link(&self, from: &str, to: &str) -> Result<()> {
            linkat(&self.0, from, &self.0, to, AtFlags::empty())
        }
        pub fn remove(&self, name: &str, dir: bool) {
            let _ = unlinkat(&self.0, name, if dir { AtFlags::REMOVEDIR } else { AtFlags::empty() });
        }
    }
}

#[cfg(not(unix))]
mod directory {
    use std::{fs::{self, File}, io::{Error, ErrorKind, Result}, path::{Path, PathBuf}};

    pub struct Dir(PathBuf);

    fn check(path: &Path, dir: bool) -> Result<()> {
        let meta = path.symlink_metadata()?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err(ErrorKind::PermissionDenied.into());
            }
        }
        if meta.is_symlink() || !(if dir { meta.is_dir() } else { meta.is_file() }) {
            return Err(Error::from(ErrorKind::InvalidInput));
        }
        Ok(())
    }

    impl Dir {
        pub fn root(path: &Path) -> Result<Self> {
            check(path, true)?;
            Ok(Self(path.into()))
        }
        pub fn child(&self, name: &str, create: bool) -> Result<Self> {
            let path = self.0.join(name);
            if create {
                if let Err(e) = fs::create_dir(&path) {
                    if e.kind() != ErrorKind::AlreadyExists { return Err(e); }
                }
            }
            Self::root(&path)
        }
        pub fn fresh(&self, name: &str) -> Result<Self> {
            fs::create_dir(self.0.join(name))?;
            self.child(name, false)
        }
        pub fn read(&self, name: &str) -> Result<File> {
            let path = self.0.join(name);
            check(&path, false)?;
            File::open(path)
        }
        pub fn create(&self, name: &str) -> Result<File> {
            File::options().create_new(true).write(true).open(self.0.join(name))
        }
        pub fn publish(&self) -> Result<()> {
            fs::rename(self.0.join("staged"), self.0.join("content"))
        }
        pub fn link(&self, from: &str, to: &str) -> Result<()> {
            fs::hard_link(self.0.join(from), self.0.join(to))
        }
        pub fn remove(&self, name: &str, dir: bool) {
            let path = self.0.join(name);
            let _ = if dir { fs::remove_dir(path) } else { fs::remove_file(path) };
        }
    }
}
