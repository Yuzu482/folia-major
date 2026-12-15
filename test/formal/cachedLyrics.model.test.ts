import { expect, it, vi } from 'vitest';
import { createCachedLyrics } from '@/components/app/presentation/cachedLyrics';
import type { ClassicFrame } from '@/components/app/presentation/classicMask';
import { explore } from './explorer';

// Exercise the real cache with controlled frame, timeout and rasterization completions.
function setup() {
    let active = false, closed = false, error = false, held = false;
    let current = 0, requested = 0, uploaded = 0, shown = 0;
    let finish: (() => void) | undefined;
    let timers = 0;
    let deadline: (() => void) | undefined;
    let draw: FrameRequestCallback | undefined;
    let time = 0;
    const timer = (callback: () => void) => {
        if (deadline) error = true;
        timers++;
        deadline = callback;
        return 1;
    };
    vi.stubGlobal('window', { setTimeout: timer });
    vi.stubGlobal('clearTimeout', () => { deadline = undefined; });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        if (draw) error = true;
        draw = callback;
        return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => { draw = undefined; });
    const cache = createCachedLyrics(
        () => new Promise(resolve => {
            if (finish || closed) error = true;
            requested = current;
            finish = () => resolve(Uint8Array.of(requested));
        }),
        {
            upload(bytes) {
                if (closed || bytes[0] !== current) error = true;
                uploaded = bytes[0];
            },
            draw() {
                if (held || closed || !current || uploaded !== current) error = true;
                shown = uploaded;
            },
            dispose() { closed = true; },
        },
        value => { active = value; },
        () => held,
        () => { closed = true; },
    );
    let id = 0;
    function send(change: boolean) {
        if (change || !current) current = ++id;
        cache.send({ lines: [{}], newScene: change, playing: false, scale: 1, time: 0 } as ClassicFrame);
    }
    async function complete() {
        const done = finish;
        finish = undefined;
        done?.();
        await Promise.resolve();
    }
    function paint() {
        const callback = draw;
        draw = undefined;
        time += 20;
        callback?.(time);
    }
    return {
        timerCount: () => timers, send, complete, paint, resume: cache.resume,
        hold: () => { held = !held; },
        clear: () => { current = 0; cache.send({ lines: [] } as unknown as ClassicFrame); },
        stop: cache.stop,
        timeout: () => { deadline?.(); },
        observe: () => ({
            active, closed, error, held, visible: !!current, pending: !!finish, fresh: !!finish && requested === current,
            ready: !!current && uploaded === current, shown: !!current && shown === current,
            armed: !!deadline, scheduled: !!draw,
        }),
    };
}

it('coalesces layout requests and never draws a stale mask after a seek or shutdown', async () => {
    const result = await explore({
        name: 'cachedLyrics', setup, teardown: () => { vi.unstubAllGlobals(); },
        actions: () => [
            { label: 'replace', run: s => s.send(true) },
            { label: 'tick', run: s => s.send(false) },
            { label: 'empty', run: s => s.clear() },
            { label: 'hold', run: s => s.hold() },
            { label: 'mask', run: s => s.complete() },
            { label: 'paint', run: s => s.paint() },
            { label: 'timeout', run: s => s.timeout() },
            { label: 'stop', run: s => s.stop() },
        ],
        observe: s => s.observe(),
        invariants: {
            safe: s => s.error || (s.closed && (s.active || s.scheduled || s.armed)) || (!s.visible && s.active)
                ? 'stale frame or leaked work' : null,
        },
        eventually: {
            latest: {
                drive: async s => {
                    if (s.observe().held) s.hold();
                    if (!s.observe().visible) s.send(false);
                    else s.resume();
                    await s.complete();
                    await s.complete();
                    s.paint();
                },
                holds: s => !s.closed && (!s.active || !s.shown || s.pending || s.armed) ? 'last layout did not settle' : null,
            },
        },
        maxDepth: 24,
    });
    expect(result.exhausted).toBe(true);
});

it('gives a queued seek its own timeout when rasterization starts', async () => {
    try {
        const cache = setup();
        cache.send(true);
        cache.send(true);
        expect(cache.timerCount()).toBe(1);
        await cache.complete();
        expect(cache.timerCount()).toBe(2);
        await cache.complete();
        cache.paint();
        expect(cache.observe()).toMatchObject({ shown: true, armed: false, closed: false });
    } finally {
        vi.unstubAllGlobals();
    }
});
