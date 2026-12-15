use core_foundation::{
    base::{CFType, TCFType},
    boolean::CFBoolean,
    dictionary::CFDictionary,
    number::CFNumber,
    string::CFString,
};
use core_video::{
    metal_texture::{CVMetalTextureGetTexture, CVMetalTextureKeys},
    metal_texture_cache::CVMetalTextureCache,
    pixel_buffer::{
        CVPixelBuffer, CVPixelBufferKeys as Key,
        kCVPixelFormatType_420YpCbCr8BiPlanarFullRange as FORMAT,
    },
    pixel_buffer_pool::CVPixelBufferPool,
};
use metal::{foreign_types::ForeignTypeRef, *};

// Render into a CoreVideo surface, avoiding GPU readback and PNG encoding.
pub struct Aurora {
    mask: Option<Buffer>,
    embedded: bool,
    queue: CommandQueue,
    pipeline: ComputePipelineState,
    pool: CVPixelBufferPool,
    cache: CVMetalTextureCache,
}
impl Aurora {
    pub fn new(embedded: bool) -> Option<Self> {
        let device = Device::system_default()?;
        let lib = device
            .new_library_with_source(include_str!("aurora.metal"), &CompileOptions::new())
            .map_err(|e| eprintln!("[GPUI] {e}"))
            .ok()?;
        let pipeline = device
            .new_compute_pipeline_state_with_function(
                &*lib
                    .get_function(if embedded { "embedded" } else { "aurora" }, None)
                    .ok()?,
            )
            .ok()?;
        let attrs = CFDictionary::from_CFType_pairs(&[
            (CFString::from(Key::Width), CFNumber::from(1200).as_CFType()),
            (Key::Height.into(), CFNumber::from(800).as_CFType()),
            (
                Key::PixelFormatType.into(),
                CFNumber::from(if embedded {
                    core_video::pixel_buffer::kCVPixelFormatType_32BGRA
                } else {
                    FORMAT
                } as i32)
                .as_CFType(),
            ),
            (
                Key::IOSurfaceProperties.into(),
                CFDictionary::<CFString, CFType>::from_CFType_pairs(&[]).as_CFType(),
            ),
            (
                Key::MetalCompatibility.into(),
                CFBoolean::true_value().as_CFType(),
            ),
        ]);
        let pool = CVPixelBufferPool::new(None, Some(&attrs)).ok()?;
        let queue = device.new_command_queue();
        let cache = CVMetalTextureCache::new(None, device, None).ok()?;
        Some(Self {
            mask: None,
            embedded,
            queue,
            pipeline,
            pool,
            cache,
        })
    }
    pub fn update(&mut self, f: &super::Frame) {
        let bytes = super::classic::mask(f);
        self.mask = Some(self.queue.device().new_buffer_with_data(
            bytes.as_ptr().cast(),
            bytes.len() as u64,
            MTLResourceOptions::StorageModeShared,
        ));
    }
    pub fn draw(&self, f: &super::Frame, time: f64) -> Option<CVPixelBuffer> {
        let mask = self.mask.as_ref()?;
        let [bass, vocal, beat] = f.energy;
        let params = [if f.motion { time as f32 } else { 0. }, bass, vocal, beat];
        let mut poses = [[0f32, 1., 0., 1.]; 241];
        let fade = if f.playing {
            f.words
                .first()
                .map_or(1., |w| ((time - w.start_time) / 0.18).clamp(0., 1.) as f32)
        } else {
            1.
        };
        for (i, w) in f
            .words
            .iter()
            .take(if f.motion { 240 } else { 0 })
            .enumerate()
        {
            let progress = ((time - w.start_time) / (w.end_time - w.start_time).max(0.001))
                .clamp(0., 1.) as f32;
            let pulse = (progress * std::f32::consts::PI).sin().max(0.);
            let seed = (f.anchor as f32 + i as f32 + 2.).sin() * 10000.;
            let lift =
                (seed.rem_euclid(1.) - 0.5) * 9. + 3. * (time as f32 + seed).sin() + pulse * 7.;
            poses[i + 1] = [
                lift,
                if time >= w.start_time { 1. } else { 0. },
                pulse,
                0.55 + 0.45 * fade,
            ];
        }
        let mut bars = [0f32; 25];
        for (d, s) in bars.iter_mut().zip(&f.bars) {
            *d = f32::from(*s) / 255.;
        }
        bars[24] = if self.embedded && f.aspect > 0. {
            (f.aspect / 1.5).clamp(0.1, 10.)
        } else {
            1.
        };
        let image = self.pool.create_pixel_buffer().ok()?;
        let usage = MTLTextureUsage::ShaderWrite | MTLTextureUsage::ShaderRead;
        let opts = CFDictionary::from_CFType_pairs(&[(
            CVMetalTextureKeys::Usage.into(),
            CFNumber::from(usage.bits() as i32).as_CFType(),
        )]);
        let cmd = self.queue.new_command_buffer();
        let encoder = cmd.new_compute_command_encoder();
        encoder.set_compute_pipeline_state(&self.pipeline);
        let mut planes = Vec::with_capacity(2);
        let formats: &[MTLPixelFormat] = if self.embedded {
            &[MTLPixelFormat::BGRA8Unorm]
        } else {
            &[MTLPixelFormat::R8Unorm, MTLPixelFormat::RG8Unorm]
        };
        for (i, &format) in formats.iter().enumerate() {
            let plane = self
                .cache
                .create_texture_from_image(
                    image.as_concrete_TypeRef(),
                    Some(&opts),
                    format,
                    1200 >> i,
                    800 >> i,
                    i,
                )
                .ok()?;
            // Get-rule pointer is borrowed from the plane, kept alive through command completion.
            let ptr = unsafe { CVMetalTextureGetTexture(plane.as_concrete_TypeRef()) };
            if ptr.is_null() {
                return None;
            }
            encoder.set_texture(i as u64, Some(unsafe { TextureRef::from_ptr(ptr.cast()) }));
            planes.push(plane);
        }
        encoder.set_bytes(0, 16, params.as_ptr().cast());
        encoder.set_buffer(1, Some(mask), 0);
        encoder.set_bytes(
            2,
            std::mem::size_of_val(&poses) as u64,
            poses.as_ptr().cast(),
        );
        encoder.set_bytes(3, 100, bars.as_ptr().cast());
        encoder.dispatch_thread_groups(
            if self.embedded {
                MTLSize::new(150, 100, 1)
            } else {
                MTLSize::new(75, 50, 1)
            },
            MTLSize::new(8, 8, 1),
        );
        encoder.end_encoding();
        cmd.commit();
        cmd.wait_until_completed();
        (cmd.status() == MTLCommandBufferStatus::Completed).then_some(image)
    }
}
#[test]
fn metal_surface() {
    let mut shader = Aurora::new(false).unwrap();
    let f: super::Frame = serde_json::from_str(include_str!("../demo.json")).unwrap();
    shader.update(&f);
    assert!(shader.draw(&f, 1.).is_some());
}
