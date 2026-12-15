import { expect, it } from 'vitest';
import type { LyricData, SongResult } from '@/types';
import { createNativeLyricsProjector } from '@/components/app/presentation/nativeLyrics';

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
