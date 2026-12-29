//! Optional reading of isolated, high-contrast printed labels. Only a fresh,
//! hash-checked crop is eligible. A miss always leaves the visual model its
//! original, unmodified pixels. No image, question or output goes on disk.
use super::Observation;
use image::{imageops, GrayImage, Luma, RgbaImage};
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::Semaphore,
};

const ENGINE: &str = "/usr/bin/tesseract";
static SLOTS: Semaphore = Semaphore::const_new(2);

/// Require one row with exactly the independently specified number of
/// separated glyphs. Single strokes, wide gaps, clipped or scattered marks
/// and photos fall through. Never fill a missing character from the question.
fn isolate(img: &RgbaImage, count: usize, inverse: bool) -> Option<GrayImage> {
    let (w, h) = img.dimensions();
    let mut ink = GrayImage::from_pixel(w, h, Luma([255]));
    let mut columns = vec![None::<(u32, u32)>; w as usize];
    let (mut top, mut bottom) = (h, 0);
    for (x, y, px) in img.enumerate_pixels() {
        let [r, g, b, a] = px.0;
        if a != 255 {
            return None;
        }
        let min = r.min(g).min(b);
        let max = r.max(g).max(b);
        if (inverse && min > 164) || (!inverse && max < 92) {
            ink.put_pixel(x, y, Luma([0]));
            let col = columns[x as usize].get_or_insert((y, y));
            col.1 = y;
            top = top.min(y);
            bottom = bottom.max(y);
        }
    }
    if top == 0 || top >= bottom || bottom + 1 >= h {
        return None;
    }
    let height = bottom + 1 - top;
    if !(14..=320).contains(&height) {
        return None;
    }
    let (mut first, mut end, mut found) = (w, 0, 0);
    let mut pos = 0;
    while let Some(offset) = columns[pos..].iter().position(Option::is_some) {
        let start = pos + offset;
        let length = columns[start..].iter().take_while(|v| v.is_some()).count();
        pos = start + length;
        let run = &columns[start..pos];
        let x = start as u32;
        let low = run.iter().flatten().map(|c| c.0).min()?;
        let high = run.iter().flatten().map(|c| c.1).max()?;
        let width = run.len() as u32;
        if x == 0
            || x + width >= w
            || (end != 0 && x - end > height / 2)
            || width < 2
            || width > height * 5 / 4
            || (high + 1 - low) * 4 < height * 3
        {
            return None;
        }
        first = first.min(x);
        end = x + width;
        found += 1;
    }
    if found == 0 || found != count {
        return None;
    }
    // Do not discard colored characters in a multicolored line.
    for mut row in img.rows().skip(top as usize).take(height as usize) {
        if row.any(|p| {
            let [r, g, b, _] = p.0;
            r.max(g).max(b) - r.min(g).min(b) > 48
        }) {
            return None;
        }
    }
    Some(imageops::crop_imm(&ink, first, top, end - first, height).to_image())
}

fn sample(ink: &GrayImage, height: u32) -> Vec<u8> {
    // Tesseract accepts PGM directly. Supply a clean border even for a very
    // tight crop, and use two different scales to reject unstable readings.
    let width = (ink.width() * height / ink.height()).max(1);
    let line = imageops::resize(ink, width, height, imageops::FilterType::Triangle);
    let mut page = GrayImage::from_pixel(width + 20, height + 20, Luma([255]));
    imageops::replace(&mut page, &line, 10, 10);
    let mut pgm = format!("P5\n{} {}\n255\n", page.width(), page.height()).into_bytes();
    pgm.extend_from_slice(page.as_raw());
    pgm
}

fn word(tsv: &str, count: usize) -> Option<(&str, f32)> {
    let mut words = tsv.lines().filter(|line| line.starts_with("5\t"));
    let mut fields = words.next()?.splitn(12, '\t');
    let score = fields.nth(10)?.parse::<f32>().ok()?;
    let text = fields.next()?;
    if words.next().is_some()
        || !(65.0..=100.0).contains(&score)
        || text.len() != count
        || !super::inference::mixed_label(text)
    {
        return None;
    }
    Some((text, score))
}

