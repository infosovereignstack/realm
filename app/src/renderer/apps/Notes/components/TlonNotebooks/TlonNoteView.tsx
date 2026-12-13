import { observer } from 'mobx-react';

import { Button, Flex, Text } from '@holium/design-system/general';

import { useAppState } from 'renderer/stores/app.store';

import { NoteViewCard } from '../NoteView/NoteView.styles';
import { tlonNotes } from './tlonNotes.store';

/** A Tlon note, read-only, with a way to open it in Notebooks to edit. */
const TlonNoteViewPresenter = () => {
  const { shellStore } = useAppState();
  const note = tlonNotes.selected;
  if (!note) return null;

  return (
    <NoteViewCard key={note.id}>
      <Flex flexDirection="column" gap="12px" p="16px" height="100%">
        <Flex alignItems="center" gap="8px">
          <Flex flexDirection="column" flex={1} minWidth={0}>
            <Text.Custom fontSize={5} fontWeight={600} truncate>
              {note.title}
            </Text.Custom>
            <Text.Custom fontSize={1} opacity={0.5}>
              {note.flag} · {note.author} · read only
            </Text.Custom>
          </Flex>
          <Button.TextButton
            onClick={() =>
              shellStore.openWindow({
                id: 'tlon-notes',
                title: 'Notebooks',
                type: 'urbit',
                href: { site: '/notes/' },
                config: { size: [10, 10] },
                color: '#7c6af7',
              } as any)
            }
          >
            Edit in Notebooks
          </Button.TextButton>
        </Flex>
        <Text.Custom
          fontSize={2}
          style={{
            whiteSpace: 'pre-wrap',
            overflowY: 'auto',
            lineHeight: 1.5,
            userSelect: 'text',
          }}
          flex={1}
        >
          {note.body || 'This note is empty.'}
        </Text.Custom>
      </Flex>
    </NoteViewCard>
  );
};

export const TlonNoteView = observer(TlonNoteViewPresenter);
