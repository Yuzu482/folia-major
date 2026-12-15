const { Worker } = require('node:worker_threads');
const path = require('node:path');

function createEmbedded(report, getTarget, textures, launch = () => new Worker(path.join(__dirname, 'worker.cjs'))) {
    let worker;
    let stopped = false;
    let current;
    function stop() {
        if (stopped) return;
        stopped = true;
        worker?.postMessage({ stop: true });
        report(false, true);
    }
    function fail(error) {
        if (!stopped) console.warn('[GPUI] Embedded renderer unavailable', error ?? '');
        stop();
    }
    async function transfer({ address, slot, token, serial, failed }) {
        if (failed) return fail();
        const release = () => worker.postMessage({ slot });
        let importedSharedTexture;
        try {
            const frame = getTarget();
            if (stopped || !frame || token !== current) return release();
            const ioSurface = Buffer.alloc(8);
            ioSurface.writeBigUInt64LE(BigInt(address));
            importedSharedTexture = textures.importSharedTexture({
                textureInfo: { codedSize: { width: 1200, height: 800 }, pixelFormat: 'bgra', handle: { ioSurface } },
                allReferencesReleased: release,
            });
            await textures.sendSharedTexture({ frame, importedSharedTexture }, token, serial);
        } catch (error) {
            if (!importedSharedTexture) release();
            fail(error);
        } finally {
            importedSharedTexture?.release();
        }
    }
    function send(frame) {
        if (stopped || !Array.isArray(frame?.lines)) return;
        current = frame.token;
        try {
            if (!worker) {
                if (!frame.lines.length) return;
                worker = launch();
                worker.on('message', transfer);
                worker.once('error', fail);
                worker.once('exit', stop);
            }
            worker.postMessage({ frame, token: current });
        } catch (error) {
            fail(error);
        }
    }
    return { send, stop };
}
module.exports = { createEmbedded };
