import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Icon } from '../ui';
import { formatCode } from '../../hooks/useRoom';

// Top left: the invite (the team's QR & code tab, folded into a corner). Point at either and the QR swells like it's under a magnifier.
export default function InviteTab({ room, pub, onFocus }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => onFocus(open), [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const joinUrl = `${pub.origin}/join?code=${room.code}`;
  const copy = () => navigator.clipboard.writeText(joinUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400); });
  const stamp = pub.secure ? <span className="stamp stamp--ok">https</span>
    : pub.tunnel === 'starting' ? <span className="stamp stamp--warn">securing…</span>
    : <span className="stamp stamp--bad" title="Phone mics need https: install cloudflared">no mics</span>;

  return (
    <section className={`join ${open ? 'is-open' : ''}`} aria-label="Join"
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <div className="join__qr" tabIndex={0} aria-label="Join QR code"><QRCodeSVG value={joinUrl} size={480} level="M" marginSize={0} /></div>
      <div className="join__text">
        <span className="tag">Party code</span>
        <div className="code" aria-label={`Party code ${room.code.split('').join(' ')}`}>{formatCode(room.code)}</div>
        {stamp}
        <div className="join__more">
          <span className="url">{joinUrl.replace(/^https?:\/\//, '')}</span>
          <button className="btn btn--sm yellow" onClick={copy}>{Icon.copy}{copied ? 'Copied!' : 'Copy invite link'}</button>
          {!pub.secure && pub.tunnel === 'missing' && <code className="url" style={{ color: 'var(--yellow)' }}>winget install Cloudflare.cloudflared</code>}
        </div>
      </div>
    </section>
  );
}
