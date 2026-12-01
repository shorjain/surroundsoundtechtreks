import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DiscoBall, Page } from '../components/ui';
import { api } from '../services/api';
import { rememberParty } from '../services/parties';

// Screen 2: Create party room (the host sets up a new party).
const SOUND_MODES = [
  { id: 'surround', title: 'Surround by position', desc: 'Each phone plays its part based on where it is in the room.' },
  { id: 'mono', title: 'Everyone plays it all', desc: 'Every phone plays the full song, in sync.' },
];

export default function CreateRoom() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [partyName, setPartyName] = useState(params.get('name') || ''); // "Host again" fills this in
  const [mode, setMode] = useState('surround');
  const [maxPhones, setMaxPhones] = useState(20);
  const [error, setError] = useState('');
  const canCreate = partyName.trim().length > 0;

  async function handleCreate(event) {
    event.preventDefault();
    try {
      // The backend makes the room and answers with its code and the host's key.
      const room = await api('/rooms', { method: 'POST', body: { name: partyName.trim(), mode, maxPhones } });
      rememberParty(room.code, room.hostToken, partyName.trim()); // the key lets this browser (and only it) run the room
      navigate(`/room/${room.code}`);
    } catch (e) {
      setError(`Room couldn't be created: ${e.message}`);
    }
  }

  return (
    <Page>
      <form onSubmit={handleCreate} className="sheet yellow" style={{ width: 'min(100%, 640px)', margin: '20px auto', gap: 24, padding: 32 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <DiscoBall size={64} />
          <h1 className="display" style={{ fontSize: 60 }}>Create party room</h1>
        </div>
        <label className="field">
          <span className="tag">Party name</span>
          <input className="input" required autoFocus maxLength={40} placeholder="e.g. Friday Night Fever"
            value={partyName} onChange={(e) => setPartyName(e.target.value)} />
        </label>
        <div className="field">
          <span className="tag">Sound mode</span>
          <div className="modes">
            {SOUND_MODES.map((m) => (
              <button type="button" key={m.id} className="mode" aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
                <b>{m.title}</b><span>{m.desc}</span>
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="tag">Max phones</span>
          <div className="stepper">
            <button type="button" className="btn btn--icon btn--flat" aria-label="Fewer phones" onClick={() => setMaxPhones((n) => Math.max(2, n - 1))}>−</button>
            <b>{maxPhones}</b>
            <button type="button" className="btn btn--icon btn--flat" aria-label="More phones" onClick={() => setMaxPhones((n) => Math.min(50, n + 1))}>+</button>
          </div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn--lg btn--ink pink" type="submit" disabled={!canCreate}>Open the room</button>
      </form>
    </Page>
  );
}
