//! Optional reading of isolated, high-contrast printed labels. Only a fresh,
//! hash-checked crop is eligible. Uncertain local output never leaves this
//! module. The caller can use the original pixels of an isolated line instead.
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

pub(super) enum Label {
    Verified(Observation),
    Focus(Vec<u8>),
}

struct Line {
    ink: GrayImage,
    x: u32,
    y: u32,
}

impl Line {
    // Keep a margin around the whole line. Never give the model a binary
    // mask, resampled letters or a guessed reading as a hint.
    fn focus(&self, src: &RgbaImage) -> Option<Vec<u8>> {
        let padding = (self.ink.height() / 4).max(6);
        let left = self.x.saturating_sub(padding);
        let top = self.y.saturating_sub(padding);
        let right = src.width().min(self.x + self.ink.width() + padding);
        let bottom = src.height().min(self.y + self.ink.height() + padding);
        let (w, h) = (right - left, bottom - top);
        if u64::from(w) * u64::from(h) * 2 >= u64::from(src.width()) * u64::from(src.height()) {
            return None;
        }
        let crop = imageops::crop_imm(src, left, top, w, h).to_image();
        let mut out = std::io::Cursor::new(Vec::new());
        crop.write_to(&mut out, image::ImageFormat::Png).ok()?;
        (out.get_ref().len() <= 2 * 1024 * 1024).then(|| out.into_inner())
    }
}

// A chart axis can enter the crop from one side, well away from the label.
// Only exclude one solid, thin, edge-connected bar at an outer ink row.
// A second stroke, a nonuniform edge or nearby ink leaves the crop ambiguous.
fn text_rows(ink: &GrayImage, top: u32, bottom: u32) -> Option<(u32, u32)> {
    let width = ink.width() as usize;
    let row = |y: u32| {
        let start = y as usize * width;
        &ink.as_raw()[start..start + width]
    };
    let at_edge = |y| row(y)[0] == 0 || row(y)[width - 1] == 0;
    let above = at_edge(top);
    if !above && !at_edge(bottom) {
        return Some((top, bottom));
    }
    let index = |offset| if above { top + offset } else { bottom - offset };
    let rule = row(index(0));
    let mut runs = rule.split(|p| *p != 0).filter(|run| !run.is_empty());
    if runs.next()?.len() < width.div_ceil(2).max(96) || runs.next().is_some() {
        return None;
    }
    let span = bottom - top;
    let thickness = (1..=span.min(6)).find(|&i| row(index(i)) != rule)?;
    let next = (thickness..=span).find(|&i| row(index(i)).contains(&0))?;
    let height = span + 1 - next;
    if thickness * 6 > height || next - thickness < height.div_ceil(2) {
        return None;
    }
    Some(if above {
        (index(next), bottom)
    } else {
        (top, index(next))
    })
}

/// Require one row with exactly the independently specified number of
/// separated glyphs. Single strokes, wide gaps, clipped or scattered marks
/// and photos fall through. Never fill a missing character from the question.
fn isolate(img: &RgbaImage, count: usize, inverse: bool) -> Option<Line> {
    let (w, h) = img.dimensions();
    let mut ink = GrayImage::from_pixel(w, h, Luma([255]));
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
            top = top.min(y);
            bottom = bottom.max(y);
        }
    }
    if top == 0 || top >= bottom || bottom + 1 >= h {
        return None;
    }
    let (top, bottom) = text_rows(&ink, top, bottom)?;
    let height = bottom + 1 - top;
    if !(14..=320).contains(&height) {
        return None;
    }
    let mut columns = vec![None::<(u32, u32)>; w as usize];
    let band = ink.as_raw().chunks_exact(w as usize).skip(top as usize);
    for (y, pixels) in (top..=bottom).zip(band) {
        for (column, &pixel) in columns.iter_mut().zip(pixels) {
            if pixel == 0 {
                column.get_or_insert((y, y)).1 = y;
            }
        }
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
    Some(Line {
        ink: imageops::crop_imm(&ink, first, top, end - first, height).to_image(),
        x: first,
        y: top,
    })
}

