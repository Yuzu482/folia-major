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
#[derive(Deserialize)]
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
}
impl Frame {
    fn row(&self, delta: i32) -> Option<&Line> {
        self.lines
            .get(usize::try_from(self.offset.checked_add(delta)?).ok()?)
    }
    fn advances(&self, previous: &Frame) -> bool {
        self.title == previous.title
            && self.artist == previous.artist
            && self.anchor.checked_sub(previous.anchor) == Some(1)
    }
}

#[derive(Default)]
struct Lyrics {
    frame: Frame,
    transition: Option<Instant>,
    first_draw_pending: bool,
    has_drawn: bool,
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
        self.first_draw_pending = active && !self.has_drawn;
        if !self.first_draw_pending {
            report(active);
        }
        self.transition = frame.advances(&self.frame).then(Instant::now);
        self.frame = frame;
        cx.notify();
    }
}
impl Render for Lyrics {
    fn render(&mut self, window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        // One byte per applied snapshot. Closed or empty views yield to the web renderer.
        if std::mem::take(&mut self.first_draw_pending) {
            self.has_drawn = true;
            report(true);
        }
        let phase = self
            .transition
            .map_or(1., |t| (t.elapsed().as_secs_f32() / 0.24).min(1.));
        if phase < 1. {
            window.request_animation_frame();
        }
        let offset = 76. * (1. - phase).powi(3);
        let mut panel = div()
            .size_full()
            .overflow_hidden()
            .bg(rgb(0x101922))
            .text_color(rgb(0xf5f1e8))
            .px(px(48.))
            .pt(px(32.))
            .child(
                div().text_sm().text_color(rgb(0x8bdfc1)).child(
                    [self.frame.title.as_str(), self.frame.artist.as_str()]
                        .into_iter()
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join("   /   "),
                ),
            );
        let mut rows = div().mt(px(24. + offset));
        for delta in -2..=3 {
            let line = self.frame.row(delta);
            let active = delta == 0 && self.frame.active;
            let mut row = div().h(px(76.)).overflow_hidden();
            if let Some(l) = line {
                row = row.child(
                    div()
                        .whitespace_nowrap()
                        .text_ellipsis()
                        .overflow_hidden()
                        .text_size(px(if active { 30. } else { 21. }))
                        .text_color(rgb(if active { 0xf5f1e8 } else { 0x81939e }))
                        .child(l.full_text.clone()),
                );
                if active && let Some(t) = &l.translation {
                    row = row.child(div().text_sm().text_color(rgb(0x8bdfc1)).child(t.clone()));
                }
            }
            rows = rows.child(row);
        }
        panel = panel.child(rows);
        panel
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
            for i in 0..8 {
                let mut frame: Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
                frame.anchor = i;
                frame.offset = i;
                if tx.send_blocking(frame).is_err() {
                    break;
                }
                std::thread::sleep(Duration::from_secs(3));
            }
        }
    });
    Application::new().run(move |cx: &mut App| {
        cx.on_window_closed(|cx| cx.quit()).detach();
        let bounds = Bounds::centered(None, size(px(840.), px(520.)), cx);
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
                    Lyrics::default()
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
    fn clips_and_advances() {
        let mut frame: Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
        assert!(frame.row(-1).is_none());
        assert!(frame.row(0).unwrap().translation.is_some());
        let previous: Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
        frame.anchor = 1;
        assert!(frame.advances(&previous));
        frame.anchor = 7;
        frame.offset = 7;
        assert!(!frame.advances(&previous));
        assert!(frame.row(1).is_none());
    }
}
