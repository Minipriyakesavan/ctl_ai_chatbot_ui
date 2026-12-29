import React, { memo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, Download, FileSpreadsheet, FileText, PanelRight, Pencil, RefreshCw, ThumbsDown, ThumbsUp } from 'lucide-react';
import { fileUrl } from '../services/api';
import Markdown from './Markdown';
import { ActionCard } from './Connectors';
import Research from './Research';
import { copyText, Dialog, IconButton } from './ui';

const REASONS = ['Not correct', 'Did not follow my request', 'Too long', 'Too short', 'Not useful'];

export function FileCard({ file, download, onOpen }) {
  // Chats from older versions list file names only, so there is nothing to open.
  if (!file.id) return <span className="file"><FileText size={18} /><span>{file.name}</span></span>;
  if (file.kind === 'image') {
    return <a href={fileUrl(file.id)}><img className="file-image" src={fileUrl(file.id, true)} alt={file.name} loading="lazy" /></a>;
  }
  if (onOpen && /\.xlsx$/i.test(file.name)) {
    return (
      <span className="file">
        <button type="button" title="Open beside the chat" onClick={() => onOpen(file)}><FileSpreadsheet size={18} color="#16a34a" /><span>{file.name}</span></button>
        <a href={fileUrl(file.id)} aria-label="Download" title="Download"><Download size={18} /></a>
      </span>
    );
  }
  return (
    <a className="file" href={fileUrl(file.id)}>
      <FileText size={18} />
      <span>{file.name}</span>
      {download && <Download size={18} aria-label="Download" />}
    </a>
  );
}

function Versions({ ids, id, onShow }) {
  if (ids.length < 2) return null;
  const at = ids.indexOf(id);
  return (
    <span className="versions">
      <IconButton label="Previous version" disabled={at === 0} onClick={() => onShow(ids[at - 1])}><ChevronLeft size={16} /></IconButton>
      {at + 1}/{ids.length}
      <IconButton label="Next version" disabled={at === ids.length - 1} onClick={() => onShow(ids[at + 1])}><ChevronRight size={16} /></IconButton>
    </span>
  );
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton label={copied ? 'Copied' : 'Copy'} onClick={async () => { await copyText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
      {copied ? <Check size={16} /> : <Copy size={16} />}
    </IconButton>
  );
}

function Steps({ message }) {
  const { steps = [], thinking = '' } = message;
  if (!steps.length && !thinking.trim()) return null;
  const last = steps[steps.length - 1];
  const summary = last ? `${last.label.replace(/^Searching/, 'Searched').replace(/^Creating/, 'Created').replace(/^Saving/, 'Saved').replace(/^Analysing/, 'Analysed').replace(/^Reading/, 'Read').replace(/^Writing/, 'Wrote').replace(/^Editing/, 'Edited')} · ${steps.length} ${steps.length === 1 ? 'step' : 'steps'}` : 'Reasoning summary';
  return (
    <details className="steps">
      <summary>{message.status === 'streaming' ? 'Show steps' : summary}</summary>
      {thinking.trim() && <Markdown text={thinking} />}
      <ul>
        {steps.map((s, i) => (
          <li key={i}>{s.ok === null ? '…' : s.ok ? '✓' : '✕'} {s.label}{s.detail && `: ${s.detail}`}{s.ok === false && ' (did not work)'}{s.code && <Markdown text={`\`\`\`python\n${s.code}\n\`\`\``} />}</li>
        ))}
      </ul>
    </details>
  );
}

function Feedback({ onSend, onClose }) {
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  return (
    <Dialog title="What was wrong?" onClose={onClose} className="small">
      <div className="chips">
        {REASONS.map((r) => <button key={r} type="button" className="chip" aria-pressed={reason === r} onClick={() => setReason(reason === r ? '' : r)}>{r}</button>)}
      </div>
      <textarea aria-label="More details" placeholder="More details (optional)" rows={3} maxLength={900} value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="row end">
        <button type="button" className="btn" onClick={onClose}>Skip</button>
        <button type="button" className="btn primary" onClick={() => { onSend([reason, comment.trim()].filter(Boolean).join(': ')); onClose(); }}>Send</button>
      </div>
    </Dialog>
  );
}

function UserMessage({ message, versions, busy, drafts, onEdit, onShow }) {
  // An edit that could not be sent opens again with its text.
  const [draft, setDraft] = useState(() => drafts.current[message.id] ?? null);
  if (draft !== null) {
    const cancel = () => { delete drafts.current[message.id]; setDraft(null); };
    const submit = () => { if (draft.trim()) { onEdit(message, draft.trim()); setDraft(null); } };
    return (
      <div className="message user editing">
        <textarea
          aria-label="Edit message"
          autoFocus
          rows={Math.min(10, draft.split('\n').length + 1)}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') cancel();
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
          }}
        />
        <div className="row end">
          <button type="button" className="btn" onClick={cancel}>Cancel</button>
          <button type="button" className="btn primary" disabled={!draft.trim() || busy} onClick={submit}>Send</button>
        </div>
      </div>
    );
  }
  return (
    <div className="message user">
      {message.files?.length > 0 && <div className="files">{message.files.map((f, i) => <FileCard key={f.id || i} file={f} />)}</div>}
      <div className="bubble">{message.content}</div>
      <div className="actions">
        <CopyButton text={message.content} />
        <IconButton label="Edit" disabled={busy} onClick={() => setDraft(message.content)}><Pencil size={16} /></IconButton>
        <Versions ids={versions} id={message.id} onShow={onShow} />
      </div>
    </div>
  );
}