fn sample(ink: &GrayImage, height: u32, border: u32) -> Vec<u8> {
    // Tesseract accepts PGM directly. Supply a clean border even for a very
    // tight crop, and compare different scales to reject unstable readings.
    let width = (ink.width() * height / ink.height()).max(1);
    let line = imageops::resize(ink, width, height, imageops::FilterType::Triangle);
    let mut page = GrayImage::from_pixel(width + 2 * border, height + 2 * border, Luma([255]));
    imageops::replace(&mut page, &line, border.into(), border.into());
    let mut pgm = format!("P5\n{} {}\n255\n", page.width(), page.height()).into_bytes();
    pgm.extend_from_slice(page.as_raw());
    pgm
}

fn reading(tsv: &str) -> Option<(&str, f32)> {
    let mut words = tsv.lines().filter(|line| line.starts_with("5\t"));
    let mut fields = words.next()?.splitn(12, '\t');
    let score = fields.nth(10)?.parse::<f32>().ok()?;
    let text = fields.next()?;
    (words.next().is_none() && (0.0..=100.0).contains(&score)).then_some((text, score))
}

fn word(tsv: &str, count: usize) -> Option<(&str, f32)> {
    let (text, score) = reading(tsv)?;
    (score >= 65.0 && text.len() == count && super::inference::mixed_label(text))
        .then_some((text, score))
}

