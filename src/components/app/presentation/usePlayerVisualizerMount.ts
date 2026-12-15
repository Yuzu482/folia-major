import { useEffect, useState } from 'react';
import { selectDisplayLyrics, selectDisplaySong, usePlaybackStore } from '@/stores/usePlaybackStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { createNativeLyricsProjector } from './nativeLyrics';
import { readLiveLyricTime } from '../backgroundThrottling/backgroundLyricHoldStore';
import { shouldMountPlayerVisualizer } from './playerVisualizerMount';

// Transfer visible rows on line changes only. The live clock includes clip and device offsets.
export const usePlayerVisualizerMount = (input: Parameters<typeof shouldMountPlayerVisualizer>[0]) => {
    const [active, setActive] = useState(false);
    useEffect(() => {
        const send = window.electron?.sendNativeLyrics;
        if (!send) return undefined;
        const project = createNativeLyricsProjector();
        const sync = () => {
            const state = usePlaybackStore.getState();
            const frame = project(selectDisplaySong(state), selectDisplayLyrics(state), readLiveLyricTime(), useTypographySettingsStore.getState().subtitleContentMode);
            if (frame) send(frame);
        };
        const timer = window.setInterval(sync, 80);
        const unsubscribe = window.electron?.onNativeLyricsActive?.((ready, stopped) => {
            setActive(ready);
            if (stopped) window.clearInterval(timer);
        });
        sync();
        return () => {
            window.clearInterval(timer);
            unsubscribe?.();
        };
    }, []);
    return shouldMountPlayerVisualizer(input) && (!active || Boolean(input.handoffKeepsVisualizer));
};
