import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, MessageCircleDashed, PanelLeft, Sparkles, SquarePen } from 'lucide-react';
import useChat from './hooks/useChat';
import { api } from './services/api';
import AdminDialog from './components/AdminDialog';
import { Plugins } from './components/Connectors';
import Canvas from './components/Canvas';
import Composer from './components/Composer';
import { GuideDialog, SearchDialog, ShortcutsDialog } from './components/Dialogs';
import Message from './components/Message';
import ModelPicker from './components/ModelPicker';
import SettingsDialog from './components/SettingsDialog';
import { ShareDialog, SharedChat } from './components/Share';
import Sidebar from './components/Sidebar';
import SpacesDialog, { SpaceIcon } from './components/Spaces';
import TasksDialog from './components/TasksDialog';
import Templates from './components/Templates';
import { IconButton } from './components/ui';

const SpreadsheetPanel = lazy(() => import('./components/SpreadsheetPanel')); // its formula library is large
const isPhone = () => window.matchMedia('(max-width: 768px)').matches;

function savedModel() {
  try {
    const value = JSON.parse(localStorage.getItem('model'));
    if (value?.provider) return { effort: 'medium', ...value };
  } catch { /* fall through to the default */ }
  return { provider: localStorage.getItem('selectedModel') || 'groq', model: undefined, effort: 'medium' };
}

export default function App() {
  // A share link pasted into an open tab only changes the part after #, which does not load the page again.
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener('hashchange', reload);
    return () => window.removeEventListener('hashchange', reload);
  }, []);
  const share = /^#share=([\w-]+)$/.exec(window.location.hash)?.[1];
  return share ? <SharedChat id={share} /> : <Main />;
}

