// Koffi calls stay on this worker. A slot is reused only after Chromium has
// released the texture in every process. No pixels go through the message port.
const { parentPort } = require('node:worker_threads');
const path = require('node:path');
const lib = require('koffi').load(path.join(__dirname, 'target/debug/libfolia_gpui.dylib'));
const draw = lib.func('uint64_t folia_draw(uint32_t, const uint8_t *, size_t, double)');
const release = lib.func('void folia_release(uint32_t)');
const free = new Set([0, 1, 2]);
let pending;
let latest;
let closing = false;
let serial = 0;

function render() {
    if (closing || !latest || !free.size) return;
    const elapsed = (performance.now() - latest.at) / 1000;
    if (!pending) return;
    const slot = free.values().next().value;
    const address = draw(slot, pending, pending.length, elapsed);
    if (!address) {
        closing = true;
        parentPort.postMessage({ failed: true });
        return;
    }
    free.delete(slot);
    pending = undefined;
    parentPort.postMessage({ address, slot, token: latest.token, serial: ++serial });
}

parentPort.on('message', ({ frame, token, slot, stop }) => {
    if (stop) {
        closing = true;
    } else if (slot !== undefined) {
        const blocked = !free.size;
        release(slot);
        free.add(slot);
        if (blocked) render();
    } else {
        latest = frame.lines.length ? { token, at: performance.now() } : undefined;
        pending = latest && Buffer.from(JSON.stringify(frame));
        render();
    }
    if (closing && free.size === 3) parentPort.close();
});
