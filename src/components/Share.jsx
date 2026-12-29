import React, { useEffect, useState } from 'react';
import { api } from '../services/api';
import Markdown from './Markdown';
import { copyText, Dialog } from './ui';

const link = (id) => `${window.location.origin}${window.location.pathname}#share=${id}`;

export function ShareDialog({ chat, onClose, notify }) {
  const [days, setDays] = useState(30);
  const [share, setShare] = useState(null);
  useEffect(() => {
    api('/shares').then((d) => setShare(d.shares.find((s) => s.session_id === chat.sessionId) || null)).catch((e) => notify(e.message));
  }, [chat.sessionId, notify]);
  const create = () => api(`/sessions/${chat.sessionId}/share`, 'POST', { days }).then(setShare).catch((e) => notify(e.message));
  const remove = () => api(`/shares/${share.id}`, 'DELETE').then(() => setShare(null)).catch((e) => notify(e.message));
  const copy = async () => { await copyText(link(share.id)); notify('Link copied.'); };
  return (
    <Dialog title="Share chat" onClose={onClose} className="small">
      <p>Anyone signed in to CTL AI who has the link can read a copy of this chat as it is now. Files, pictures and documents beside the chat are not included, but text the AI quoted from them is.</p>
      {share ? (
        <>
          <label className="spaced">Link<input readOnly value={link(share.id)} onFocus={(e) => e.target.select()} /></label>
          <p className="note">Works until {new Date(share.expires).toLocaleDateString()}.</p>
          <div className="row end">
            <button type="button" className="btn danger" onClick={remove}>Delete link</button>
            <button type="button" className="btn primary" onClick={copy}>Copy link</button>
          </div>
        </>
      ) : (
        <>
          <label className="spaced">Link works for
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select>
          </label>
          <div className="row end"><button type="button" className="btn primary" onClick={create}>Create link</button></div>
        </>
      )}
    </Dialog>
  );
}

export function SharedChat({ id }) {
  const [chat, setChat] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api(`/shares/${id}`).then(setChat).catch((e) => setError(e.status === 404 ? 'This link has expired or was deleted.' : e.message)); }, [id]);
  return (
    <div className="shared">
      <header className="top"><strong className="brand">CTL AI</strong><span className="grow" /><a className="btn" href={window.location.pathname}>Open CTL AI</a></header>
      <main className="scroll"><div className="column">
        {error && <p className="note center" role="alert">{error}</p>}
        {chat && (
          <>
            <h1>{chat.title}<small>Shared by {chat.by}. AI can make mistakes. Check important information.</small></h1>
            {chat.messages.map((m) => (
              <div key={m.id} className={`message ${m.role}`}>
                {m.role === 'user' ? <div className="bubble">{m.content}</div> : <Markdown text={m.content} sources={m.sources} />}
              </div>
            ))}
          </>
        )}
      </div></main>
    </div>
  );
}
