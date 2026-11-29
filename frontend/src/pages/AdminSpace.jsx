import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DiscoBall, Page } from '../components/ui';
import { formatCode } from '../hooks/useRoom';
import { api } from '../services/api';
import { myParties } from '../services/parties';

// Screen 1: Admin space (what the host sees after logging in).
const PLAYING = { stream: 'Live tab', clicks: 'Clicks' };

export default function AdminSpace() {
  const parties = myParties();
  const latest = localStorage.getItem('host:latest');
  const [live, setLive] = useState(null);
  const [alive, setAlive] = useState({});

  // The party that's happening right now, refreshed every 2 seconds
  useEffect(() => {
    if (!latest) return;
    const load = () => api(`/rooms/${latest}`).then(setLive, () => setLive(null));
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [latest]);
  // Which past parties are still open (the server forgets rooms when it restarts)
  useEffect(() => {
    parties.forEach((p) => api(`/rooms/${p.code}`).then(() => true, () => false).then((ok) => setAlive((a) => ({ ...a, [p.code]: ok }))));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const online = live ? live.devices.filter((d) => d.online) : [];
  const song = !live?.playback ? '—' : live.playback.track === 'upload' ? live.track : PLAYING[live.playback.track];

  return (
    <Page>
      <div>
        <span className="tag">Admin space</span>
        <h1 className="display misreg">Ready to light up the floor?</h1>
      </div>
      <div className="grid2">
        {live ? (
          <Link to={`/room/${live.code}`} className="sheet pink" style={{ textDecoration: 'none' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="tag" style={{ color: 'var(--aqua)' }}><span className="led led--live" /> Live now</span>
              <span className="code" style={{ fontSize: 30 }}>{formatCode(live.code)}</span>
            </div>
            <div className="display" style={{ fontSize: 48 }}>{live.party.name}</div>
            <div className="stats">
              <div><b>{online.length}</b><span className="tag">phones</span></div>
              <div><b>{online.filter((d) => d.placed).length}/{online.length}</b><span className="tag">calibrated</span></div>
              <div><b>{Math.round(live.mix.master * 100)}%</b><span className="tag">volume</span></div>
              <div><b style={{ fontSize: 20, lineHeight: 1.5 }}>{song}</b><span className="tag">playing</span></div>
            </div>
            <span className="btn btn--ink pink" style={{ alignSelf: 'flex-start' }}>Open the room →</span>
          </Link>
        ) : (
          <div className="sheet" style={{ justifyContent: 'center' }}><span className="dim">No party running.</span></div>
        )}
        <Link to="/create" className="new-party">
          <DiscoBall size={72} />
          <span className="display">Create party room</span>
        </Link>
      </div>

      <section>
        <div className="section-head" style={{ marginBottom: 4 }}><span className="tag">Past parties</span></div>
        {parties.length === 0 && <p className="dim" style={{ margin: '8px 0' }}>No parties yet. Throw your first one!</p>}
        <ul className="list">
          {parties.map((p) => (
            <li key={p.code}>
              <b>{p.name}</b>
              <span className="tag">{new Date(p.at).toLocaleDateString()} · {formatCode(p.code)}</span>
              {alive[p.code]
                ? <Link className="btn btn--sm aqua" to={`/room/${p.code}`}>Open</Link>
                : <Link className="btn btn--sm btn--flat" to={`/create?name=${encodeURIComponent(p.name)}`}>Host again</Link>}
            </li>
          ))}
        </ul>
      </section>
    </Page>
  );
}
