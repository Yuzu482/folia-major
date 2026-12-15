// One compositor per Node worker. Keep each pixel buffer leased until Chromium's
// last consumer releases the corresponding IOSurface, even across song changes.
use super::{Frame, aurora::Aurora};
use core_foundation::base::TCFType;
use core_video::pixel_buffer::CVPixelBuffer;
use std::{cell::RefCell, ffi::c_void};

#[link(name = "CoreVideo", kind = "framework")]
unsafe extern "C" {
    fn CVPixelBufferGetIOSurface(image: *const c_void) -> *mut c_void;
}

#[derive(Default)]
struct Compositor {
    shader: Option<Aurora>,
    frame: Option<Frame>,
    leases: [Option<CVPixelBuffer>; 3],
}
thread_local! {
    static STATE: RefCell<Compositor> = RefCell::default();
}

impl Compositor {
    fn render(&mut self, slot: usize, json: &[u8], elapsed: f64) -> Option<usize> {
        let lease = self.leases.get_mut(slot)?;
        if lease.is_some() {
            return None;
        }
        if self.shader.is_none() {
            self.shader = Aurora::new(true);
        }
        let shader = self.shader.as_mut()?;
        if !json.is_empty() {
            let next: Frame = serde_json::from_slice(json).ok()?;
            if next.lines.is_empty() {
                return None;
            }
            if self
                .frame
                .as_ref()
                .is_none_or(|last| last.needs_mask(&next))
            {
                shader.update(&next);
            }
            self.frame = Some(next);
        }
        let f = self.frame.as_ref()?;
        let image = shader.draw(
            f,
            f.time
                + if f.playing {
                    elapsed.clamp(0., 0.08)
                } else {
                    0.
                },
        )?;
        // The surface is borrowed from the pixel buffer stored in this slot.
        let ptr = unsafe { CVPixelBufferGetIOSurface(image.as_concrete_TypeRef().cast()) };
        if ptr.is_null() {
            return None;
        }
        *lease = Some(image);
        Some(ptr as usize)
    }
}

/// # Safety
/// The worker supplies a live UTF-8 buffer of len bytes for the duration of this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn folia_draw(slot: u32, data: *const u8, len: usize, elapsed: f64) -> u64 {
    if data.is_null() || len > 4 * 1024 * 1024 {
        return 0;
    }
    std::panic::catch_unwind(|| {
        objc::rc::autoreleasepool(|| {
            let json = unsafe { std::slice::from_raw_parts(data, len) };
            STATE
                .with_borrow_mut(|s| s.render(slot as usize, json, elapsed))
                .unwrap_or_default() as u64
        })
    })
    .unwrap_or_default()
}

#[unsafe(no_mangle)]
pub extern "C" fn folia_release(slot: u32) {
    STATE.with_borrow_mut(|s| {
        if let Some(lease) = s.leases.get_mut(slot as usize) {
            *lease = None;
        }
    });
}

#[test]
fn leased_surfaces_are_distinct_and_not_recycled_until_released() {
    let demo = include_bytes!("../demo.json");
    let draw = |slot| unsafe { folia_draw(slot, demo.as_ptr(), demo.len(), 0.) };
    let first = draw(0);
    assert_ne!(first, 0);
    assert_eq!(draw(0), 0);
    let second = draw(1);
    assert_ne!(second, 0);
    assert_ne!(first, second);
    assert_eq!(draw(3), 0);
    folia_release(0);
    assert_ne!(draw(0), 0);
    folia_release(0);
    folia_release(1);
}

/// Rasterize coverage and word IDs once, without creating a presentation surface.
///
/// # Safety
/// Both buffers must remain live and disjoint for the call. The caller supplies
/// len readable JSON bytes and exactly 1200 * 800 * 2 writable output bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn folia_mask(
    data: *const u8,
    len: usize,
    out: *mut u8,
    capacity: usize,
) -> bool {
    if data.is_null() || out.is_null() || len > 4 * 1024 * 1024 || capacity != 1200 * 800 * 2 {
        return false;
    }
    std::panic::catch_unwind(|| {
        objc::rc::autoreleasepool(|| {
            let json = unsafe { std::slice::from_raw_parts(data, len) };
            let Ok(frame) = serde_json::from_slice::<Frame>(json) else {
                return false;
            };
            if frame.lines.is_empty() {
                return false;
            }
            let bytes = super::classic::mask(&frame);
            if bytes.len() != capacity {
                return false;
            }
            unsafe {
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), out, capacity);
            }
            true
        })
    })
    .unwrap_or(false)
}

#[test]
fn exported_mask_matches_the_metal_source() {
    let demo = include_bytes!("../demo.json");
    let mut out = vec![0u8; 1200 * 800 * 2];
    let mut render =
        |size| unsafe { folia_mask(demo.as_ptr(), demo.len(), out.as_mut_ptr(), size) };
    assert!(!render(1));
    assert!(render(1200 * 800 * 2));
    let frame = serde_json::from_slice(demo).unwrap();
    assert!(out == super::classic::mask(&frame));
}
