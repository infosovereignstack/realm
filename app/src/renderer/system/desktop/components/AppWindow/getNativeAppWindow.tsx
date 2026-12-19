import { BrowserWebview } from 'renderer/apps/Browser/BrowserWebview';
import {
  BrowserToolbar,
  BrowserToolbarProps,
} from 'renderer/apps/Browser/Toolbar/BrowserToolbar';
import { Calendar } from 'renderer/apps/Calendar/Calendar';
import { Forum } from 'renderer/apps/Forum/Forum';
import { LexiconApp } from 'renderer/apps/Lexicon/LexiconApp';
import { Mail } from 'renderer/apps/Mail/Mail';
import { Notes } from 'renderer/apps/Notes/Notes';
import { PetApp } from 'renderer/apps/Pet/PetApp';
import { StandaloneChatBody } from 'renderer/apps/StandaloneChat/StandaloneChatBody';
import { SystemApp } from 'renderer/apps/System';
import { Theater } from 'renderer/apps/Theater/Theater';
import { TroveApp } from 'renderer/apps/Trove/TroveApp';

export enum NativeAppId {
  Browser = 'os-browser',
  Settings = 'os-settings',
  Notes = 'os-notes',
  Lexicon = 'os-lexicon',
  Trove = 'os-trove',
  Pet = 'pet',
  Chat = 'os-chat',
  Mail = 'os-mail',
  Calendar = 'os-calendar',
  Forum = 'os-forum',
  Theater = 'os-theater',
}

export const getNativeAppWindow = {
  'os-browser': {
    titlebar: (props: BrowserToolbarProps) => <BrowserToolbar {...props} />,
    view: ({ isResizing = false, isDragging = false }) => (
      <BrowserWebview isResizing={isResizing} isDragging={isDragging} />
    ),
  },
  'os-settings': {
    titlebar: null,
    view: (props: any) => <SystemApp {...props} />,
  },
  'os-lexicon': {
    titlebar: null,
    view: (props: any) => <LexiconApp {...props} />,
  },
  'os-trove': {
    titlebar: null,
    view: (props: any) => <TroveApp {...props} />,
  },
  'os-notes': {
    titlebar: null,
    view: () => <Notes />,
  },
  'os-chat': {
    titlebar: null,
    view: () => <StandaloneChatBody inDesktopWindow />,
  },
  pet: {
    titlebar: null,
    view: () => <PetApp />,
  },
  'os-mail': {
    titlebar: null,
    view: () => <Mail />,
  },
  'os-calendar': {
    titlebar: null,
    view: () => <Calendar />,
  },
  'os-forum': {
    titlebar: null,
    view: () => <Forum />,
  },
  'os-theater': {
    titlebar: null,
    view: () => <Theater />,
  },
};
