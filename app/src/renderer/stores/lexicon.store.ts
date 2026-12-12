import { types } from 'mobx-state-tree';

/** How far past our pals the Lexicon reaches: 0 is Pals, 3 is Pals+3. */
export type LexiconRadius = 0 | 1 | 2 | 3;

const savedRadius = (): LexiconRadius => {
  try {
    const n = Number(localStorage.getItem('realm.lexicon.radius'));
    return ([0, 1, 2, 3].includes(n) ? n : 0) as LexiconRadius;
  } catch {
    return 0;
  }
};

export const LexiconStore = types
  .model('LexiconStore', {
    update: types.optional(types.frozen(), {}),
    radius: types.optional(types.number, savedRadius),
    // hops -> ships, as the Lexicon service last walked %pals.
    network: types.optional(types.frozen<Record<number, string[]>>(), {}),
  })
  .views((self) => ({
    get getUpdate() {
      return self.update;
    },
  }))
  .actions((self) => ({
    setUpdate(newUpdate: any) {
      self.update = newUpdate;
    },
    setRadius(radius: LexiconRadius) {
      self.radius = radius;
      localStorage.setItem('realm.lexicon.radius', String(radius));
    },
    setNetwork(network: Record<number, string[]>) {
      self.network = network;
    },
    reset() {
      self.update = {};
    },
  }));
