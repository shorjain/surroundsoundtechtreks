import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useHttpsUpgrade } from '../services/publicUrl';
import { formatCode } from '../hooks/useRoom';

// Phone, step 1: the party code.
export default function Home() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  useHttpsUpgrade();

  async function handleJoin(event) {
    event.preventDefault();
    try {
      await api(`/rooms/${code}`);
      navigate(`/join?code=${code}`);
    } catch {
      setError('No party with that code');
    }
  }

  return (
    <div className="phone">
      <div className="stage__blob stage__blob--a" style={{ opacity: 0.14 }} />
      <div className="stage__blob stage__blob--b" style={{ opacity: 0.12 }} />
      <div className="phone__top" style={{ justifyContent: 'center' }}><span className="logo">Roomfull</span></div>
      <main className="phone__main phone__main--center">
        <h1 className="display phone__hello misreg" style={{ textAlign: 'center' }}>Join the party</h1>
        <form onSubmit={handleJoin} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <label className="tag phone__label" htmlFor="partyCode">Party code</label>
          <input id="partyCode" className="phone__field" placeholder="000 000" inputMode="numeric" autoComplete="off"
            value={code.length > 3 ? formatCode(code) : code}
            onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }} />
          {error && <span className="error" role="alert" style={{ textAlign: 'center' }}>{error}</span>}
          <button className="phone__go" type="submit" disabled={code.length !== 6}>Join</button>
        </form>
        <Link to="/login" className="phone__host">Want to be the DJ? Host a party</Link>
      </main>
    </div>
  );
}