function AssistantMessage({ message, versions, busy, status, onRegenerate, onShow, onRate, onCanvas, onFile, onReload }) {
  const [asking, setAsking] = useState(false);
  const live = message.status === 'streaming';
  return (
    <div className="message assistant" aria-busy={live}>
      <Steps message={message} />
      {message.research && !message.content && <Research id={message.research} onDone={onReload} />}
      {message.content && <Markdown text={message.content} sources={message.sources} live={live} />}
      {live && (!message.content || status) && <p className="working" role="status">{status || 'Thinking'}<i /><i /><i /></p>}
      {message.files?.length > 0 && <div className="files">{message.files.map((f, i) => <FileCard key={f.id || i} file={f} download onOpen={onFile} />)}</div>}
      {message.canvases?.map((c) => <button type="button" key={c.id} className="file" onClick={() => onCanvas(c)}><PanelRight size={18} /><span>{c.title}</span></button>)}
      {message.actions?.map((id) => <ActionCard key={id} id={id} />)}
      {message.status === 'stopped' && <p className="note">You stopped this answer.</p>}
      {message.status === 'error' && <p className="note">This answer was interrupted.</p>}
      {!live && !(message.research && !message.content) && (
        <div className="actions">
          <CopyButton text={message.content} />
          <IconButton label="Good answer" aria-pressed={message.rating === 'up'} onClick={() => onRate(message.id, message.rating === 'up' ? null : 'up')}><ThumbsUp size={16} /></IconButton>
          <IconButton
            label="Bad answer"
            aria-pressed={message.rating === 'down'}
            onClick={() => { onRate(message.id, message.rating === 'down' ? null : 'down'); setAsking(message.rating !== 'down'); }}
          >
            <ThumbsDown size={16} />
          </IconButton>
          <IconButton label="Try again" disabled={busy} onClick={() => onRegenerate(message.parent_id)}><RefreshCw size={16} /></IconButton>
          <Versions ids={versions} id={message.id} onShow={onShow} />
          {message.sources?.length > 0 && (
            <details className="sources">
              <summary>Sources ({message.sources.length})</summary>
              <ol>{message.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></li>)}</ol>
            </details>
          )}
        </div>
      )}
      {asking && <Feedback onClose={() => setAsking(false)} onSend={(comment) => comment && onRate(message.id, 'down', comment)} />}
    </div>
  );
}

function Message(props) {
  return props.message.role === 'user' ? <UserMessage {...props} /> : <AssistantMessage {...props} />;
}

// versions is a new array on every render, so compare its content.
export default memo(Message, (a, b) => Object.keys(b).every((k) => (k === 'versions' ? a[k].join() === b[k].join() : a[k] === b[k])));
