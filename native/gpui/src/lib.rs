pub mod aurora;
pub mod classic;
use serde::Deserialize;
// Playback time stays in Folia. The native compositor receives only the visible rows.
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub full_text: String,
    pub translation: Option<String>,
}

#[derive(Default, Deserialize)]
pub struct Frame {
    pub title: String,
    pub artist: String,
    pub anchor: i32,
    pub offset: i32,
    pub active: bool,
    pub lines: Vec<Line>,
    #[serde(default)]
    pub words: Vec<classic::Word>,
    #[serde(default)]
    pub time: f64,
    #[serde(default)]
    pub aspect: f32,
    #[serde(default)]
    pub playing: bool,
    #[serde(default)]
    pub motion: bool,
    #[serde(default)]
    pub energy: [f32; 3],
    #[serde(default)]
    pub bars: Vec<u8>,
    #[serde(default)]
    pub scale: f32,
    #[serde(default)]
    pub weight: u16,
    #[serde(default, alias = "subtitleWeight")]
    pub subtitle_weight: u16,
    #[serde(default, alias = "upcomingWeight")]
    pub upcoming_weight: u16,
}
impl Frame {
    pub fn row(&self, delta: i32) -> Option<&Line> {
        self.lines
            .get(usize::try_from(self.offset.checked_add(delta)?).ok()?)
    }
}

impl Frame {
    pub fn needs_mask(&self, frame: &Self) -> bool {
        self.words != frame.words
            || self.lines != frame.lines
            || self.active != frame.active
            || self.offset != frame.offset
            || self.title != frame.title
            || self.artist != frame.artist
            || self.weight != frame.weight
            || self.subtitle_weight != frame.subtitle_weight
            || self.upcoming_weight != frame.upcoming_weight
            || self.scale != frame.scale
    }
}
mod embedded;

#[test]
fn reads_renderer_font_weights() {
    let mut json: serde_json::Value =
        serde_json::from_slice(include_bytes!("../demo.json")).unwrap();
    json["subtitleWeight"] = 500.into();
    json["upcomingWeight"] = 400.into();
    let frame: Frame = serde_json::from_value(json).unwrap();
    assert_eq!((frame.subtitle_weight, frame.upcoming_weight), (500, 400));
}
