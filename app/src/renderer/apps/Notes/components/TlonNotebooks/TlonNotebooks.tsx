import { useEffect } from 'react';
import { observer } from 'mobx-react';

import { Flex, Icon, Spinner, Text } from '@holium/design-system/general';

import { useShipStore } from 'renderer/stores/ship.store';

import { NoteRowView } from '../NoteRow/NoteRowView';
import {
  NoNotesYet,
  NotesSectionDivider,
  NotesSectionDividerBorder,
  NotesSectionDividerText,
  NotesSidebarSection,
  NotesSidebarSectionList,
} from '../NotesSidebar/NotesSidebar.styles';
import { tlonNotes } from './tlonNotes.store';

const preview = (body: string) =>
  body
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\s]+/, '').trim())
    .find(Boolean) ?? '';

const date = (ms: number) =>
  ms ? new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '';

/** The sidebar's Notebooks section: Tlon notebooks and their notes. */
const TlonNotebooksPresenter = () => {
  const { notesStore } = useShipStore();

  useEffect(() => {
    tlonNotes.loadNotebooks();
  }, []);

  if (tlonNotes.loaded && !tlonNotes.notebooks.length) return null;

  return (
    <NotesSidebarSection>
      <NotesSectionDivider>
        <NotesSectionDividerText>Notebooks</NotesSectionDividerText>
        <NotesSectionDividerBorder />
      </NotesSectionDivider>
      <NotesSidebarSectionList>
        {!tlonNotes.loaded && <Spinner size="16px" width={2} />}
        {tlonNotes.notebooks.map((nb) => (
          <Flex key={nb.flag} flexDirection="column" gap="2px">
            <Flex
              className="realm-cursor-hover"
              alignItems="center"
              gap="6px"
              py="4px"
              style={{ cursor: 'pointer' }}
              onClick={() => tlonNotes.toggle(nb.flag)}
            >
              <Icon
                name={tlonNotes.open[nb.flag] ? 'ChevronDown' : 'ChevronRight'}
                size={16}
                opacity={0.6}
              />
              <Text.Custom fontSize={2} fontWeight={500} truncate flex={1}>
                {nb.title}
              </Text.Custom>
              <Text.Custom fontSize={1} opacity={0.5} truncate>
                {nb.host}
              </Text.Custom>
            </Flex>
            {tlonNotes.open[nb.flag] &&
              (tlonNotes.loading[nb.flag] && !tlonNotes.notes[nb.flag] ? (
                <Spinner size="16px" width={2} />
              ) : tlonNotes.notes[nb.flag]?.length ? (
                tlonNotes.notes[nb.flag].map((note) => (
                  <NoteRowView
                    key={note.id}
                    id={`tlon-note-${note.id}`}
                    title={note.title}
                    preview={preview(note.body)}
                    date={date(note.updatedAt)}
                    author={note.author}
                    isPersonal
                    participants={[]}
                    isSelected={
                      !notesStore.selectedNoteId &&
                      tlonNotes.selected?.id === note.id
                    }
                    onClick={() => {
                      notesStore.setSelectedNoteId({ id: null });
                      tlonNotes.select(note);
                    }}
                  />
                ))
              ) : (
                <NoNotesYet>No notes yet</NoNotesYet>
              ))}
          </Flex>
        ))}
      </NotesSidebarSectionList>
    </NotesSidebarSection>
  );
};

export const TlonNotebooks = observer(TlonNotebooksPresenter);
