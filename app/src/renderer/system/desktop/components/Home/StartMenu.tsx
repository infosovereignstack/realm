import { useEffect, useMemo, useRef, useState } from 'react';
import { toJS } from 'mobx';
import { observer } from 'mobx-react';

import { Flex, Icon, Text } from '@holium/design-system/general';
import { TextInput } from '@holium/design-system/inputs';

import { useAppState } from 'renderer/stores/app.store';
import { AppMobxType } from 'renderer/stores/models/bazaar.model';
import { useShipStore } from 'renderer/stores/ship.store';

const AppGlyph = ({ app }: { app: any }) => (
  <Flex
    width={36}
    height={36}
    alignItems="center"
    justifyContent="center"
    style={{
      borderRadius: 8,
      overflow: 'hidden',
      flexShrink: 0,
      background: app.color || 'rgba(var(--rlm-overlay-hover-rgba))',
    }}
  >
    {app.image ? (
      <img
        src={app.image}
        alt=""
        draggable={false}
        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
      />
    ) : app.icon ? (
      <Icon name={app.icon} size={23} />
    ) : (
      <Text.Custom fontSize={3} fontWeight={600}>
        {(app.title || app.id || '?').charAt(0).toUpperCase()}
      </Text.Custom>
    )}
  </Flex>
);

/**
 * The Realm button's start menu: installed apps A to Z, under letter
 * headings, as Windows 10 lists them. The desktop stays in focus.
 */
const StartMenuPresenter = () => {
  const { shellStore } = useAppState();
  const { bazaarStore } = useShipStore();
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  const apps = useMemo(
    () =>
      (bazaarStore.installed as AppMobxType[])
        .filter((app) => app.id !== 'landscape')
        .slice()
        .sort((a, b) =>
          (a.title || a.id).localeCompare(b.title || b.id, undefined, {
            sensitivity: 'base',
          })
        ),
    [bazaarStore.catalog, bazaarStore.installations.values()]
  );

  const shown = apps.filter((app) =>
    (app.title || app.id).toLowerCase().includes(query.trim().toLowerCase())
  );

  // Letter headings, as Windows does: # for anything not A to Z.
  const sections = useMemo(() => {
    const out: { letter: string; apps: AppMobxType[] }[] = [];
    shown.forEach((app) => {
      const first = (app.title || app.id).charAt(0).toUpperCase();
      const letter = /[A-Z]/.test(first) ? first : '#';
      const last = out[out.length - 1];
      if (last?.letter === letter) last.apps.push(app);
      else out.push({ letter, apps: [app] });
    });
    return out;
  }, [shown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') shellStore.closeHomePane();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // The Realm button toggles the menu itself.
      if (target.closest?.('[data-realm-button]')) return;
      if (!ref.current?.contains(target)) shellStore.closeHomePane();
    };
    // A click inside an open app's page never reaches this document; Realm
    // just loses focus to the page's webview.
    const onBlur = () => {
      setTimeout(() => {
        if (document.activeElement?.tagName === 'WEBVIEW') {
          shellStore.closeHomePane();
        }
      });
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('mousedown', onDown);
    };
  }, []);

  const open = (app: AppMobxType) => {
    shellStore.openWindow(toJS(app));
    shellStore.closeHomePane();
  };

  return (
    <Flex
      ref={ref}
      flexDirection="column"
      style={{
        position: 'absolute',
        left: 8,
        bottom: 64,
        width: 416,
        height: 'min(728px, calc(100% - 80px))',
        borderRadius: 16,
        background: 'rgba(var(--rlm-window-rgba))',
        backdropFilter: 'blur(24px)',
        border: '1px solid rgba(var(--rlm-border-rgba))',
        boxShadow: '0 12px 40px rgba(0, 0, 0, 0.25)',
        overflow: 'hidden',
      }}
    >
      <Flex p="16px" pb="10px">
        <TextInput
          id="start-menu-search"
          name="start-menu-search"
          width="100%"
          height={40}
          borderRadius={20}
          autoFocus
          placeholder="Search apps"
          value={query}
          leftAdornment={<Icon name="Search" size={20} opacity={0.6} />}
          onChange={(e) => setQuery((e.target as HTMLInputElement).value)}
          onKeyDown={(e: any) => {
            if (e.key === 'Enter' && shown[0]) open(shown[0]);
          }}
        />
      </Flex>
      <Flex flexDirection="column" flex={1} px="8px" pb="10px" overflowY="auto">
        {sections.map(({ letter, apps }) => (
          <Flex key={letter} flexDirection="column">
            <Text.Custom
              fontSize={2}
              fontWeight={600}
              opacity={0.5}
              px="10px"
              pt="13px"
              pb="5px"
            >
              {letter}
            </Text.Custom>
            {apps.map((app) => (
              <Flex
                key={app.id}
                className="realm-cursor-hover"
                alignItems="center"
                gap="13px"
                px="10px"
                py="6px"
                style={{ borderRadius: 8 }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background =
                    'rgba(var(--rlm-overlay-hover-rgba))';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                }}
                onClick={() => open(app)}
              >
                <AppGlyph app={app} />
                <Text.Custom fontSize={3} truncate>
                  {app.title || app.id}
                </Text.Custom>
              </Flex>
            ))}
          </Flex>
        ))}
        {sections.length === 0 && (
          <Text.Custom fontSize={2} opacity={0.5} p="12px">
            No apps match.
          </Text.Custom>
        )}
      </Flex>
    </Flex>
  );
};

export const StartMenu = observer(StartMenuPresenter);
