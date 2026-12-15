import { test } from 'vitest';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createEmbedded } = createRequire(import.meta.url)('../../native/gpui/embedded.cjs');

function setup() {
    const messages: unknown[] = [];
    const states: unknown[] = [];
    const imports: Array<{ allReferencesReleased: () => void }> = [];
    const sent: unknown[] = [];
    const worker = Object.assign(new EventEmitter(), { postMessage: (message: unknown) => messages.push(message) });
    const textures = {
        importSharedTexture(options: typeof imports[number]) {
            imports.push(options);
            return { release() { sent.push('release'); } };
        },
        async sendSharedTexture(_: unknown, token: string, serial: number) { sent.push([token, serial]); },
    };
    const bridge = createEmbedded((...args: boolean[]) => states.push(args), () => ({}), textures, () => worker);
    const emit = (token: string, slot: number) => worker.emit('message', { token, slot, address: 123n, serial: 4 });
    return { messages, states, imports, sent, worker, textures, bridge, emit };
}

test('holds the surface until all references release and ignores stale frames', async () => {
    const { bridge, messages, imports, sent, emit } = setup();
    bridge.send({ lines: [{}], token: 'a' });
    emit('a', 0);
    await Promise.resolve();
    assert.deepEqual(sent, [['a', 4], 'release']);
    assert.equal(messages.length, 1);
    bridge.send({ lines: [] });
    emit('a', 1);
    assert.deepEqual(messages.at(-1), { slot: 1 });
    imports[0].allReferencesReleased();
    assert.deepEqual(messages.at(-1), { slot: 0 });
    assert.equal(imports.length, 1);
});

test('releases late frames and reports terminal failure once', () => {
    const { bridge, messages, states, worker, emit } = setup();
    bridge.send({ lines: [{}], token: 'a' });
    worker.emit('exit', 1);
    bridge.stop();
    emit('a', 2);
    bridge.send({ lines: [{}], token: 'b' });
    assert.deepEqual(messages.slice(1), [{ stop: true }, { slot: 2 }]);
    assert.deepEqual(states, [[false, true]]);
});
