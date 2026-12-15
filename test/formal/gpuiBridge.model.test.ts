import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { expect, it } from 'vitest';
import { explore } from './explorer';

// Interleave lyric changes, pipe drains, acknowledgements and shutdown on the actual bridge.
const { createBridge } = createRequire(import.meta.url)('../../native/gpui/bridge.cjs');
const setup = () => {
    const stdin = Object.assign(new EventEmitter(), {
        end: () => {},
        write: (message: string) => {
            state.sent = (JSON.parse(message) as { anchor: number }).anchor;
            state.late ||= state.stopped;
            return false;
        },
    });
    const child = Object.assign(new EventEmitter(), { stdin, stdout: new EventEmitter() });
    const state = { sent: -1, latest: -1, stopped: false, active: false, late: false };
    const bridge = createBridge((active: boolean) => { state.active = active; }, () => child);
    return { state, bridge, child };
};

it('delivers the last visible row and never reactivates after shutdown', async () => {
    const result = await explore({
        name: 'gpuiBridge',
        setup,
        actions: () => [
            ...[0, 1].map(anchor => ({
                label: String(anchor),
                run: ({ bridge, state }: ReturnType<typeof setup>) => {
                    state.latest = anchor;
                    bridge.send({ anchor, lines: [{}] });
                },
            })),
            { label: 'drain', run: ({ child }) => { child.stdin.emit('drain'); } },
            { label: 'ready', run: ({ child }) => { child.stdout.emit('data', Buffer.from('1')); } },
            { label: 'stop', run: ({ state, bridge }) => { state.stopped = true; bridge.stop(); } },
        ],
        observe: ({ state, child }) => ({ ...state, draining: child.stdin.listenerCount('drain') }),
        invariants: {
            closed: s => s.late || (s.stopped && s.active) ? 'late write or activation' : null,
            bounded: s => s.draining > 1 ? 'multiple drain listeners' : null,
        },
        eventually: {
            delivered: {
                drive: ({ child }) => { child.stdin.emit('drain'); child.stdin.emit('drain'); },
                holds: s => s.draining || (!s.stopped && s.sent !== s.latest) ? 'stale frame' : null,
            },
        },
        maxDepth: 12,
    });
    expect(result.exhausted).toBe(true);
});
