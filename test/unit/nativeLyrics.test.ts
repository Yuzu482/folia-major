import { expect, it } from 'vitest';
import type { LyricData, SongResult } from '@/types';
import { classicEnergy, classicWords, createNativeLyricsProjector, spectrumBars } from '@/components/app/presentation/nativeLyrics';

// Check live-clock selection without starting Electron or drawing a window.
const lyrics = {
    lines: Array.from({ length: 10 }, (_, i) => ({
        fullText: String(i), startTime: i * 3 + 1, endTime: i * 3 + 2, words: [],
    })),
} as LyricData;

it('distinguishes intro, interlude, repeated ticks and empty lyrics', () => {
    const project = createNativeLyricsProjector();
    expect(project(null, lyrics, 0)).toMatchObject({ anchor: -1, active: false });
    expect(project(null, lyrics, 1)).toMatchObject({ anchor: 0, active: true });
    expect(project(null, lyrics, 1.8)).toBeNull();
    expect(project(null, lyrics, 2.1)).toMatchObject({ anchor: 0, active: false });
    expect(project(null, null, 0)?.lines).toEqual([]);
});

it('clips, seeks backwards and refreshes the same index for a new song', () => {
    const project = createNativeLyricsProjector();
    expect(project(null, lyrics, 13)?.lines.map(line => line.fullText)).toEqual(['2', '3', '4', '5', '6', '7']);
    expect(project(null, lyrics, 4)).toMatchObject({ anchor: 1, offset: 1 });
    expect(project({ name: 'Next', artists: [] } as unknown as SongResult, lyrics, 4)?.title).toBe('Next');
});

it('refreshes subtitle selection without a line change', () => {
    const project = createNativeLyricsProjector();
    const data = { ...lyrics, lines: [{ ...lyrics.lines[0], translation: 'Hello', romanization: 'Ni hao' }] };
    expect(project(null, data, 1, 'translation')?.lines[0].translation).toBe('Hello');
    expect(project(null, data, 1, 'romanization')?.lines[0].translation).toBe('Ni hao');
    expect(project(null, data, 1, 'none')?.lines[0].translation).toBeUndefined();
});

it('preserves source timing and estimates only missing grapheme boundaries', () => {
    const words = [
        { text: '黎', startTime: 2, endTime: 2.1 },
        { text: '明', startTime: 2.2, endTime: 4 },
    ];
    const line = { fullText: '黎明', startTime: 2, endTime: 4, words };
    expect(classicWords(line)).toEqual(words);
    expect(classicWords({ ...line, fullText: '🌅明', words: [] })).toEqual([
        { text: '🌅', startTime: 2, endTime: 3 },
        { text: '明', startTime: 3, endTime: 4 },
    ]);
});

it('keeps peaks across the spectrum, including the final bin', () => {
    expect(spectrumBars(new Uint8Array())).toEqual(Array(24).fill(0));
    const bins = new Uint8Array(256);
    bins[255] = 192;
    expect(spectrumBars(bins)[23]).toBe(192);
});

it('preserves repeated words, punctuation, spaces and a single timed offset', () => {
    const word = { text: 'Go', startTime: 1.2, endTime: 1.5 };
    const line = { fullText: 'Go', startTime: 1, endTime: 2, words: [word] };
    expect(classicWords(line)).toEqual([word]);
    const repeated = classicWords({ ...line, fullText: 'Go  Go!', words: [word, { ...word, startTime: 1.6, endTime: 2 }] });
    expect(repeated.map(part => part.text).join('')).toBe('Go  Go!');
    expect(repeated[4].startTime).toBe(1.6);
    expect(classicWords({ ...line, words: [], fullText: 'مرحبا بكم' })).toEqual([]);
    expect(classicWords({ ...line, words: [], fullText: '声'.repeat(241) })).toEqual([]);
});

it('converts audio bytes without rescaling beat impact', () => {
    expect(classicEnergy(255, 51, 1.5)).toEqual([1, 0.2, 1.5]);
});