async fn run(pgm: &[u8], layout: &str) -> Option<String> {
    let mut child = Command::new(ENGINE)
        .args(["stdin", "stdout", "-l", "eng", "--psm", layout, "tsv"])
        .env_clear()
        .env("OMP_THREAD_LIMIT", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    child.stdin.take()?.write_all(pgm).await.ok()?;
    let mut output = String::new();
    let bytes = child
        .stdout
        .take()?
        .take(4096)
        .read_to_string(&mut output)
        .await
        .ok()?;
    if bytes == 4096 || !child.wait().await.ok()?.success() {
        return None;
    }
    Some(output)
}

fn agree(a: &str, b: &str, count: usize) -> Option<Observation> {
    let (text, first) = word(a, count)?;
    let (other, second) = word(b, count)?;
    (text == other && first.max(second) >= 88.0).then(|| Observation {
        summary: "局部短标记（本机文字识别）".into(),
        visible_text: text.to_owned(),
        uncertainty: String::new(),
    })
}

pub(super) async fn label(png: &[u8], count: usize) -> Option<Observation> {
    if !(2..=8).contains(&count) || !std::path::Path::new(ENGINE).is_file() {
        return None;
    }
    let _slot = SLOTS.try_acquire().ok()?;
    let input = png.to_vec();
    tokio::time::timeout(Duration::from_millis(1200), async move {
        let (line, block) = tokio::task::spawn_blocking(move || {
            let img = super::LlmGateway::decode_pixels(input).ok()?.into_rgba8();
            let ink = isolate(&img, count, false).or_else(|| isolate(&img, count, true))?;
            Some((sample(&ink, 48), sample(&ink, 32)))
        })
        .await
        .ok()??;
        let a = run(&line, "7").await?;
        word(&a, count)?;
        let b = run(&block, "8").await?;
        agree(&a, &b, count)
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    #[test]
    fn isolated_marks_must_align_and_match_the_requested_count() {
        let mut img = RgbaImage::from_fn(140, 60, |x, y| {
            let color =
                if (16..44).contains(&y) && matches!(x, 20..=35 | 44..=58 | 67..=88 | 97..=115) {
                    12
                } else {
                    250
                };
            Rgba([color, color, color, 255])
        });
        let line = isolate(&img, 4, false).unwrap();
        assert_eq!(line.dimensions(), (96, 28));
        assert!(sample(&line, 32).starts_with(b"P5\n"));
        assert!(isolate(&img, 3, false).is_none());
        assert!(isolate(&img, 4, true).is_none());
        imageops::invert(&mut img);
        assert_eq!(isolate(&img, 4, true).unwrap(), line);
        img.put_pixel(124, 23, Rgba([0, 190, 0, 255]));
        assert!(isolate(&img, 4, true).is_none());
        img.put_pixel(124, 23, Rgba([0, 0, 0, 0]));
        assert!(isolate(&img, 4, true).is_none());
        assert!(isolate(
            &RgbaImage::from_pixel(120, 80, Rgba([245, 245, 245, 255])),
            4,
            false
        )
        .is_none());
    }

    fn row(confidence: &str, text: &str) -> String {
        format!("5\t1\t1\t1\t1\t1\t10\t10\t120\t40\t{confidence}\t{text}\n")
    }

    #[test]
    fn no_unconfirmed_guesses_or_command_text() {
        let good = row("92.2", "X1b7");
        let plain = row("80", "X1b7");
        assert_eq!(agree(&good, &plain, 4).unwrap().visible_text, "X1b7");
        assert!(agree(&good, &plain, 3).is_none());
        assert!(agree(&plain, &plain, 4).is_none());
        for bad in [
            row("64", "X1b7"),
            row("NaN", "X1b7"),
            row("101", "X1b7"),
            row("99", "X1B7"),
            row("89", "X167"),
            row("99", "X1b7\n") + &good,
            String::new(),
        ] {
            assert!(agree(&good, &bad, 4).is_none());
        }
        for text in ["::at", "x 11", "2345", "word", "SECRET1", "u000\t1"] {
            assert!(word(&row("94", text), text.len()).is_none());
        }
    }
}
