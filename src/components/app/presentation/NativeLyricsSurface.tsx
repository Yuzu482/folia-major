import { usePlayerChrome, type PlayerChromeProps } from '../../visualizer/usePlayerChrome';

const EmbeddedCanvas = ({ visible, controls }: { visible: boolean; controls: PlayerChromeProps }) => {
    const chrome = usePlayerChrome(controls, visible);
    return (
        <div className="absolute inset-0" hidden={!visible}
            onMouseMoveCapture={chrome.pointer.move} onMouseLeave={chrome.pointer.leave}
            onPointerDown={chrome.pointer.down} onPointerCancel={chrome.pointer.cancel}>
            <canvas data-native-lyrics="" aria-hidden="true" width={1200} height={800}
                hidden={!visible} className="absolute inset-0 h-full w-full pointer-events-none" />
            {visible && chrome.backButton}
        </div>
    );
};

export const NativeLyricsSurface = (props: { visible: boolean; controls: PlayerChromeProps }) => (
    window.electron?.embeddedLyrics ? <EmbeddedCanvas {...props} /> : null
);
