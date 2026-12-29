import React, { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Globe, Microscope, Paperclip, Plus, Square, X, Sparkles } from 'lucide-react';
import { uploadFile } from '../services/api';
import { IconButton, Menu, MenuItem } from './ui';

// Keep in sync with MAX_UPLOAD_FILES and MAX_UPLOAD_MB in ctl-ai-api/app/config.py
const MAX_FILES = 5;
const MAX_MB = 25;
const ACCEPT = '.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.xer,.log,.js,.jsx,.ts,.tsx,.py,.java,.cpp,.c,.cs,.html,.css,.json,.sql,.xml,.yml,.yaml,.sh,.rb,.php,.swift,.go,.jpg,.jpeg,.png,.gif,.webp';
let nextKey = 0;

const Composer = forwardRef(function Composer({ busy, stopping, canResearch, skill, onClearSkill, onSend, onStop, onError, children }, ref) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [webSearch, setWebSearch] = useState(false);
  const [research, setResearch] = useState(false);
  const area = useRef(null);
  const picker = useRef(null);

  useLayoutEffect(() => {
    area.current.style.height = 'auto';
    area.current.style.height = `${Math.min(area.current.scrollHeight, 200)}px`;
  }, [text]);

  const attach = (list) => {
    const added = Array.from(list);
    if (!added.length) return;
    if (files.length + added.length > MAX_FILES) return onError(`You can attach up to ${MAX_FILES} files.`);
    if ([...files.map((f) => f.size), ...added.map((f) => f.size)].reduce((a, b) => a + b, 0) > MAX_MB * 1024 * 1024) {
      return onError(`Files can be up to ${MAX_MB} MB in total.`);
    }
    added.forEach((file) => {
      nextKey += 1;
      const key = nextKey;
      const set = (change) => setFiles((all) => all.map((f) => (f.key === key ? { ...f, ...change } : f)));
      setFiles((all) => [...all, { key, name: file.name, size: file.size, progress: 0 }]);
      uploadFile(file, (progress) => set({ progress }))
        .then((saved) => set({ saved }))
        .catch((e) => { setFiles((all) => all.filter((f) => f.key !== key)); onError(e.message); });
    });
    return area.current.focus();
  };

  useImperativeHandle(ref, () => ({
    attach,
    fill: (value) => { setText(value); area.current.focus(); },
    focus: () => area.current.focus(),
  }));

  const uploading = files.some((f) => !f.saved);
  const canSend = text.trim() && !uploading && !busy;
  const submit = async () => {
    if (!canSend) return;
    const draft = { text, files };
    setText('');
    setFiles([]);
    const sent = await onSend(text.trim(), files.map((f) => f.saved), webSearch, research && canResearch);
    if (sent !== false) setResearch(false);
    if (sent === false) { // never reached the server, so give the message back
      setText((now) => now || draft.text);
      setFiles((now) => (now.length ? now : draft.files));
    }
  };

  return (
    <div className="composer">
      {skill && (
        <button type="button" className="chip on skill-on" aria-label={`Turn off the skill ${skill.title}`} onClick={onClearSkill}>
          <Sparkles size={14} />Skill: {skill.title}{skill.guide && <em>(guide only)</em>}<X size={14} />
        </button>
      )}
      {files.length > 0 && (
        <div className="files">
          {files.map((f) => (
            <span className="file" key={f.key}>
              <span>{f.name}</span>
              {!f.saved && <small>{f.progress < 100 ? `${f.progress}%` : 'Reading…'}</small>}
              <IconButton label={`Remove ${f.name}`} onClick={() => setFiles((all) => all.filter((x) => x.key !== f.key))}><X size={14} /></IconButton>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={area}
        rows={1}
        aria-label="Message CTL AI"
        placeholder="Message CTL AI"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const pasted = Array.from(e.clipboardData.files);
          if (pasted.length) { e.preventDefault(); attach(pasted); }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
        }}
      />
      <div className="composer-row">
        <Menu label="Add files and tools" icon={<Plus size={20} />} up>
          {(close) => (
            <>
              <MenuItem icon={<Paperclip size={18} />} onClick={() => { close(); picker.current.click(); }}>Add photos and files</MenuItem>
              <MenuItem icon={<Globe size={18} />} onClick={() => { close(); setWebSearch(true); setResearch(false); area.current.focus(); }}>Search the web</MenuItem>
            </>
          )}
        </Menu>
        <input ref={picker} type="file" hidden multiple accept={ACCEPT} onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
        {webSearch && (
          <button type="button" className="chip on search-chip" aria-label="Turn off web search" onClick={() => setWebSearch(false)}><Globe size={14} /><span>Search</span><X size={14} /></button>
        )}
        {canResearch && (
          <button type="button" className="chip research-toggle" aria-label="Deep research" aria-pressed={research} title="A long report from many websites"
            onClick={() => { setResearch(!research); setWebSearch(false); area.current.focus(); }}><Microscope size={16} /><span>Deep research</span></button>
        )}
        <span className="grow" />
        {children}
        {busy
          ? <IconButton label="Stop" className="send" disabled={stopping} onClick={onStop}><Square size={14} fill="currentColor" /></IconButton>
          : <IconButton label="Send" className="send" disabled={!canSend} onClick={submit}><ArrowUp size={20} /></IconButton>}
      </div>
    </div>
  );
});

export default Composer;
