import { Dimensions } from '@holium/design-system/util';

import { normalizeDimensions } from './window-manager';

export const DEFAULT_APP_WINDOW_DIMENSIONS: Record<string, Dimensions> = {
  ballot: {
    width: 1200,
    height: 1000,
  },
  campfire: {
    width: 1200,
    height: 1000,
  },
  escape: {
    width: 1200,
    height: 800,
  },
  bitcoin: {
    width: 800,
    height: 800,
  },
  landscape: {
    width: 1200,
    height: 800,
  },
  talk: {
    width: 1200,
    height: 800,
  },
  groups: {
    width: 1200,
    height: 800,
  },
  engram: {
    width: 1200,
    height: 800,
  },
  webterm: {
    width: 780,
    height: 600,
  },
  pals: {
    width: 600,
    height: 700,
  },
  rumors: {
    width: 650,
    height: 700,
  },
  'os-settings': {
    width: 900,
    height: 700,
  },
  'os-browser': {
    width: 1200,
    height: 820,
  },
  'os-notes': {
    width: 1200,
    height: 820,
  },
  'os-chat': {
    width: 980,
    height: 720,
  },
  'os-mail': {
    width: 1240,
    height: 800,
  },
  'os-calendar': {
    width: 1180,
    height: 800,
  },
  'os-forum': {
    width: 1100,
    height: 800,
  },
  kino: {
    width: 1240,
    height: 760,
  },
  'os-kino': {
    width: 520,
    height: 520,
  },
  pet: {
    width: 560,
    height: 720,
  },
  sphinx: {
    width: 600,
    height: 700,
  },
  channel: {
    width: 1000,
    height: 820,
  },
  templeochess: {
    width: 700,
    height: 700,
  },
  lexicon: {
    width: 600,
    height: 700,
  },
  trove: {
    width: 1328,
    height: 768,
  },
};

export const getDefaultAppDimensions = (
  appId: string,
  desktopDimensions: Dimensions
) => {
  const defaultDimensions = DEFAULT_APP_WINDOW_DIMENSIONS[appId];

  if (!defaultDimensions) return null;

  return normalizeDimensions(defaultDimensions, desktopDimensions);
};
