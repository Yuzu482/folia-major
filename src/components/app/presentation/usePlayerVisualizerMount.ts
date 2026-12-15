import { useEffect, useRef, useState } from 'react';
import { selectDisplayPlayerState, selectDisplayLyrics, selectDisplaySong, usePlaybackStore } from '@/stores/usePlaybackStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useThemeSettingsStore } from '@/stores/useThemeSettingsStore';
import { bass, vocal, beatImpact, spectrum } from '@/stores/motionSignals';
import { resolveThemeFontWeight } from '@/utils/fontStacks';
import { PlayerState, type Theme } from '@/types';
import { classicEnergy, createNativeLyricsProjector, spectrumBars } from './nativeLyrics';
import { readLiveLyricTime } from '../backgroundThrottling/backgroundLyricHoldStore';
import { shouldMountPlayerVisualizer } from './playerVisualizerMount';

// Keep the IPC stream self-contained so the bridge can coalesce updates. The live clock includes clip and device offsets.
export const usePlayerVisualizerMount = (input: Parameters<typeof shouldMountPlayerVisualizer>[0], theme: Theme, subtitleTheme: Theme) => {
    const stoppedRef = useRef(false);
    const subtitleWeight = resolveThemeFontWeight(subtitleTheme, 500);
    const upcomingWeight = resolveThemeFontWeight(subtitleTheme, 400);
    const weight = resolveThemeFontWeight(theme, 700);
    const [active, setActive] = useState(false);
    useEffect(() => {
        const send = window.electron?.sendNativeLyrics;
        if (!send || stoppedRef.current) return undefined;
        const project = createNativeLyricsProjector();
        let scene: ReturnType<typeof project> = null;
        let previousTime = -1;
        let previousScale = 0;
        let moving = false;
        let previousMotion = false;
        const sync = () => {
            const state = usePlaybackStore.getState();
            const classic = useVisualizerSettingsStore.getState().visualizerMode === 'classic';
            const { lyricsFontScale, subtitleContentMode } = useTypographySettingsStore.getState();
            const time = readLiveLyricTime();
            const next = project(selectDisplaySong(state), classic ? selectDisplayLyrics(state) : null, time, subtitleContentMode);
            scene = next ?? scene;
            if (!scene || (!next && !scene.lines.length)) return;
            const motion = !useThemeSettingsStore.getState().staticMode;
            const playing = selectDisplayPlayerState(state) === PlayerState.PLAYING && motion;
            if (!next && previousMotion === motion && moving === playing && (previousTime === time || !motion) && previousScale === lyricsFontScale) return;
            previousMotion = motion;
            moving = playing;
            previousTime = time;
            previousScale = lyricsFontScale;
            send({
                ...scene, weight, subtitleWeight, upcomingWeight, time, playing, motion, scale: lyricsFontScale,
                energy: playing ? classicEnergy(bass.get(), vocal.get(), beatImpact.get()) : [0, 0, 0],
                bars: playing ? spectrumBars(spectrum.get()) : [],
            });
        };
        const timer = window.setInterval(sync, 50);
        const unsubscribe = window.electron?.onNativeLyricsActive?.((ready, stopped) => {
            setActive(ready);
            if (stopped) {
                stoppedRef.current = true;
                window.clearInterval(timer);
            }
        });
        sync();
        return () => {
            window.clearInterval(timer);
            unsubscribe?.();
        };
    }, [weight, subtitleWeight, upcomingWeight]);
    return shouldMountPlayerVisualizer(input) && (!active || Boolean(input.handoffKeepsVisualizer));
};
