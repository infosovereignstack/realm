/**
 * Closing an app's window drops its page without the events a browser sends
 * a page it closes. Give it the last one, so it can say goodbye (Kino tells
 * those watching, and its host). Resolves when it has, or soon regardless.
 */
export const farewell = (appId: string): Promise<unknown> | null => {
  const page = document.getElementById(
    `${appId}-urbit-webview`
  ) as Electron.WebviewTag | null;
  if (!page) return null;
  try {
    return Promise.race([
      page
        .executeJavaScript(
          "window.dispatchEvent(new PageTransitionEvent('pagehide')); 0"
        )
        .catch(() => undefined),
      new Promise((r) => setTimeout(r, 300)),
    ]);
  } catch (e) {
    return null; // it never loaded
  }
};
