// Kino isn't on the ship yet: one button installs it, and it opens here.
import { useEffect, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { getKinoTile } from 'os/services/ship/kino/kino.tile';
import { useAppState } from 'renderer/stores/app.store';
import { useShipStore } from 'renderer/stores/ship.store';

import { AppShell, Button, Spinner, text } from '../Grubbery/ui';
import { GET_KINO_ID, KINO_DESK, openWantedKino } from './kino';

const Box = styled.div`
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 32px;
  text-align: center;
  line-height: 1.5;
  img {
    width: 84px;
    height: 84px;
    border-radius: 20px;
  }
  h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 500;
  }
  p {
    margin: 0;
    max-width: 340px;
    color: ${text(0.65)};
  }
`;

const GetKinoPresenter = () => {
  const { shellStore } = useAppState();
  const { bazaarStore } = useShipStore();
  const [asked, setAsked] = useState(false);
  const [slow, setSlow] = useState(false);
  const status = bazaarStore.catalog.get(KINO_DESK)?.installStatus;

  useEffect(() => {
    if (status !== 'installed') return;
    openWantedKino();
    const mine = shellStore.getWindowByAppId(GET_KINO_ID);
    if (mine) shellStore.closeWindow(GET_KINO_ID);
  }, [status]);

  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => setSlow(true), 90_000);
    return () => clearTimeout(t);
  }, [asked]);

  const busy = (asked || status === 'started') && status !== 'failed';
  return (
    <AppShell>
      <Box>
        <img src={getKinoTile.image} alt="" />
        <h2>Watch a video together</h2>
        <p>
          Host a video and your friends watch along, with voice and chat. Kino
          runs on your own ship and comes from {getKinoTile.host}.
        </p>
        {status === 'failed' && (
          <p>The install didn’t finish. Try again in a moment.</p>
        )}
        {busy ? (
          <>
            <Spinner />
            <p>
              {slow
                ? 'Still installing. It opens when it’s ready.'
                : 'Installing…'}
            </p>
          </>
        ) : (
          <Button
            primary
            onClick={() => {
              setAsked(true);
              setSlow(false);
              bazaarStore.installApp(getKinoTile.host, KINO_DESK);
            }}
          >
            Get Kino
          </Button>
        )}
      </Box>
    </AppShell>
  );
};

export const GetKino = observer(GetKinoPresenter);
