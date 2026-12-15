import { useEffect, useRef, useState } from 'react';
import { selectDisplayPlayerState, selectDisplayLyrics, selectDisplaySong, usePlaybackStore } from '@/stores/usePlaybackStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useThemeSettingsStore } from '@/stores/useThemeSettingsStore';
import { bass, vocal, beatImpact, spectrum } from '@/stores/motionSignals';
import { resolveThemeFontWeight } from '@/utils/fontStacks';
import { useChosenScene } from '../../scenes/registry';
import type { useVisualizerRendererModel } from '../../visualizer/useVisualizerRendererModel';
import { PlayerState } from '@/types';
import { classicEnergy, createNativeLyricsProjector, spectrumBars } from './nativeLyrics';
import { isBackgroundLyricHeld, readLiveLyricTime } from '../backgroundThrottling/backgroundLyricHoldStore';
import { createCachedLyrics } from './cachedLyrics';
import { createClassicMask } from './classicMask';
import { shouldMountPlayerVisualizer } from './playerVisualizerMount';

// Keep the IPC stream self-contained so the bridge can coalesce updates. The live clock includes clip and device offsets.
export const usePlayerVisualizerMount = (input: Parameters<typeof shouldMountPlayerVisualizer>[0], model: ReturnType<typeof useVisualizerRendererModel>) => {
    const { theme, subtitleTheme } = model;
    const sceneChosen = Boolean(useChosenScene());
    const mounted = shouldMountPlayerVisualizer(input);
    const embedded = window.electron?.embeddedLyrics === true;
    const enabled = !embedded || (mounted && !input.handoffKeepsVisualizer && !sceneChosen
        && input.currentView === 'player' && model.mode === 'classic' && model.showText
        && !model.hideTranslationSubtitle && !model.background.transparent);
    const stoppedRef = useRef(false);
    const subtitleWeight = resolveThemeFontWeight(subtitleTheme, 500);
    const upcomingWeight = resolveThemeFontWeight(subtitleTheme, 400);
    const weight = resolveThemeFontWeight(theme, 700);
    const [active, setActive] = useState(false);
    useEffect(() => {
        const getMask = window.electron?.getNativeLyricMask;
        let cached: ReturnType<typeof createCachedLyrics> | undefined;
        const canvas = getMask && enabled ? document.querySelector<HTMLCanvasElement>('canvas[data-native-lyrics]') : null;
        if (canvas && getMask) {
            try {
                cached = createCachedLyrics(getMask, createClassicMask(canvas), setActive, isBackgroundLyricHeld, () => window.clearInterval(timer));
                canvas.addEventListener('webglcontextlost', cached.stop);
            } catch (error) {
                console.warn('[GPUI] WebGL unavailable', error);
                return undefined;
            }
        }
        const send = cached?.send ?? window.electron?.sendNativeLyrics;
        if (!send || stoppedRef.current) return undefined;
        const project = createNativeLyricsProjector();
        let scene: ReturnType<typeof project> = null;
        let previousTime = -1;
        let previousScale = 0;
        let previousAspect = 0;
        let moving = false;
        let previousMotion = false;
        const sync = () => {
            if (embedded && enabled && isBackgroundLyricHeld()) return;
            const state = usePlaybackStore.getState();
            const classic = enabled && useVisualizerSettingsStore.getState().visualizerMode === 'classic';
            const { lyricsFontScale, subtitleContentMode } = useTypographySettingsStore.getState();
            const time = readLiveLyricTime();
            const next = project(selectDisplaySong(state), classic ? selectDisplayLyrics(state) : null, time, subtitleContentMode);
            scene = next ?? scene;
            if (!scene || (!next && !scene.lines.length)) return;
            const motion = !useThemeSettingsStore.getState().staticMode;
            const playing = selectDisplayPlayerState(state) === PlayerState.PLAYING && motion;
            const aspect = embedded ? window.innerWidth / Math.max(1, window.innerHeight) : 1.5;
            if (!next && previousAspect === aspect && previousMotion === motion && moving === playing && (previousTime === time || !motion) && previousScale === lyricsFontScale) {
                cached?.resume();
                return;
            }
            previousAspect = aspect;
            previousMotion = motion;
            moving = playing;
            previousTime = time;
            previousScale = lyricsFontScale;
            send({
                ...scene, aspect, newScene: Boolean(next), weight, subtitleWeight, upcomingWeight, time, playing, motion, scale: lyricsFontScale,
                energy: playing ? classicEnergy(bass.get(), vocal.get(), beatImpact.get()) : [0, 0, 0],
                bars: playing ? spectrumBars(spectrum.get()) : [],
            });
        };
        const timer = window.setInterval(sync, 50);
        const unsubscribe = cached ? undefined : window.electron?.onNativeLyricsActive?.((ready, stopped) => {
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
            if (cached) {
                canvas?.removeEventListener('webglcontextlost', cached.stop);
                cached.stop();
            }
        };
    }, [embedded, enabled, weight, subtitleWeight, upcomingWeight]);
    return {
        showScene: mounted && (!enabled || !active || Boolean(input.handoffKeepsVisualizer)),
        showNative: enabled && mounted && active && !input.handoffKeepsVisualizer,
    };
};
