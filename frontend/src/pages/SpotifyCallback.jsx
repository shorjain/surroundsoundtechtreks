import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Page } from '../components/ui';
import { finishLogin } from '../services/spotify';

let finishing = null; // the login code works once, and React runs effects twice in development

// Spotify sends the host back here after login.
export default function SpotifyCallback() {
  const navigate = useNavigate();
  const [error, setError] = useState(null);

  useEffect(() => {
    finishing ??= finishLogin(location.search).finally(() => { finishing = null; });
    finishing.then((room) => navigate(`/room/${room}`, { replace: true }), setError);
  }, [navigate]);

  return (
    <Page>
      {!error ? <span className="tag">Finishing Spotify login…</span> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <span className="error">Spotify login failed: {error.message}</span>
          <Link className="btn" style={{ alignSelf: 'flex-start' }} to={error.room ? `/room/${error.room}` : '/admin'}>Go back</Link>
        </div>
      )}
    </Page>
  );
}
