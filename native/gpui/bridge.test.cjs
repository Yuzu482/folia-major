const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createBridge } = require('./bridge.cjs');

// Exercise the pipe protocol independently of a running audio session.
test('latest snapshot wins under backpressure and closing restores the renderer', () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    const writes = [];
    child.stdin.write = (line) => { writes.push(JSON.parse(line)); return false; };
    const active = [];
    const bridge = createBridge(value => active.push(value), () => child);
    for (const position of [0, 1, 2]) {
        bridge.send({ lines: [{}], position });
    }
    child.stdin.emit('drain');
    assert.deepEqual(writes.map(frame => frame.position), [0, 2]);
    child.stdout.write('1');
    child.emit('exit');
    child.stdout.write('1');
    assert.deepEqual(active, [true, false]);
    assert.ok(child.stdin.writableEnded);
});

test('failed launch leaves web rendering enabled', () => {
    const active = [];
    const bridge = createBridge(value => active.push(value), () => { throw new Error(); });
    bridge.send({ lines: [{}] });
    assert.deepEqual(active, [false]);
});
