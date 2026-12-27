import { observer } from 'mobx-react-lite';

import { store } from './store';

const s = store;

export const Settings = observer(({ onClose }: { onClose: () => void }) => (
  <div className="veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
    <div className="sheet" role="dialog" aria-label="Settings">
      <h1>Settings</h1>
      <div className="label" id="from">Show things from</div>
      <div className="circles wrap" role="radiogroup" aria-labelledby="from">
        {[false, true].map((on) => (
          <button key={String(on)} autoFocus={on === s.plusOne} role="radio" aria-checked={s.plusOne === on} className={s.plusOne === on ? 'on' : ''} onClick={() => s.setPlusOne(on)}>
            {on ? 'Friends + 1' : 'Friends'}
          </button>
        ))}
      </div>
      <p className="sub">Friends + 1 adds your friends’ friends. With it on, your pals can see who your friends are.</p>
      <div className="acts end">
        <button className="button go" onClick={onClose}>Done</button>
      </div>
    </div>
  </div>
));
