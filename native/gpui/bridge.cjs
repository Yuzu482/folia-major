const { spawn } = require('node:child_process');
const path = require('node:path');

// Transfer only the visible rows. Keep the latest update when the pipe fills.
function createBridge(report, launch = spawn) {
    let child;
    let stopped = false;
    let pending;
    let blocked = false;
    function stop() {
        if (stopped) return;
        stopped = true;
        report(false, true);
        pending = undefined;
        child?.stdin?.end();
    }
    function fail() {
        if (!stopped) console.warn('[GPUI] Native lyrics unavailable');
        stop();
    }
    function send(frame) {
        if (stopped) return;
        if (blocked) {
            pending = frame;
            return;
        }
        try {
            if (!frame || (!child && !frame.lines.length)) return;
            if (!child) {
                child = launch(path.join(__dirname, 'target/debug/folia-gpui'), ['--stdin'], {
                    stdio: ['pipe', 'pipe', 'inherit'],
                });
                child.stdout.on('data', (bytes) => {
                    if (!stopped) report(bytes[bytes.length - 1] === 49);
                });
                child.stdout.on('error', fail);
                child.once('error', fail);
                child.once('exit', stop);
                child.stdin.on('error', fail);
            }
            blocked = !child.stdin.write(JSON.stringify(frame) + '\n');
            if (blocked) {
                child.stdin.once('drain', () => {
                    blocked = false;
                    const latest = pending;
                    pending = undefined;
                    if (latest) send(latest);
                });
            }
        } catch {
            fail();
        }
    }
    return { send, stop };
}

module.exports = { createBridge };
