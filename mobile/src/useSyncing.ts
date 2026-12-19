import { useEffect, useState } from 'react';
import { onSyncing } from './ship';

/** true while Realm is reading from the ship (the status dot turns blue). */
export function useSyncing() {
  const [on, setOn] = useState(false);
  useEffect(() => onSyncing(setOn), []);
  return on;
}