function Main() {
  const [me, setMe] = useState(null);
  const [chats, setChats] = useState([]);
  const [models, setModels] = useState({});
  const [model, setModel] = useState(savedModel);
  const [skill, setSkill] = useState(null); // stays on until removed, or another chat is opened
  const [sidebar, setSidebar] = useState(() => !isPhone());
  const [dialog, setDialog] = useState(null);
  const [sharing, setSharing] = useState(null);
  const [spaces, setSpaces] = useState([]);
  const [spaceId, setSpaceId] = useState(null); // the project or assistant for the next new chat
  const [temporary, setTemporary] = useState(false);
  const [toast, setToast] = useState('');
  const [dragging, setDragging] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [away, setAway] = useState(false);
  const scroller = useRef(null);
  const composer = useRef(null);
  const follow = useRef(true);
  const toastBox = useRef(null);
  const drafts = useRef({});

  const notify = useCallback((text) => setToast(text), []);
  useEffect(() => {
    if (!toast) return undefined;
    // A popover opened last sits above any open dialog.
    toastBox.current.showPopover?.();
    const timer = setTimeout(() => setToast(''), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadChats = useCallback(() => api('/sessions').then((d) => setChats(d.sessions)).catch((e) => notify(e.message)), [notify]);
  const [canvas, setCanvas] = useState(null); // { id, revision }
  const canvasBox = useRef(null);
  const [filePanel, setFilePanel] = useState(null); // file object for SpreadsheetPanel
  const showCanvas = useCallback(({ id }) => { setFilePanel(null); setCanvas((c) => ({ id, revision: (c?.id === id ? c.revision : 0) + 1 })); }, []);
  const showFile = useCallback((file) => { setCanvas(null); setFilePanel(file); }, []);
  const { chat, path, busy, error, status, open, send, regenerate, stop, show, rate } = useChat({ model: useMemo(() => ({ ...model, skill: skill?.name }), [model, skill]), onChange: loadChats, onError: notify, onCanvas: showCanvas, onFile: showFile });

  const loadSpaces = useCallback(() => api('/spaces').then((d) => setSpaces(d.spaces)).catch((e) => notify(e.message)), [notify]);

  useEffect(() => {
    loadChats();
    loadSpaces();
    api('/me').then(setMe).catch((e) => notify(e.message));
    api('/available-models').then((list) => {
      setModels(list);
      setModel((m) => {
        const provider = list[m.provider] ? m.provider : Object.keys(list)[0];
        const all = list[provider]?.all || [];
        const found = all.find((x) => x.id === m.model) || all.find((x) => x.is_default) || all[0];
        return { provider, model: found?.id, effort: m.effort };
      });
    }).catch(() => notify('Could not load the list of models.'));
  }, [loadChats, loadSpaces, notify]);
  useEffect(() => { if (model.model) localStorage.setItem('model', JSON.stringify(model)); }, [model]);

  // Keep the newest text in view, unless the reader has scrolled up.
  useEffect(() => {
    if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [path, status, error]);
  const onScroll = (e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    follow.current = scrollHeight - scrollTop - clientHeight < 80;
    setAway(!follow.current);
  };

  const openChat = useCallback((id) => {
    follow.current = true;
    setSkill(null);
    setTemporary(false);
    setSpaceId(null);
    setCanvas(null);
    setFilePanel(null);
    open(id);
    if (isPhone()) setSidebar(false);
  }, [open]);
  const newChat = useCallback(() => { openChat(null); composer.current?.focus(); }, [openChat]);

  useEffect(() => {
    const onKey = (e) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (ctrl && !e.shiftKey && key === 'k') { e.preventDefault(); setDialog('search'); }
      else if (ctrl && e.shiftKey && key === 'o') { e.preventDefault(); setDialog(null); newChat(); }
      else if (ctrl && key === '/') { e.preventDefault(); setDialog('shortcuts'); }
      else if (key === 'escape' && busy && !document.querySelector('dialog[open]')) stop();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, newChat, stop]);

  const versions = useMemo(() => {
    const groups = {};
    chat.messages.forEach((m) => { const k = `${m.parent_id}|${m.role}`; (groups[k] = groups[k] || []).push(m.id); });
    return (m) => groups[`${m.parent_id}|${m.role}`] || [m.id];
  }, [chat.messages]);
  const edit = useCallback(async (m, text) => {
    follow.current = true;
    drafts.current[m.id] = text;
    if (await send(text, m.files?.filter((f) => f.id) || [], { parentId: m.parent_id })) delete drafts.current[m.id];
  }, [send]);
  const reload = useCallback(() => open(chat.id), [open, chat.id]);
  const again = useCallback((userId) => { follow.current = true; regenerate(userId); }, [regenerate]);

  // Save the document first, so the AI sees the user's newest words.
  const ask = async (text, files, webSearch, research) => {
    if (canvasBox.current && !(await canvasBox.current.flush())) return false;
    follow.current = true;
    if (research) {
      if (files.length) notify('Deep research uses the web only. Attached files are not read.');
      else if (skill) notify('Deep research does not use skills.');
      setPlanning(true);
      try {
        const { session_id: id } = await api('/research', 'POST', { question: text, ...model, session_id: chat.id || undefined, space_id: spaceId || undefined });
        await open(id);
        loadChats();
        return true;
      } catch (e) {
        notify(e.message);
        return false;
      } finally { setPlanning(false); }
    }
    return send(text, files, { webSearch, temporary, spaceId, canvasId: canvas?.id });
  };

  const lastMessage = path[path.length - 1];
  const empty = !chat.id && !path.length;
  const space = spaces.find((s) => s.id === (chat.id ? chat.spaceId : spaceId));
  const projects = useMemo(() => spaces.filter((s) => s.kind === 'project'), [spaces]);
  const openSpace = (s) => { newChat(); setSpaceId(s.id); };
  const hasFiles = (e) => Array.from(e.dataTransfer.types).includes('Files');
  const dialogProps = { onClose: () => setDialog(null) };

  return (
    <div className={`app ${sidebar ? 'with-sidebar' : ''}`}>
      {sidebar && (
        <>
          <Sidebar
            chats={chats}
            projects={projects}
            currentId={chat.id}
            activeProject={space?.kind === 'project' ? space.id : null}
            name={me?.name}
            onOpen={openChat}
            onProject={openSpace}
            onNew={newChat}
            onSearch={() => setDialog('search')}
            onSpaces={() => setDialog('spaces')}
            onSettings={() => setDialog('settings')}
            onPlugins={() => setDialog('plugins')}
            onTasks={() => setDialog('tasks')}
            onShare={setSharing}
            onAdmin={me?.admin ? () => setDialog('admin') : undefined}
            onShortcuts={() => setDialog('shortcuts')}
            onGuide={() => setDialog('guide')}
            onHide={() => setSidebar(false)}
            onChange={loadChats}
            onError={notify}
          />
          <button type="button" className="scrim" aria-label="Close sidebar" onClick={() => setSidebar(false)} />
        </>
      )}
      <main
        onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
        onDrop={(e) => { if (hasFiles(e)) { e.preventDefault(); setDragging(false); composer.current.attach(e.dataTransfer.files); } }}
      >
        <header className="top">
          {!sidebar && <IconButton label="Show sidebar" onClick={() => setSidebar(true)}><PanelLeft size={20} /></IconButton>}
          {space && <span className="space-tag"><SpaceIcon space={space} size={16} /><span className="ellipsis">{space.name}</span></span>}
          <span className="grow" />
          {(empty || chat.temporary) && (
            <IconButton label={temporary || chat.temporary ? 'Temporary chat is on' : 'Temporary chat'} aria-pressed={temporary || chat.temporary} disabled={!empty} onClick={() => setTemporary(!temporary)}><MessageCircleDashed size={20} /></IconButton>
          )}
          {!sidebar && <IconButton label="New chat" onClick={newChat}><SquarePen size={20} /></IconButton>}
        </header>
        <div className={`scroll ${empty ? 'empty' : ''}`} ref={scroller} onScroll={onScroll}>
          {empty ? (
            <h1>{!temporary && !space && <Sparkles size={34} />}{temporary ? 'Temporary chat' : space?.name || 'What can I help with?'}{space?.description && !temporary && <small>{space.description}</small>}{temporary && <small>This chat stays out of your history and memory. It is deleted after a day.</small>}</h1>
          ) : (
            <div className="column">
              {path.map((m) => (
                <Message
                  key={m.id === 'pending' || m.id === 'live' ? `${m.id}-${m.role}` : m.id}
                  message={m}
                  versions={versions(m)}
                  busy={busy}
                  status={m.id === 'live' ? status : ''}
                  drafts={drafts}
                  onEdit={edit}
                  onRegenerate={again}
                  onShow={show}
                  onRate={rate}
                  onCanvas={showCanvas}
                  onFile={showFile}
                  onReload={busy ? undefined : reload}
                />
              ))}
              {!busy && (error || lastMessage?.role === 'user') && (
                <div className="retry" role="alert">
                  <span>{error || 'This message has no answer yet.'}</span>
                  {lastMessage?.role === 'user' && <button type="button" className="btn" onClick={() => again(lastMessage.id)}>Try again</button>}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="bottom">
          {away && !empty && <IconButton label="Go to the newest message" className="to-end" onClick={() => { scroller.current.scrollTop = scroller.current.scrollHeight; }}><ArrowDown size={18} /></IconButton>}
          {planning && <p className="working pad" role="status">Preparing a plan<i /><i /><i /></p>}
          {empty && error && <p className="error" role="alert">{error}</p>}
          <Composer
            ref={composer}
            busy={busy || planning}
            stopping={planning || status === 'Stopping'}
            canResearch={!temporary && !chat.temporary}
            skill={skill}
            onClearSkill={() => setSkill(null)}
            onStop={stop}
            onError={notify}
            onSend={ask}
          >
            <ModelPicker models={models} value={model} onChange={setModel} />
          </Composer>
          {empty && !temporary && space ? (
            <div className="space-start">
              {space.starters.length > 0 && <div className="chips">{space.starters.map((s) => <button key={s} type="button" className="chip" onClick={() => composer.current.fill(s)}>{s}</button>)}</div>}
              {chats.filter((c) => c.spaceId === space.id).slice(0, 30).map((c) => <button key={c.sessionId} type="button" className="menu-item" onClick={() => openChat(c.sessionId)}><span className="ellipsis">{c.title}</span><small>{new Date(c.timestamp).toLocaleDateString()}</small></button>)}
            </div>
          ) : empty && !temporary ? <Templates onUse={(prompt) => composer.current.fill(prompt)} /> : <p className="note center">AI can make mistakes. Check important information.</p>}
        </div>
        {dragging && <div className="drop">Drop files here</div>}
      </main>
      {canvas && <Canvas key={canvas.id} ref={canvasBox} id={canvas.id} revision={canvas.revision} busy={busy} onAsk={(text) => ask(text, [])} onClose={() => setCanvas(null)} onTab={(tab) => setCanvas({ id: tab, revision: 0 })} notify={notify} />}
      {filePanel && <Suspense fallback={<aside className="canvas"><p className="note pad">Loading…</p></aside>}><SpreadsheetPanel key={filePanel.id} ref={canvasBox} file={filePanel} onClose={() => setFilePanel(null)} notify={notify} /></Suspense>}
      {dialog === 'search' && <SearchDialog {...dialogProps} chats={chats} onOpen={openChat} />}
      {sharing && <ShareDialog chat={sharing} notify={notify} onClose={() => setSharing(null)} />}
      {dialog === 'plugins' && <Plugins {...dialogProps} onSkillChange={setSkill} notify={notify} onSetUp={me?.admin ? () => setDialog('admin-connectors') : undefined} active={skill?.name} onUse={(chosen) => { setSkill(chosen); if (isPhone()) setSidebar(false); if (chosen) setTimeout(() => composer.current.focus()); }} />}
      {(dialog === 'admin' || dialog === 'admin-connectors') && <AdminDialog initialTab={dialog === 'admin-connectors' ? 'Connectors' : undefined} onClose={() => { setDialog(null); loadSpaces(); }} notify={notify} />}
      {dialog === 'tasks' && <TasksDialog {...dialogProps} model={model} onOpen={openChat} notify={notify} />}
      {dialog === 'spaces' && <SpacesDialog {...dialogProps} spaces={spaces} onOpen={openSpace} onChange={() => { loadSpaces(); loadChats(); }} notify={notify} />}
      {dialog === 'shortcuts' && <ShortcutsDialog {...dialogProps} />}
      {dialog === 'guide' && <GuideDialog {...dialogProps} />}
      {dialog === 'settings' && me && (
        <SettingsDialog {...dialogProps} settings={me.settings} setSettings={(settings) => setMe({ ...me, settings })} chats={chats} onChange={loadChats} onOpen={openChat} notify={notify} />
      )}
      <div role="status">{toast && <div className="toast" popover="manual" ref={toastBox} key={toast}>{toast}</div>}</div>
    </div>
  );
}
