const path = require('node:path');
let rasterize;

// Core Text runs on a Koffi worker. Only a layout change crosses the bridge.
async function renderMask(frame) {
    const json = Buffer.from(JSON.stringify(frame));
    if (json.length > 4 * 1024 * 1024) return null;
    if (!rasterize) {
        const lib = require('koffi').load(path.join(__dirname, 'target/debug/libfolia_gpui.dylib'));
        rasterize = lib.func('bool folia_mask(const uint8_t *, size_t, _Out_ uint8_t *, size_t)');
    }
    const mask = Buffer.alloc(1200 * 800 * 2);
    return new Promise((resolve, reject) => {
        rasterize.async(json, json.length, mask, mask.length, (error, ok) => {
            if (error) reject(error);
            else resolve(ok ? mask : null);
        });
    });
}
module.exports = { renderMask };
