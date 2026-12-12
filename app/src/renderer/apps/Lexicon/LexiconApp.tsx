import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react';

import { Button, Card, Flex, Icon, Text } from '@holium/design-system/general';
import { Lexicon } from '@holium/lexicon';

import { useAppState } from 'renderer/stores/app.store';
import { LexiconIPC } from 'renderer/stores/ipc';
import { LexiconRadius } from 'renderer/stores/lexicon.store';
import { useShipStore } from 'renderer/stores/ship.store';

const NETWORKS: { radius: LexiconRadius; label: string; hint: string }[] = [
  { radius: 0, label: 'Pals', hint: 'Your pals' },
  { radius: 1, label: 'Pals+1', hint: 'and their pals' },
  { radius: 2, label: 'Pals+2', hint: "and their pals' pals" },
  { radius: 3, label: 'Pals+3', hint: 'one set of pals further' },
];

type NetworkMenuProps = {
  radius: LexiconRadius;
  network: Record<number, string[]>;
  onSelect: (radius: LexiconRadius) => void;
};

/** The globe at Lexicon's top left: which %pals network to read. */
const NetworkMenu = ({ radius, network, onSelect }: NetworkMenuProps) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const shipsWithin = (r: number) =>
    Object.entries(network)
      .filter(([hops]) => Number(hops) <= r + 1)
      .reduce((n, [, ships]) => n + ships.length, 0);

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <Button.IconButton
        size={28}
        className="realm-cursor-hover"
        onClick={() => setOpen(!open)}
      >
        <Icon name="Public" size={20} opacity={0.7} />
      </Button.IconButton>
      {open && (
        <Card
          padding="4px"
          elevation={4}
          style={{
            position: 'absolute',
            top: 32,
            left: 0,
            minWidth: 200,
            zIndex: 10,
          }}
        >
          <Flex flexDirection="column">
            <Text.Custom fontSize={1} opacity={0.5} px="8px" py="4px">
              Lexicon network
            </Text.Custom>
            {NETWORKS.map((n) => (
              <Flex
                key={n.label}
                className="highlight-hover realm-cursor-hover"
                alignItems="center"
                gap="8px"
                px="8px"
                py="6px"
                style={{ borderRadius: 6 }}
                onClick={() => {
                  onSelect(n.radius);
                  setOpen(false);
                }}
              >
                <Flex width={16}>
                  {n.radius === radius && <Icon name="Check" size={16} />}
                </Flex>
                <Flex flexDirection="column" flex={1}>
                  <Text.Custom fontSize={2} fontWeight={500}>
                    {n.label}
                  </Text.Custom>
                  <Text.Custom fontSize={1} opacity={0.5}>
                    {n.hint}
                  </Text.Custom>
                </Flex>
                <Text.Custom fontSize={1} opacity={0.4}>
                  {shipsWithin(n.radius)}
                </Text.Custom>
              </Flex>
            ))}
          </Flex>
        </Card>
      )}
    </div>
  );
};

const LexiconAppPresenter = () => {
  const { loggedInAccount } = useAppState();
  const { lexiconStore } = useShipStore();
  const ship = loggedInAccount?.serverId ?? '';
  const radius = lexiconStore.radius as LexiconRadius;

  useEffect(() => {
    LexiconIPC.getNetwork?.().then((network: Record<number, string[]>) => {
      if (network) lexiconStore.setNetwork(network);
    });
  }, []);

  return (
    <Lexicon
      shipName={ship}
      update={lexiconStore.update}
      lexiconIPC={LexiconIPC}
      // The view of our %pals network, `radius` hops past our pals.
      selectedSpace={ship ? `/${ship}/pals-${radius}` : ''}
      headerLeft={
        <NetworkMenu
          radius={radius}
          network={lexiconStore.network}
          onSelect={(r) => lexiconStore.setRadius(r)}
        />
      }
    />
  );
};

export const LexiconApp = observer(LexiconAppPresenter);
