import { useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { Flex, Spinner } from '@holium/design-system/general';
import { genCSSVariables } from '@holium/shared';

// import { AppType } from 'renderer/stores/models/bazaar.model';
import { useAppState } from 'renderer/stores/app.store';
import { useShipStore } from 'renderer/stores/ship.store';

import { applyStyleOverrides } from './applyStyleOverrides';
import { WebView } from './WebView';

const AppViewContainer = styled.div`
  overflow: hidden;
  width: inherit;
  height: inherit;
  position: relative;
`;

type Props = {
  appWindow: any;
  isResizing: boolean;
  isDragging: boolean;
};

const AppViewPresenter = ({ isResizing, isDragging, appWindow }: Props) => {
  const { loggedInAccount, theme, shellStore } = useAppState();
  const { spacesStore } = useShipStore();
  const [ready, setReady] = useState(false);
  const webViewRef = useRef<HTMLWebViewElement>(null);

  const [appUrl, setAppUrl] = useState<string | null>(null);
  // Set once a slashless site URL has failed and loaded with a slash.
  const siteSlash = useRef(false);

  const isActive = shellStore.getWindowByAppId(appWindow.appId)?.isActive;

  const [loading, setLoading] = useState(true);

  const onStartLoading = () => setLoading(true);

  const onStopLoading = () => setLoading(false);

  const lockView = useMemo(
    () => isResizing || isDragging || loading || !isActive,
    [isResizing, isDragging, loading, isActive]
  );

  useEffect(() => {
    const webView: Electron.WebviewTag = document.getElementById(
      `${appWindow.appId}-urbit-webview`
    ) as Electron.WebviewTag;

    if (appWindow && loggedInAccount && webView) {
      webView.addEventListener('did-start-loading', onStartLoading);
      webView.addEventListener('did-stop-loading', onStopLoading);

      if (process.env.NODE_ENV === 'development') {
        webView.addEventListener(
          'console-message',
          (e: Electron.ConsoleMessageEvent) => {
            if (e.level === 3) {
              console.error(`${appWindow.appId} => `, e.message);
            }
          }
        );
      }
      const css = `
          ${genCSSVariables(theme)}
          ${applyStyleOverrides(appWindow.appId, theme)}
        `;

      webView.addEventListener('did-attach', () => {
        // webView.insertCSS(css);
        setReady(true);
      });
      webView.addEventListener('dom-ready', () => {
        webView.insertCSS(css);
      });

      webView.addEventListener('close', () => {
        webView.closeDevTools();
      });

      let appUrl = `${loggedInAccount.serverUrl}/apps/${appWindow.appId}/?spaceId=${spacesStore.selected?.path}`;

      if (appWindow.href?.glob && appWindow.href?.glob.base) {
        appUrl = `${loggedInAccount.serverUrl}/apps/${appWindow.href?.glob.base}/?spaceId=${spacesStore.selected?.path}`;
      }
      if (appWindow.href?.site) {
        // A site is served by its agent, which often matches the URL
        // exactly; a query string there gave Telurphone, Glurff and the
        // like a blank page. Open it at its own path.
        appUrl = `${loggedInAccount.serverUrl}${appWindow.href?.site}`;
        if (siteSlash.current && !appUrl.endsWith('/')) appUrl += '/';
      }

      setAppUrl(appUrl);
    }

    // A site that lives at /apps/x/ answers /apps/x with a redirect, and a
    // webview cancels that redirect: the load stops with nothing committed
    // (no did-fail-load), and Glurff opened blank. When a slashless site URL
    // stops loading without a page, load it with the slash.
    const onStopNoPage = () => {
      const src = webView?.getAttribute('src') ?? '';
      if (
        !appWindow.href?.site ||
        !src.startsWith('http') ||
        src.endsWith('/') ||
        src.includes('?') ||
        siteSlash.current
      ) {
        return;
      }
      let committed = '';
      try {
        committed = webView.getURL();
      } catch {
        return;
      }
      if (committed) return;
      siteSlash.current = true;
      setAppUrl(`${src}/`);
    };
    webView?.addEventListener('did-stop-loading', onStopNoPage);

    return () => {
      webView?.removeEventListener('did-stop-loading', onStopNoPage);
      setReady(false);
    };
  }, [
    loggedInAccount,
    appWindow,
    spacesStore.selected?.path,
    shellStore,
    theme.backgroundColor,
    theme.mode,
  ]);

  // Set theme on change
  useEffect(() => {
    if (ready) {
      const css = `
        ${genCSSVariables(theme)}
        ${applyStyleOverrides(appWindow.appId, theme)}
      `;
      const webView: Electron.WebviewTag = document.getElementById(
        `${appWindow.appId}-urbit-webview`
      ) as Electron.WebviewTag;
      try {
        webView.insertCSS(css);
      } catch (e) {
        console.error(e);
      }
    }
  }, [theme.backgroundColor, theme.mode, ready]);

  return useMemo(
    () => (
      <AppViewContainer>
        {loading && (
          <Flex width="100%" height="100%" justify="center" align="center">
            <Spinner size={1} color="#FFF" />
          </Flex>
        )}
        <WebView
          innerRef={webViewRef}
          id={`${appWindow.appId}-urbit-webview`}
          appId={appWindow.appId}
          useragent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:101.0) Gecko/20100101 Firefox/101.0"
          // partition={`persist:webview-${loggedInAccount?.serverId}`}
          webpreferences="sandbox=false, nativeWindowOpen=yes"
          // @ts-ignore
          allowpopups="true"
          src={appUrl ?? ''}
          isLocked={lockView}
          style={{
            left: 0,
            top: 0,
            bottom: 0,
            right: 0,
            position: 'absolute',
            overflow: 'hidden',
          }}
        />
      </AppViewContainer>
    ),
    [lockView, appWindow.appId, appUrl, loggedInAccount]
  );
};

export const AppView = observer(AppViewPresenter);
