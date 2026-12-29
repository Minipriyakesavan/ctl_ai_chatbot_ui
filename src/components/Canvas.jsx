import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowUp, Copy, Download, Eye, MoreHorizontal, Pencil, Plus, Undo2, X } from 'lucide-react';
import { api, canvasUrl } from '../services/api';
import { openInGoogleDocs } from '../services/googleDocs';
import Markdown from './Markdown';
import { previewFor } from './Preview';
import { Confirm, copyText, IconButton, Menu, MenuItem } from './ui';

/** A document or program beside the chat. The user and the AI both edit it, and every version is kept. */
const Canvas = forwardRef(function Canvas({ id, revision, busy, onAsk, onClose, onTab, notify }, ref) {
  const [doc, setDoc] = useState(null);
  const [text, setText] = useState('');
  const [reading, setReading] = useState(null); // null until the first load decides
  const [selected, setSelected] = useState('');
  const [request, setRequest] = useState('');
  const [state, setState] = useState('');
  const [naming, setNaming] = useState(null); // { name, id }: id is set when an existing tab is renamed
  const [deleting, setDeleting] = useState(false);
  const [google, setGoogle] = useState(''); // the address of the Google Doc just made
  const latest = useRef({ text: '', saved: '' });

  const show = useCallback((d) => {
    latest.current = { text: d.content, saved: d.content };
    setDoc(d);
    setText(d.content);
  }, []);
  // revision grows whenever the AI changes this document.
  useEffect(() => {
    let current = true;
    api(`/canvases/${id}`).then((d) => {
      if (!current) return;
      show(d);
      // Text is shown formatted, also after the AI writes it. An empty tab opens ready to type.
      const written = d.kind === 'document' && !!d.content;
      const byAi = d.versions[d.versions.length - 1].by === 'ai';
      setReading((r) => (written && byAi ? true : r ?? written));
    }).catch((e) => notify(e.message));
    return () => { current = false; };
  }, [id, revision, show, notify]);

  const flush = useCallback(async () => {
    const now = latest.current;
    if (now.text === now.saved) return true;
    const sending = now.text;
    setState('Saving…');
    try {
      const d = await api(`/canvases/${id}`, 'PUT', { content: sending });
      now.saved = sending;
      setDoc(d);
      setState('Saved');
      return true;
    } catch (e) {
      setState('Not saved');
      notify(e.message);
      return false;
    }
  }, [id, notify]);
  useImperativeHandle(ref, () => ({ flush }), [flush]);
  useEffect(() => {
    if (!doc || text === latest.current.saved) return undefined;
    const timer = setTimeout(flush, 800);
    return () => clearTimeout(timer);
  }, [text, doc, flush]);
  useEffect(() => () => { flush(); }, [flush]); // closing the panel saves too

  if (!doc) return <aside className="canvas" aria-label="Document"><p className="note pad">Loading…</p></aside>;
  const change = (value) => { latest.current.text = value; setText(value); setState(''); };
  const restore = async (versionId) => {
    if (!(await flush())) return;
    try {
      const { content } = await api(`/canvases/${id}/versions/${versionId}`);
      show(await api(`/canvases/${id}`, 'PUT', { content, restore: true }));
    } catch (e) { notify(e.message); }
  };
  const ask = async (e) => {
    e.preventDefault();
    if (!request.trim() || !(await flush())) return;
    onAsk(`In “${doc.title}”, change only this part:\n\n${selected.split('\n').map((l) => `> ${l}`).join('\n')}\n\n${request.trim()}`);
    setRequest('');
    setSelected('');
  };
  const download = (format) => async () => { if (await flush()) window.location.assign(canvasUrl(id, format)); };
  const openTab = async (tab) => { if (tab !== id && (await flush())) onTab(tab); };
  const saveName = async (e) => {
    e.preventDefault();
    const { name, id: renamed } = naming;
    if (!name.trim() || !(await flush())) return;
    try {
      const d = await api(renamed ? `/canvases/${id}` : `/canvases/${id}/tabs`, renamed ? 'PATCH' : 'POST', { name });
      setNaming(null);
      if (renamed) setDoc(d); else onTab(d.id);
    } catch (err) { notify(err.message); }
  };
  const deleteTab = () => api(`/canvases/${id}`, 'DELETE').then((d) => { latest.current.saved = latest.current.text; onTab(d.id); }).catch((e) => notify(e.message));
  const toGoogle = async () => {
    setGoogle('');
    try {
      const title = tabs.length > 1 ? `${doc.title} - ${tabName}` : doc.title;
      const { url, pasted } = await openInGoogleDocs({ text, title, wordUrl: canvasUrl(id, 'docx'), before: flush });
      if (pasted) notify('Copied. Press Ctrl+V in the new Google Docs tab.');
      else setGoogle(url);
    } catch (e) { notify(e.message); }
  };
  const tabs = doc.tabs || [];
  const tabName = tabs.find((t) => t.id === id)?.name;
  const versions = doc.versions;
  const View = doc.kind === 'code' && previewFor(doc.language);
  return (
    <aside className="canvas" aria-label={doc.title}>
      <header className="canvas-head">
        <strong className="ellipsis grow">{doc.title}</strong>
        <small role="status">{busy ? 'CTL AI is working' : state}</small>
        {(doc.kind === 'document' || View) && <IconButton label={reading ? 'Edit' : View ? 'Preview' : 'Read'} disabled={busy} onClick={() => setReading(!reading)}>{reading ? <Pencil size={18} /> : <Eye size={18} />}</IconButton>}
        <Menu label="Earlier versions" icon={<Undo2 size={18} />} align="right">
          {(close) => [...versions].reverse().slice(0, 15).map((v, i) => (
            <MenuItem key={v.id} disabled={busy || i === 0} onClick={() => { close(); restore(v.id); }}>
              {i === 0 ? 'Now' : new Date(v.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })} · {v.by === 'ai' ? 'CTL AI' : 'You'}
            </MenuItem>
          ))}
        </Menu>
        <IconButton label="Copy" onClick={async () => { await copyText(text); notify('Copied.'); }}><Copy size={18} /></IconButton>
        <Menu label={tabs.length > 1 ? 'Download this tab' : 'Download'} icon={<Download size={18} />} align="right">
          {(close) => (doc.kind !== 'document' ? <MenuItem onClick={() => { close(); download('txt')(); }}>Text file</MenuItem> : (
            <>
              {[['docx', 'Word'], ['pdf', 'PDF'], ['md', 'Markdown']].map(([f, name]) => <MenuItem key={f} onClick={() => { close(); download(f)(); }}>{name}</MenuItem>)}
              <MenuItem onClick={() => { close(); toGoogle(); }}>Google Docs</MenuItem>
            </>
          ))}
        </Menu>
        <IconButton label="Close document" onClick={onClose}><X size={20} /></IconButton>
      </header>
      {google && <p className="canvas-note">Saved to your Google Drive. <a href={google} target="_blank" rel="noreferrer">Open the Google Doc</a></p>}
      <div className="canvas-body">
        {doc.kind === 'document' && (
          <nav className="canvas-tabs" aria-label="Tabs">
            {tabs.map((t) => (
              <div key={t.id} className={`chat-row${t.id === id ? ' active' : ''}`}>
                <button type="button" className="chat-link" aria-current={t.id === id ? 'page' : undefined} onClick={() => openTab(t.id)}>{t.name}</button>
                {t.id === id && !busy && (
                  <Menu label={`Options for ${t.name}`} icon={<MoreHorizontal size={16} />}>
                    {(close) => (
                      <>
                        <MenuItem onClick={() => { close(); setNaming({ name: t.name, id }); }}>Rename</MenuItem>
                        {t.id !== tabs[0].id && <MenuItem onClick={() => { close(); setDeleting(true); }}>Delete</MenuItem>}
                      </>
                    )}
                  </Menu>
                )}
              </div>
            ))}
            {naming ? (
              <form onSubmit={saveName}>
                <input autoFocus aria-label="Tab name" placeholder="Tab name, then Enter" maxLength={60} value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && setNaming(null)} onBlur={() => !naming.name.trim() && setNaming(null)} />
              </form>
            ) : <button type="button" className="new-tab" disabled={busy} onClick={() => setNaming({ name: '' })}><Plus size={16} /> New tab</button>}
          </nav>
        )}
      {reading && View && !busy ? <div className="canvas-preview"><View code={text} /></div> : reading && doc.kind === 'document'
        ? <div className="canvas-text" onMouseUp={() => setSelected(String(window.getSelection()).trim())}><Markdown text={text} /></div>
        : (
          <textarea
            className={`canvas-text ${doc.kind}`}
            aria-label="Document text"
            placeholder={tabName ? 'Type here, or ask CTL AI to fill this tab.' : ''}
            readOnly={busy}
            spellCheck={doc.kind === 'document'}
            value={text}
            onChange={(e) => change(e.target.value)}
            onSelect={(e) => setSelected(e.target.value.slice(e.target.selectionStart, e.target.selectionEnd).trim())}
          />
        )}
      </div>
      {deleting && <Confirm title={`Delete “${tabName}”?`} text="This tab and its text will be removed." action="Delete tab" onConfirm={deleteTab} onClose={() => setDeleting(false)} />}
      {selected && !busy && (
        <form className="canvas-ask" onSubmit={ask}>
          <input aria-label="Change the selected text" placeholder="How should the selected text change?" maxLength={1000} value={request} onChange={(e) => setRequest(e.target.value)} />
          <IconButton type="submit" label="Ask" className="send" disabled={!request.trim()}><ArrowUp size={18} /></IconButton>
        </form>
      )}
    </aside>
  );
});

export default Canvas;
