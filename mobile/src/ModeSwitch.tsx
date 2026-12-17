import { useRef } from 'react';

export type Mode = 'messages' | 'apps';

/** The desktop's chat tray icon. */
function ChatGlyph() {
  return (
    <svg width={24} height={24} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.2977 19.3366L19.2826 19.3573L19.2905 19.3816L19.4422 19.8472L18.903 19.6633L18.8827 19.6564L18.8638 19.6663L18.3378 19.94C17.7933 20.2233 17.1766 20.3837 16.5191 20.3837C14.2999 20.3837 12.4989 18.5427 12.4989 16.2692C12.4989 13.9957 14.2999 12.1546 16.5191 12.1546C18.7383 12.1546 20.5393 13.9957 20.5393 16.2692C20.5393 17.195 20.2423 18.0453 19.7401 18.7318L19.2977 19.3366ZM21.0661 22.0283C21.3834 22.1365 21.6797 21.8277 21.5759 21.509L20.9654 19.6351C21.647 18.6944 22.0501 17.5298 22.0501 16.2692C22.0501 13.1454 19.5749 10.6111 16.5191 10.6111C13.4633 10.6111 10.9881 13.1454 10.9881 16.2692C10.9881 19.393 13.4633 21.9272 16.5191 21.9272C17.4129 21.9272 18.2573 21.7103 19.0045 21.3252L21.0661 22.0283Z" />
      <path d="M5.09232 14.6507L5.09888 14.6306L5.089 14.6119L4.79875 14.0622C4.26529 13.0517 3.96185 11.8949 3.96185 10.661C3.96185 6.70144 7.09874 3.49351 10.9659 3.49351C14.833 3.49351 17.9699 6.70144 17.9699 10.661C17.9699 10.7315 17.9689 10.8017 17.967 10.8717L17.9659 10.9103L18.003 10.9211C18.4882 11.0618 18.9458 11.2699 19.3655 11.5348L19.4345 11.5783L19.442 11.4971C19.4676 11.222 19.4807 10.9431 19.4807 10.661C19.4807 5.85115 15.6696 1.95 10.9659 1.95C6.2622 1.95 2.45104 5.85115 2.45104 10.661C2.45104 12.1493 2.81589 13.5506 3.45917 14.7762L2.30577 18.3166L2.28721 18.3735L2.11988 18.8872L1.97117 19.3436C1.86735 19.6623 2.16368 19.9711 2.48099 19.8629L2.92713 19.7108L3.42911 19.5396L3.48479 19.5206L6.94371 18.3409C8.14157 18.9988 9.51118 19.3721 10.9659 19.3721C11.2795 19.3721 11.5892 19.3547 11.8941 19.3209L11.9728 19.3122L11.931 19.2449C11.6664 18.8185 11.457 18.3528 11.3131 17.8582L11.3021 17.8206L11.263 17.8223C11.1644 17.8265 11.0654 17.8286 10.9659 17.8286C9.7606 17.8286 8.63044 17.5183 7.6432 16.9726L7.10589 16.6756L7.08652 16.6649L7.06557 16.6721L6.48621 16.8697L4.10485 17.6819L4.89921 15.2435L5.09232 14.6507Z" />
    </svg>
  );
}

/** The desktop's Realm button: a gray disc with the cross. */
export function RealmGlyph({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none">
      <circle cx="14" cy="14" r="14" className="realm-disc" />
      <path
        className="realm-cross"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M14.6893 3.53857C17.1382 3.69894 19.5416 4.715 21.4133 6.58673C23.2851 8.45846 24.3011 10.8618 24.4615 13.3108H17.5706C15.9793 13.3108 14.6893 12.0207 14.6893 10.4294V3.53857ZM24.4572 14.7515C24.2839 17.1789 23.2692 19.5575 21.4133 21.4134C19.5416 23.2851 17.1382 24.3011 14.6893 24.4615V17.6328C14.6893 16.0415 15.9793 14.7515 17.5706 14.7515H24.4572ZM13.2486 24.4573C10.8212 24.2839 8.44259 23.2693 6.5867 21.4134C4.7308 19.5575 3.71617 17.1789 3.5428 14.7515H10.3672C11.9586 14.7515 13.2486 16.0415 13.2486 17.6328V24.4573ZM3.53854 13.3108C3.69892 10.8618 4.71497 8.45846 6.5867 6.58673C8.44259 4.73083 10.8212 3.7162 13.2486 3.54283V10.4294C13.2486 12.0207 11.9586 13.3108 10.3672 13.3108H3.53854Z"
      />
    </svg>
  );
}

/**
 * Messages or apps: a slider in the top bar, between the chat icon and the
 * Realm logo. Tap a side, or swipe the slider.
 */
export function ModeSwitch({
  mode,
  onChange,
}: {
  mode: Mode;
  onChange: (m: Mode) => void;
}) {
  const startX = useRef<number | null>(null);
  const swiped = useRef(false);

  return (
    <div
      className={`mode-switch ${mode}`}
      role="tablist"
      onTouchStart={(e) => {
        startX.current = e.touches[0].clientX;
        swiped.current = false;
      }}
      onTouchMove={(e) => {
        if (startX.current == null || swiped.current) return;
        const dx = e.touches[0].clientX - startX.current;
        if (Math.abs(dx) > 16) {
          swiped.current = true;
          onChange(dx > 0 ? 'apps' : 'messages');
        }
      }}
      onTouchEnd={() => {
        startX.current = null;
      }}
    >
      <span className="mode-thumb" />
      <button
        role="tab"
        aria-selected={mode === 'messages'}
        aria-label="Messages"
        onClick={() => !swiped.current && onChange('messages')}
      >
        <ChatGlyph />
      </button>
      <button
        role="tab"
        aria-selected={mode === 'apps'}
        aria-label="Apps"
        onClick={() => !swiped.current && onChange('apps')}
      >
        <RealmGlyph />
      </button>
    </div>
  );
}
