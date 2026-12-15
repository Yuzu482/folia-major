import type { ClassicFrame, createClassicMask } from './classicMask';

const interval = 1000 / 60;

// Keep the phase on 120 Hz screens and drop missed ticks instead of catching up.
export function nextDraw(now: number, due: number) {
    if (now + 1 < due) return null;
    return now - due >= interval ? now + interval : due + interval;
}

export function createCachedLyrics(
    request: (frame: ClassicFrame) => Promise<Uint8Array | null>,
    renderer: ReturnType<typeof createClassicMask>,
    report: (active: boolean) => void,
    held: () => boolean,
    onStop: () => void,
) {
    let latest: ClassicFrame | undefined;
    let received = 0;
    let deadline: number | undefined;
    let animation: number | undefined;
    let due = 0;
    let layout = 0;
    let uploaded = -1;
    let busy = false;
    let stopped = false;
    let active = false;
    let deferred = false;
    const valid = (revision: number) => !stopped && layout === revision;
    const ready = (value: boolean) => {
        if (value === active) return;
        active = value;
        report(value);
    };
    const cancel = () => {
        if (animation !== undefined) cancelAnimationFrame(animation);
        animation = undefined;
        clearTimeout(deadline);
        deadline = undefined;
    };
    const stop = () => {
        if (stopped) return;
        stopped = true;
        cancel();
        ready(false);
        onStop();
        renderer.dispose();
    };
    const schedule = () => {
        if (animation === undefined && !stopped) animation = requestAnimationFrame(draw);
    };
    function draw(now: number) {
        animation = undefined;
        if (!latest || stopped || uploaded !== layout) return;
        deferred = held();
        if (deferred) return;
        const next = nextDraw(now, due);
        if (next === null) return schedule();
        due = next;
        const elapsed = Math.max(0, now - received);
        renderer.draw(latest, latest.time + (latest.playing ? Math.min(80, elapsed) / 1000 : 0));
        ready(true);
        if (latest.playing && elapsed < 100) schedule();
    }
    async function load() {
        if (busy || stopped || !latest) return;
        const revision = layout;
        busy = true;
        clearTimeout(deadline);
        deadline = window.setTimeout(stop, 500);
        try {
            const bytes = await request(latest);
            if (!valid(revision)) return;
            if (!bytes) throw new Error('Missing native glyph mask');
            renderer.upload(bytes);
            uploaded = revision;
            clearTimeout(deadline);
            deadline = undefined;
            schedule();
        } catch (error) {
            if (valid(revision)) {
                console.warn('[GPUI] Glyph layout failed', error);
                stop();
            }
        } finally {
            busy = false;
            if (revision !== layout) void load();
        }
    }
    return {
        stop,
        resume() {
            if (deferred && uploaded === layout) schedule();
        },
        send: (frame: ClassicFrame) => {
            if (stopped) return;
            if (!frame.lines.length) {
                latest = undefined;
                layout++;
                cancel();
                ready(false);
                return;
            }
            const changed = !latest || frame.newScene || frame.scale !== latest.scale;
            latest = frame;
            received = performance.now();
            if (changed) {
                layout++;
                if (busy) deadline ??= window.setTimeout(stop, 500);
                void load();
            } else if (uploaded === layout) schedule();
        },
    };
}
