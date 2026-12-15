import type { Line, LyricData, SongResult, SubtitleContentMode } from '@/types';
import { resolveLyricSubtitleTracks } from '@/utils/lyrics/alternateText';
import { buildDisplayWordsFromLayoutUnits, buildPostLyricLayoutUnits } from '@/utils/lyrics/cjkSemanticLayout';
import { findLatestActiveLineIndex } from '@/utils/appPlaybackHelpers';

import { buildLineGraphemeTimeline } from '@/utils/lyrics/graphemeTiming';
import { resolveLyricTextDirection } from '@/utils/lyrics/textDirection';

// Core Text shapes RTL and unusually long lines as a whole.
export const classicWords = (line: Line) => {
    if (resolveLyricTextDirection(line.fullText) === 'rtl' || line.fullText.length > 960) return [];
    const words = buildDisplayWordsFromLayoutUnits(buildPostLyricLayoutUnits(line, { semantic: true, sticky: true }));
    const timed = words.flatMap(word => word.syllables?.length ? word.syllables : [word]);
    if (line.words.length && timed.length <= 240 && timed.map(word => word.text).join('') === line.fullText
        && timed.every(word => Number.isFinite(word.startTime) && Number.isFinite(word.endTime) && word.endTime >= word.startTime)) {
        return timed.map(({ text, startTime, endTime }) => ({ text, startTime, endTime }));
    }
    const timeline = buildLineGraphemeTimeline(line);
    return timeline.length > 240 ? [] : timeline.map(({ char, startTime, endTime }) => ({ text: char, startTime, endTime }));
};

export const classicEnergy = (bass: number, vocal: number, beat: number) => [
    Math.min(1, Math.max(0, bass / 255)),
    Math.min(1, Math.max(0, vocal / 255)),
    Math.min(2, Math.max(0, beat)),
];

// Cache layout across clock ticks. Keep context but drop the highlight in gaps.
export const createNativeLyricsProjector = () => {
    let previous: { song: SongResult | null; lyrics: LyricData | null; index: number; anchor: number; mode: SubtitleContentMode } | undefined;
    return (song: SongResult | null, lyrics: LyricData | null, time: number, mode: SubtitleContentMode = 'translation') => {
        const lines = lyrics?.lines ?? [];
        const index = findLatestActiveLineIndex(lines, time);
        let anchor = index;
        if (index < 0) {
            anchor = lines.length - 1;
            while (anchor >= 0 && lines[anchor].startTime > time) anchor -= 1;
        }
        if (previous && previous.song === song && previous.lyrics === lyrics && previous.index === index && previous.anchor === anchor && previous.mode === mode) return null;
        previous = { song, lyrics, index, anchor, mode };
        const start = Math.max(0, anchor - 2);
        return {
            title: song?.name ?? '',
            artist: song?.artists.map(artist => artist.name).join(' / ') ?? '',
            anchor,
            offset: anchor - start,
            active: index >= 0,
            words: index < 0 ? [] : classicWords(lines[index]),
            lines: lines.slice(start, anchor + 4).map(line => ({
                fullText: line.fullText,
                translation: resolveLyricSubtitleTracks(line, mode).map(track => track.text).join(' · ') || undefined,
            })),
        };
    };
};

export const spectrumBars = (bins: Uint8Array) => Array.from({ length: 24 }, (_, i) => {
    const start = Math.floor((i / 24) ** 2 * bins.length);
    const end = Math.max(start + 1, Math.floor(((i + 1) / 24) ** 2 * bins.length));
    let peak = 0;
    for (let j = start; j < end; j += 1) peak = Math.max(peak, bins[j] ?? 0);
    return peak;
});
