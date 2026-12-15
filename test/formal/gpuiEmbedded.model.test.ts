import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import { expect, it } from 'vitest';
import { explore } from './explorer';

const load = createRequire(import.meta.url);
const { createEmbedded } = load('../../native/gpui/embedded.cjs');
const workerCode = compileFunction(readFileSync('native/gpui/worker.cjs', 'utf8'), ['require', '__dirname']);
const preloadCode = compileFunction(readFileSync('electron/preload.cjs', 'utf8'),
    ['require', 'process', 'document', 'setTimeout', 'clearTimeout', 'crypto']);

type Frame = { lines: unknown[]; newScene: boolean; playing: boolean; token?: string };
type Api = {
    sendNativeLyrics: (frame: Frame) => void;
    onNativeLyricsActive: (listener: (active: boolean) => void) => void;
};

// Execute the real worker, bridge and preload with deterministic GPU and IPC endpoints.
function setup() {
    const state = { active: false, stopped: false, error: false, generation: 0, draws: 0 };
    let deadline: (() => void) | undefined;
    let api!: Api;
    let receive!: (data: unknown, token: string, serial: number) => Promise<void>;
    const leases = new Set<number>();
    const queue: Array<{ deliver: () => Promise<void>; token: string; serial: number }> = [];
    const ipc = new EventEmitter();
    const channel = new EventEmitter();
    const port = Object.assign(new EventEmitter(), {
        postMessage: (msg: unknown) => { channel.emit('message', msg); },
        close: () => { channel.emit('exit'); },
    });
    const worker = Object.assign(channel, {
        postMessage: (msg: unknown) => { port.emit('message', msg); },
    });
    const lib = { func: (signature: string) => (slot: number) => {
        if (signature.includes('folia_release')) {
            if (!leases.delete(slot)) state.error = true;
            return;
        }
        if (leases.has(slot) || state.stopped) state.error = true;
        leases.add(slot);
        return BigInt(slot + 1);
    } };
    workerCode((name: string) => {
        if (name === 'node:worker_threads') return { parentPort: port };
        if (name === 'koffi') return { load: () => lib };
        return load(name);
    }, '.');
    const textures = {
        setSharedTextureReceiver: (callback: typeof receive) => { receive = callback; },
        importSharedTexture: ({ allReferencesReleased }: { allReferencesReleased: () => void }) => ({
            getVideoFrame: () => ({ close() {} }), release() {}, allReferencesReleased,
        }),
        sendSharedTexture: ({ importedSharedTexture }: { importedSharedTexture: { allReferencesReleased: () => void } },
            token: string, serial: number) => {
            queue.push({ token, serial, deliver: async () => {
                await receive({ importedSharedTexture }, token, serial);
                importedSharedTexture.allReferencesReleased();
            } });
        },
    };
    const bridge = createEmbedded((active: boolean, stopped: boolean) => {
        ipc.emit('gpui-lyrics-active', null, active, stopped);
    }, () => ({}), textures, () => worker);
    const electron = {
        sharedTexture: textures,
        contextBridge: { exposeInMainWorld: (_: string, value: Api) => { api = value; } },
        ipcRenderer: Object.assign(ipc, { send: (_: string, frame: Frame) => bridge.send(frame) }),
    };
    const ctx = { isContextLost: () => false, drawImage: () => { state.draws++; } };
    preloadCode(() => electron, { platform: 'darwin', env: { FOLIA_GPUI: 'surface' } },
        { addEventListener() {}, querySelector: () => ({ getContext: () => ctx }) },
        (fn: () => void) => { deadline = fn; return 1; }, () => { deadline = undefined; },
        { randomUUID: () => String(++state.generation) });
    api.onNativeLyricsActive(active => { state.active = active; });
    let last = 0;
    let pending = false;
    async function deliver(index: number) {
        const [item] = queue.splice(index, 1);
        if (!item) return;
        const expected = !state.stopped && item.token === String(state.generation) && item.serial > last;
        const before = state.draws;
        pending = false;
        await item.deliver();
        if ((before !== state.draws) !== expected) state.error = true;
        if (expected) last = item.serial;
    }
    return {
        state, queue, leases, deliver,
        send: (newScene = true, playing = true) => {
            if (!state.stopped) pending = leases.size === 3;
            api.sendNativeLyrics({ lines: [{}], newScene, playing });
        },
        observe: () => ({
            active: state.active, stopped: state.stopped, error: state.error,
            pending, armed: Boolean(deadline), leases: [...leases],
            queue: queue.map(item => ({
                current: item.token === String(state.generation), fresh: item.serial > last,
            })),
        }),
        timeout: () => {
            const action = deadline;
            deadline = undefined;
            action?.();
        },
        stop: () => { state.stopped = true; bridge.stop(); },
    };
}

it('drops stale scenes, bounds leases and drains after stopping', async () => {
    const result = await explore({
        name: 'gpuiEmbedded', setup,
        actions: () => [
            { label: 'scene', run: s => s.send() },
            { label: 'tick', run: s => s.send(false) },
            { label: 'pause', run: s => s.send(false, false) },
            { label: 'first', run: s => s.deliver(0) },
            { label: 'last', run: s => s.deliver(-1) },
            { label: 'timeout', run: s => s.timeout() },
            { label: 'stop', run: s => s.stop() },
        ],
        observe: s => s.observe(),
        invariants: {
            safe: s => s.error || s.leases.length > 3 || (s.stopped && s.active) ? 'unsafe handoff' : null,
        },
        eventually: {
            idle: {
                drive: async s => { s.stop(); while (s.queue.length) await s.deliver(0); },
                holds: s => s.leases.length || s.active ? 'retained after stop' : null,
            },
        },
        maxDepth: 30,
    });
    expect(result.exhausted).toBe(true);
});

it('falls back when the last paused seek never receives a texture', async () => {
    const s = setup();
    s.send();
    await s.deliver(0);
    expect(s.state.active).toBe(true);
    s.send(false);
    s.send(false, false);
    await s.deliver(0);
    s.timeout();
    expect(s.state.active).toBe(false);
});