// A wide border on a small word can hide a leading or trailing glyph.
// Allow one more scale only for a weak agreement or a low-score edge
// omission. A substitution (including case) is a conflict, never a vote.
fn resample(first: (&str, f32), second: &str) -> bool {
    let (text, score) = first;
    let Some((other, confidence)) = reading(second) else {
        return false;
    };
    let missing_edge = confidence < 65.0
        && other.len() >= 2
        && other.len() + 1 == text.len()
        && (text.starts_with(other) || text.ends_with(other));
    score >= 80.0 && (text == other || missing_edge)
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

async fn local(line: &GrayImage, count: usize) -> Option<Observation> {
    if !std::path::Path::new(ENGINE).is_file() {
        return None;
    }
    let a = run(&sample(line, 48, 10), "7").await?;
    let first = word(&a, count)?;
    let b = run(&sample(line, 32, 10), "8").await?;
    let result = agree(&a, &b, count);
    if result.is_some() || !resample(first, &b) {
        return result;
    }
    let c = run(&sample(line, 36, 8), "8").await?;
    agree(&a, &c, count)
}

pub(super) async fn label(png: &[u8], count: usize) -> Option<Label> {
    if !(2..=8).contains(&count) {
        return None;
    }
    let _slot = SLOTS.try_acquire().ok()?;
    let input = png.to_vec();
    let (ink, focus) = tokio::task::spawn_blocking(move || {
        let img = super::LlmGateway::decode_pixels(input).ok()?.into_rgba8();
        let line = isolate(&img, count, false).or_else(|| isolate(&img, count, true))?;
        let focus = line.focus(&img);
        Some((line.ink, focus))
    })
    .await
    .ok()??;
    tokio::time::timeout(Duration::from_millis(1200), local(&ink, count))
        .await
        .ok()
        .flatten()
        .map(Label::Verified)
        .or_else(|| focus.map(Label::Focus))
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
        let line = isolate(&img, 4, false).unwrap().ink;
        assert_eq!(line.dimensions(), (96, 28));
        assert!(sample(&line, 32, 10).starts_with(b"P5\n129 52\n255\n"));
        assert!(sample(&line, 36, 8).starts_with(b"P5\n139 52\n255\n"));
        assert!(isolate(&img, 3, false).is_none());
        assert!(isolate(&img, 4, true).is_none());
        imageops::invert(&mut img);
        assert_eq!(isolate(&img, 4, true).unwrap().ink, line);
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

    #[test]
    fn a_distant_axis_keeps_the_same_label_pixels_and_crop() {
        let fixture = |x: std::ops::Range<u32>, y: std::ops::Range<u32>| {
            RgbaImage::from_fn(260, 146, |i, j| {
                let glyph = (56..92).contains(&j) && matches!(i, 38..=57 | 69..=89 | 100..=120);
                let c = if glyph || (x.contains(&i) && y.contains(&j)) {
                    16
                } else {
                    245
                };
                Rgba([c, c, c, 255])
            })
        };
        let plain = fixture(0..0, 0..0);
        let reference = isolate(&plain, 3, false).unwrap();
        let crop = reference.focus(&plain).unwrap();
        for mut img in [fixture(0..182, 8..12), fixture(82..260, 125..129)] {
            let line = isolate(&img, 3, false).unwrap();
            assert_eq!(line.ink, reference.ink);
            assert_eq!(line.focus(&img).unwrap(), crop);
            assert!(isolate(&img, 2, false).is_none());
            imageops::invert(&mut img);
            assert_eq!(isolate(&img, 3, true).unwrap().ink, reference.ink);
        }
        for ambiguous in [
            fixture(0..186, 51..54),  // too close to the text
            fixture(0..72, 8..12),   // short mark
            fixture(0..182, 8..16),  // thick bar
            fixture(0..182, 61..62), // crosses the glyphs
        ] {
            assert!(isolate(&ambiguous, 3, false).is_none());
        }
        let mut extra = fixture(0..182, 8..12);
        extra.put_pixel(201, 8, Rgba([16, 16, 16, 255]));
        assert!(isolate(&extra, 3, false).is_none());
        let mut broken = fixture(0..182, 8..12);
        broken.put_pixel(80, 10, Rgba([245, 245, 245, 255]));
        assert!(isolate(&broken, 3, false).is_none());
    }

    #[test]
    fn focused_strip_keeps_the_original_pixels_and_margin() {
        let img = RgbaImage::from_fn(520, 310, |x, y| {
            if (130..=169).contains(&y) && matches!(x, 270..=291 | 304..=325 | 335..=356) {
                Rgba([19, 22, 26, 255])
            } else {
                Rgba([244, 246, 244, 255])
            }
        });
        let line = isolate(&img, 3, false).unwrap();
        let cropped = image::load_from_memory(&line.focus(&img).unwrap())
            .unwrap()
            .to_rgba8();
        assert_eq!(
            cropped,
            imageops::crop_imm(&img, 260, 120, 107, 60).to_image()
        );
        assert!(isolate(&cropped, 3, false)
            .unwrap()
            .focus(&cropped)
            .is_none());
        assert!(isolate(&img, 4, false).is_none());
    }

    fn row(confidence: &str, text: &str) -> String {
        format!("5\t1\t1\t1\t1\t1\t10\t10\t120\t40\t{confidence}\t{text}\n")
    }

    #[test]
    fn another_scale_cannot_outvote_a_different_character() {
        let a = row("81.8", "B37");
        let first = word(&a, 3).unwrap();
        for edge in ["37", "B3", "B37"] {
            let weak = row("32", edge);
            assert!(agree(&a, &weak, 3).is_none());
            assert!(resample(first, &weak));
        }
        for conflict in ["B27", "b37", "B7", "B37.", "7", "837", "B 37"] {
            assert!(!resample(first, &row("32", conflict)));
        }
        assert!(!resample(first, &row("65", "37")));
        assert!(!resample(first, &row("NaN", "37")));
        assert!(!resample(first, &(row("40", "37") + &row("90", "B"))));
        assert!(!resample(("B37", 79.9), &row("50", "37")));
        assert!(agree(&a, &row("87.9", "B37"), 3).is_none());
        assert!(agree(&a, &row("95", "837"), 3).is_none());
        assert_eq!(agree(&a, &row("88.6", "B37"), 3).unwrap().visible_text, "B37");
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
