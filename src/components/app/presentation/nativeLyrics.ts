import type { LyricData, SongResult, SubtitleContentMode } from '@/types';
import { resolveLyricSubtitleTracks } from '@/utils/lyrics/alternateText';
import { findLatestActiveLineIndex } from '@/utils/appPlaybackHelpers';

// Project the live clock onto a six-row window. Keep context but drop the highlight in gaps.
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
            lines: lines.slice(start, anchor + 4).map(line => ({
                fullText: line.fullText,
                translation: resolveLyricSubtitleTracks(line, mode).map(track => track.text).join(' · ') || undefined,
            })),
        };
    };
};
