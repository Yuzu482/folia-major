use super::*;
use core_foundation::{
    attributed_string::CFMutableAttributedString,
    base::{CFRange, TCFType},
    boolean::CFBoolean,
    string::CFString,
};
use core_graphics::{color_space::CGColorSpace, context::CGContext};
use core_text::{
    font,
    line::CTLine,
    string_attributes::{kCTFontAttributeName, kCTForegroundColorFromContextAttributeName},
};
use gpui::{ObjectFit, surface};

// Core Text shapes each word once per line. The Metal pass moves the resulting coverage mask.
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Word {
    pub text: String,
    pub start_time: f64,
    pub end_time: f64,
}

fn shape(text: &str, px: f64, weight: u16) -> CTLine {
    let mut string = CFMutableAttributedString::new();
    string.replace_str(&CFString::new(text), CFRange::init(0, 0));
    let range = CFRange::init(0, string.char_len());
    let name = match weight {
        1..=349 => "PingFangSC-Light",
        350..=449 => "PingFangSC-Regular",
        450..=549 => "PingFangSC-Medium",
        _ => "PingFangSC-Semibold",
    };
    let face = font::new_from_name(name, px).unwrap();
    // Core Text exposes its attribute names as extern constants.
    unsafe {
        string.set_attribute(range, kCTFontAttributeName, &face);
        string.set_attribute(
            range,
            kCTForegroundColorFromContextAttributeName,
            &CFBoolean::true_value(),
        );
    }
    CTLine::new_with_attributed_string(string.as_concrete_TypeRef())
}

fn label(ctx: &CGContext, text: &str, size: f64, y: f64, brightness: f64, weight: u16) {
    if text.is_empty() {
        return;
    }
    let mut line = shape(text, size, weight);
    let width = line.get_typographic_bounds().width;
    if width > 1080. {
        line = shape(text, size * 1080. / width, weight);
    }
    ctx.set_gray_fill_color(brightness, 1.);
    ctx.set_text_position(
        (1200. - line.get_typographic_bounds().width) * 0.5,
        800. - y,
    );
    line.draw(ctx);
}

pub fn mask(f: &Frame) -> Vec<u8> {
    let mut ctx = CGContext::create_bitmap_context(
        None,
        1200,
        800,
        8,
        1200,
        &CGColorSpace::create_device_gray(),
        0,
    );
    let mut bytes = vec![0; 1200 * 800 * 2];
    let header = [&f.title, &f.artist]
        .into_iter()
        .filter(|s| !s.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("   /   ");
    label(&ctx, &header, 18., 70., 0.74, 600);
    if let Some(next) = f.row(1) {
        label(&ctx, &next.full_text, 24., 705., 0.64, f.upcoming_weight);
    }
    if let Some(line) = f.row(0).filter(|_| f.active) {
        if let Some(t) = &line.translation {
            label(&ctx, t, 25., 570., 0.9, f.subtitle_weight);
        }
        let draw_whole_line = || {
            label(
                &ctx,
                &line.full_text,
                68. * f.scale.clamp(0.5, 2.) as f64,
                410.,
                1.,
                f.weight,
            );
        };
        if f.words.is_empty() || f.words.len() > 240 {
            draw_whole_line();
        } else {
            let mut size = 72. * f.scale.clamp(0.5, 2.) as f64;
            let mut runs = Vec::new();
            let mut widths = Vec::new();
            loop {
                runs.clear();
                widths.clear();
                widths.push(0.);
                for word in &f.words {
                    let run = shape(&word.text, size, f.weight);
                    let advance = run.get_typographic_bounds().width + size * 0.09;
                    if widths.last().unwrap() + advance > 1060. && *widths.last().unwrap() > 0. {
                        widths.push(0.);
                    }
                    *widths.last_mut().unwrap() += advance;
                    runs.push((run, advance, widths.len() - 1));
                }
                if widths.len() as f64 * size * 1.45 < 310. && widths.iter().all(|w| *w <= 1060.) {
                    break;
                }
                if size <= 14. {
                    draw_whole_line();
                    runs.clear();
                    break;
                }
                size *= 0.87;
            }
            let mut offsets = widths.iter().map(|w| (1200. - w) * 0.5).collect::<Vec<_>>();
            ctx.set_gray_fill_color(1., 1.);
            for (i, (run, advance, row)) in runs.iter().enumerate() {
                let x = offsets[*row];
                let y = 378. + (*row as f64 - (widths.len() - 1) as f64 * 0.5) * size * 1.45;
                ctx.set_text_position(x + size * 0.045, 800. - y - size * 0.36);
                run.draw(&ctx);
                for yy in ((y - size * 0.725) as usize)..((y + size * 0.725) as usize).min(800) {
                    for xx in (x as usize)..((x + advance) as usize).min(1200) {
                        bytes[2 * (yy * 1200 + xx) + 1] = (i + 1) as u8;
                    }
                }
                offsets[*row] += advance;
            }
        }
    }
    for (dst, src) in bytes.chunks_exact_mut(2).zip(ctx.data().iter()) {
        dst[0] = *src;
    }
    bytes
}

pub fn draw(view: &mut Lyrics, window: &mut Window) -> gpui::Div {
    let f = &view.frame;
    let mut root = div()
        .relative()
        .size_full()
        .overflow_hidden()
        .bg(rgb(0x101922));
    if f.lines.is_empty() {
        return root;
    }
    let elapsed = view.received.map_or(0., |at| at.elapsed().as_secs_f64());
    let moving = f.playing && elapsed < 0.12;
    if moving && !f.lines.is_empty() {
        window.request_animation_frame();
    }
    if (view.pending_since.is_some() || moving)
        && let Some(shader) = &mut view.shader
    {
        view.pending_since = None;
        let time = f.time + if f.playing { elapsed.min(0.08) } else { 0. };
        view.image = shader.draw(f, time);
    }
    if let Some(image) = &view.image {
        root = root.child(
            surface(image.clone())
                .size_full()
                .object_fit(ObjectFit::Contain),
        );
    }
    root
}

#[test]
fn text_mask_includes_active_line() {
    let frame: Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
    let bytes = mask(&frame);
    assert!(
        bytes[1200 * 2 * 310..1200 * 2 * 480]
            .iter()
            .filter(|v| **v > 0)
            .count()
            > 500
    );
}

#[test]
fn oversized_timed_word_fits_as_one_line() {
    let mut f: Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
    f.scale = 1.;
    f.lines[0].full_text = "声".repeat(200);
    let expected = mask(&f);
    f.words.push(Word {
        text: f.lines[0].full_text.clone(),
        start_time: 0.,
        end_time: 3.,
    });
    assert!(mask(&f) == expected);
}

#[test]
fn weight_changes_subtitle_and_upcoming_line() {
    let mut f: Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
    f.upcoming_weight = 300;
    f.subtitle_weight = 300;
    let light = mask(&f);
    f.upcoming_weight = 700;
    f.subtitle_weight = 700;
    let heavy = mask(&f);
    for baseline in [570, 705] {
        let region = (baseline - 30) * 2400..(baseline + 10) * 2400;
        assert!(light[region.clone()] != heavy[region]);
    }
}
