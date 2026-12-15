import fragment from './classicMask.frag?raw';
import type { createNativeLyricsProjector } from './nativeLyrics';

export type ClassicFrame = NonNullable<ReturnType<ReturnType<typeof createNativeLyricsProjector>>> & {
    time: number; playing: boolean; motion: boolean; aspect: number; scale: number;
    energy: number[]; bars: number[]; newScene: boolean;
    weight: number; subtitleWeight: number; upcomingWeight: number;
};

export function wordPulse(time: number, start: number, end: number) {
    if (time <= start || time >= end) return 0;
    return Math.sin(Math.PI * (time - start) / Math.max(0.001, end - start));
}

const vertex = `#version 300 es
void main() {
    vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(corner * 2. - 1., 0., 1.);
}`;

export function createClassicMask(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const program = gl.createProgram();
    const texture = gl.createTexture();
    const dispose = () => {
        gl.useProgram(null);
        gl.deleteProgram(program);
        gl.deleteTexture(texture);
    };
    try {
        for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
            const shader = gl.createShader(kind);
            if (!shader) throw new Error('Shader unavailable');
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            gl.deleteShader(shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Link failed');
        gl.useProgram(program);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8UI, 1200, 800);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    } catch (error) {
        dispose();
        throw error;
    }

    const clock = gl.getUniformLocation(program, 'clockEnergy');
    const aspect = gl.getUniformLocation(program, 'aspect');
    const words = gl.getUniformLocation(program, 'poses[0]');
    const bands = gl.getUniformLocation(program, 'bars[0]');
    const poses = new Float32Array(241 * 4);
    const bars = new Float32Array(24);
    const clamp = (x: number) => Math.min(1, Math.max(0, x));
    poses.set([0, 1, 0, 1]);
    return {
        dispose,
        upload(bytes: Uint8Array) {
            if (bytes.byteLength !== 1200 * 800 * 2) throw new Error('Invalid Core Text mask');
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1200, 800, gl.RG_INTEGER, gl.UNSIGNED_BYTE, bytes);
            if (gl.getError() !== gl.NO_ERROR) throw new Error('Glyph texture upload failed');
        },
        draw(frame: ClassicFrame, time: number) {
            const fade = frame.playing && frame.words.length ? clamp((time - frame.words[0].startTime) / 0.18) : 1;
            for (let i = 0; i < frame.words.length; i++) {
                const { startTime, endTime } = frame.words[i];
                const pulse = wordPulse(time, startTime, endTime);
                const seed = Math.fround(Math.fround(Math.sin(frame.anchor + i + 2)) * 10000);
                const k = (i + 1) * 4;
                poses[k] = frame.motion ? (seed - Math.floor(seed) - 0.5) * 9 + 3 * Math.sin(time + seed) + pulse * 7 : 0;
                poses[k + 1] = !frame.motion || time >= startTime ? 1 : 0;
                poses[k + 2] = frame.motion ? pulse : 0;
                poses[k + 3] = 0.55 + 0.45 * fade;
            }
            for (let i = 0; i < bars.length; i++) bars[i] = (frame.bars[i] ?? 0) / 255;
            gl.uniform4f(clock, frame.motion ? time : 0, frame.energy[0], frame.energy[1], frame.energy[2]);
            gl.uniform1f(aspect, Math.max(0.1, Math.min(10, frame.aspect / 1.5)));
            gl.uniform4fv(words, poses, 0, (frame.words.length + 1) * 4);
            gl.uniform1fv(bands, bars);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        },
    };
}
