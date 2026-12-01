import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DeskOnly } from '../components/ui';
import { PHONE_COLORS } from '../hooks/useRoom';

const CROWD = ['Maya', 'Jon', 'Leo', 'Ana', 'Kofi', 'Sam', 'Ivy'];

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  return (
    <div className="split">
      <section className="split__art">
        <div className="stage__blob stage__blob--a" style={{ opacity: 0.16 }} />
        <div className="stage__blob stage__blob--c" style={{ opacity: 0.14 }} />
        <span className="logo" style={{ fontSize: 40, position: 'relative' }}>Roomfull</span>
        <h1 className="display">Every phone is a <em>speaker.</em></h1>
        <div className="phone__players" style={{ position: 'relative' }}>
          {CROWD.map((n, k) => (
            <span key={n} className="sticker" style={{ '--ink': PHONE_COLORS[k % PHONE_COLORS.length], '--tilt': `${(k * 37) % 9 - 4}deg`, animationDelay: `${k * 70}ms` }}>{n}</span>
          ))}
        </div>
      </section>
      <section className="split__form">
        <form onSubmit={(e) => { e.preventDefault(); navigate('/admin'); }}>
          <Link to="/" className="phone__host" style={{ textAlign: 'left' }}>← Back to join a party</Link>
          <span className="tag">Admin space</span>
          <h2 className="display" style={{ fontSize: 48, margin: 0 }}>Log in to host</h2>
          <label className="field">
            <span className="tag">Email</span>
            <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            <span className="tag">Password</span>
            <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button className="btn btn--lg btn--ink pink" type="submit">Log in</button>
        </form>
      </section>
      <DeskOnly />
    </div>
  );
}
