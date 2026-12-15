mod aurora;
mod classic;
use gpui::{
    App, Application, Bounds, Context, Window, WindowBounds, WindowOptions, div, prelude::*, px,
    rgb, size,
};
use serde::Deserialize;
use std::{
    io::{self, BufRead},
    time::{Duration, Instant},
};

// Playback time stays in Folia. The native compositor receives only the visible rows.
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Line {
    full_text: String,
    translation: Option<String>,
}

#[derive(Default, Deserialize)]
struct Frame {
    title: String,
    artist: String,
    anchor: i32,
    offset: i32,
    active: bool,
    lines: Vec<Line>,
    #[serde(default)]
    words: Vec<classic::Word>,
    #[serde(default)]
    time: f64,
    #[serde(default)]
    playing: bool,
    #[serde(default)]
    motion: bool,
    #[serde(default)]
    energy: [f32; 3],
    #[serde(default)]
    bars: Vec<u8>,
    #[serde(default)]
    scale: f32,
    #[serde(default)]
    weight: u16,
    #[serde(default)]
    subtitle_weight: u16,
    #[serde(default)]
    upcoming_weight: u16,
}
impl Frame {
    fn row(&self, delta: i32) -> Option<&Line> {
        self.lines
            .get(usize::try_from(self.offset.checked_add(delta)?).ok()?)
    }
}

#[derive(Default)]
struct Lyrics {
    frame: Frame,
    received: Option<Instant>,
    shader: Option<aurora::Aurora>,
    image: Option<core_video::pixel_buffer::CVPixelBuffer>,
    pending_since: Option<Instant>,
    reported: bool,
}
fn report(active: bool) {
    use std::io::Write;
    let mut out = io::stdout().lock();
    let _ = out.write_all(if active { b"1" } else { b"0" });
    let _ = out.flush();
}

impl Lyrics {
    fn receive(&mut self, frame: Frame, cx: &mut Context<Self>) {
        // Occluded windows can stop drawing. Return control immediately on empty lyrics.
        let active = !frame.lines.is_empty();
        if !active {
            self.reported = false;
            self.image = None;
            report(false);
            cx.hide();
        } else if self.frame.lines.is_empty() {
            cx.activate(true);
        }
        if let Some(shader) = &mut self.shader
            && (self.frame.words != frame.words
                || self.frame.lines != frame.lines
                || self.frame.active != frame.active
                || self.frame.offset != frame.offset
                || self.frame.title != frame.title
                || self.frame.artist != frame.artist
                || self.frame.weight != frame.weight
                || self.frame.subtitle_weight != frame.subtitle_weight
                || self.frame.upcoming_weight != frame.upcoming_weight
                || self.frame.scale != frame.scale)
        {
            shader.update(&frame);
        }
        let now = Instant::now();
        self.received = Some(now);
        // macOS can suspend the display link while occluded. Hand the player back
        // to Electron until GPUI actually draws the latest pending snapshot.
        if active {
            let since = self.pending_since.get_or_insert(now);
            if self.reported && now.duration_since(*since) >= Duration::from_millis(500) {
                self.reported = false;
                report(false);
            }
        } else {
            self.pending_since = None;
        }
        self.frame = frame;
        cx.notify();
    }
}
impl Render for Lyrics {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let content = classic::draw(self, window);
        let ready = self.image.is_some() && !self.frame.lines.is_empty();
        if !ready && !self.frame.lines.is_empty() {
            cx.quit();
        }
        if ready != self.reported {
            report(ready);
            self.reported = ready;
        }
        content
    }
}

fn main() {
    let (tx, rx) = async_channel::bounded::<Frame>(1);
    let stdin = std::env::args().nth(1).as_deref() == Some("--stdin");
    std::thread::spawn(move || {
        if stdin {
            for line in io::stdin().lock().lines().map_while(Result::ok) {
                let frame = serde_json::from_str(&line).unwrap_or_default();
                if tx.force_send(frame).is_err() {
                    break;
                }
            }
        } else {
            for tick in 0..480 {
                let i = tick / 60;
                let mut frame: Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
                frame.motion = true;
                frame.playing = true;
                frame.scale = 1.;
                frame.time = tick as f64 / 20.;
                let text = &frame.lines[i as usize].full_text;
                let d = 3. / text.chars().count() as f64;
                frame.words = text
                    .chars()
                    .enumerate()
                    .map(|(j, c)| classic::Word {
                        text: c.to_string(),
                        start_time: i as f64 * 3. + j as f64 * d,
                        end_time: i as f64 * 3. + (j + 1) as f64 * d,
                    })
                    .collect();
                frame.anchor = i;
                frame.offset = i;
                if tx.send_blocking(frame).is_err() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    });
    Application::new().run(move |cx: &mut App| {
        let Some(shader) = aurora::Aurora::new() else {
            eprintln!("Metal surface initialization failed");
            cx.quit();
            return;
        };
        cx.on_window_closed(|cx| cx.quit()).detach();
        let bounds = Bounds::centered(None, size(px(1200.), px(800.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                ..Default::default()
            },
            move |_, cx| {
                cx.new(move |cx| {
                    cx.spawn(async move |this, cx| {
                        while let Ok(frame) = rx.recv().await {
                            if this
                                .update(cx, |v: &mut Lyrics, cx| v.receive(frame, cx))
                                .is_err()
                            {
                                return;
                            }
                        }
                        let _ = cx.update(|cx| cx.quit());
                    })
                    .detach();
                    Lyrics {
                        shader: Some(shader),
                        ..Default::default()
                    }
                })
            },
        )
        .unwrap();
        cx.activate(true);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clips_visible_rows() {
        let mut frame: Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
        assert!(frame.row(-1).is_none());
        assert!(frame.row(0).unwrap().translation.is_some());
        frame.offset = 7;
        assert!(frame.row(1).is_none());
    }
}
