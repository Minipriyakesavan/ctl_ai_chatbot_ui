import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, streamChat } from '../services/api';

const EMPTY = { id: null, title: '', temporary: false, spaceId: null, messages: [], leaf: null };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function pathTo(messages, leaf) {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const path = [];
  while (byId.has(leaf)) {
    const message = byId.get(leaf);
    byId.delete(leaf);
    path.unshift(message);
    leaf = message.parent_id;
  }
  return path;
}

const fromServer = (data) => ({
  id: data.session_id, title: data.title, temporary: data.temporary, spaceId: data.space_id, messages: data.messages, leaf: data.active_leaf,
});

/** The open chat: loading, sending, editing, regenerating, stopping and switching versions. */
export default function useChat({ model, onChange, onError, onCanvas, onFile }) {
  const [chat, setChat] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('');
  const now = useRef(chat); // lets the actions below stay the same while an answer streams in
  now.current = chat;
  const run = useRef(null); // the answer in progress: { controller, chatId, stopped }
  const queued = useRef(null); // next message to send once the current one finishes

  const open = useCallback(async (id) => {
    queued.current = null;
    run.current?.controller.abort();
    run.current = null;
    setBusy(false);
    setError(null);
    setChat(id ? { ...EMPTY, id } : EMPTY);
    if (!id) return;
    try {
      const data = await api(`/sessions/${id}`);
      setChat((c) => (c.id === id ? fromServer(data) : c));
    } catch (e) {
      setChat((c) => (c.id === id ? EMPTY : c));
      onError(e.message);
    }
  }, [onError]);

  const start = useCallback(async (body, pending) => {
    const chat = now.current;
    const current = { controller: new AbortController(), chatId: chat.id, stopped: false };
    run.current = current;
    const active = () => run.current === current;
    const before = chat.leaf;
    const known = new Set(chat.messages.map((m) => m.id));
    const live = { id: 'live', role: 'assistant', content: '', thinking: '', steps: [], sources: [], files: [], status: 'streaming' };
    const patch = (change) => active() && setChat((c) => ({
      ...c, messages: c.messages.map((m) => (m.id === 'live' ? { ...m, ...change(m) } : m)),
    }));

    setBusy(true);
    setError(null);
    setStatus('Thinking');
    setChat((c) => {
      const messages = c.messages.filter((m) => m.id !== 'live' && m.id !== 'pending');
      const parent = pending ? 'pending' : body.regenerate;
      return { ...c, messages: [...messages, ...(pending ? [pending] : []), { ...live, parent_id: parent }], leaf: 'live' };
    });

    const fail = (message, saved, unsent) => active() && (setError(message), setChat((c) => {
      const old = c.messages.find((m) => m.id === 'live');
      const messages = c.messages.filter((m) => m.id !== 'live' && !(unsent && m.id === 'pending'));
      // Nothing new was saved, so go back to what was on screen.
      const leaf = unsent || body.regenerate ? before : old?.parent_id;
      return { ...c, messages: saved ? [...messages, saved] : messages, leaf: saved ? saved.id : leaf ?? null };
    }));

    const opened = new Set();
    let started = false;
    let finished = false;
    try {
      await streamChat({ ...body, ...model, session_id: chat.id || undefined }, current.controller.signal, (event) => {
        if (!active()) return;
        if (event.type === 'start') {
          started = true;
          current.chatId = event.session_id;
          setChat((c) => ({
            ...c,
            id: event.session_id,
            temporary: c.temporary || Boolean(body.temporary),
            spaceId: c.spaceId || body.space_id || null,
            messages: c.messages.map((m) => (m.id === 'pending' ? event.message
              : m.id === 'live' ? { ...m, parent_id: event.message.id } : m)),
          }));
          onChange();
        } else if (event.type === 'text') {
          setStatus('');
          patch((m) => ({ content: m.content + event.text }));
        } else if (event.type === 'thinking') patch((m) => ({ thinking: m.thinking + event.text }));
        else if (event.type === 'status') setStatus(event.text);
        else if (event.type === 'tool_start') {
          setStatus(event.label);
          patch((m) => ({ steps: [...m.steps, { label: event.label, detail: event.detail, ok: null }] }));
        } else if (event.type === 'tool_end') {
          setStatus('Thinking');
          patch((m) => ({ steps: m.steps.map((s, i) => (i === m.steps.length - 1 ? { ...s, ok: event.ok, code: event.code } : s)) }));
        } else if (event.type === 'results') {
          patch(() => ({ sources: event.sources, files: event.files, canvases: event.canvases, actions: event.actions }));
          event.canvases?.slice(-1).forEach(onCanvas);
          // Every result lists all files so far, so open only a new one.
          const sheet = event.files?.filter((f) => /\.xlsx$/i.test(f.name) && !opened.has(f.id)).pop();
          event.files?.forEach((f) => opened.add(f.id));
          if (sheet) onFile(sheet);
        }
        else if (event.type === 'done') {
          finished = true;
          setBusy(false);
          setChat((c) => ({
            ...c, messages: c.messages.map((m) => (m.id === 'live' ? event.message : m)), leaf: event.message.id,
          }));
          onChange();
        } else if (event.type === 'title') {
          setChat((c) => ({ ...c, title: event.title }));
          onChange();
        } else if (event.type === 'error') {
          finished = true;
          fail(event.error, event.message);
        }
      });
      if (!finished) fail('The connection was interrupted. Please try again.');
    } catch (e) {
      if (!current.stopped) fail(e.message, null, !started);
      else if (active() && current.chatId) {
        // The server saves the partial answer a moment after we disconnect.
        for (let i = 0; i < 5 && active(); i += 1) {
          await wait(400); // eslint-disable-line no-await-in-loop
          const data = await api(`/sessions/${current.chatId}`).catch(() => null); // eslint-disable-line no-await-in-loop
          const isNew = data && !known.has(data.active_leaf);
          started = started || isNew;
          const saved = isNew && data.messages.find((m) => m.id === data.active_leaf)?.role === 'assistant';
          if (active() && data && (saved || i === 4)) {
            setChat(fromServer(data));
            break;
          }
        }
        onChange();
      } else if (active()) fail('Stopped before the message was sent.', null, true);
      return started;
    } finally {
      if (active()) {
        run.current = null;
        setBusy(false);
        setStatus('');
      }
    }
    return true;
  }, [model, onChange, onCanvas, onFile]);

  const send = useCallback((question, files, options = {}) => {
    if (busy) {
      queued.current = { question, files, options };
      return Promise.resolve(false);
    }
    const parent = 'parentId' in options ? options.parentId : now.current.leaf;
    const pending = { id: 'pending', role: 'user', content: question, files, parent_id: parent };
    return start({
      question, files: files.map((f) => f.id), parent_id: parent,
      web_search: options.webSearch, temporary: options.temporary, space_id: options.spaceId, canvas_id: options.canvasId,
    }, pending);
  }, [busy, start]);

  useEffect(() => {
    if (busy || !queued.current) return;
    const q = queued.current;
    queued.current = null;
    const parent = 'parentId' in q.options ? q.options.parentId : now.current.leaf;
    start({
      question: q.question, files: q.files.map((f) => f.id), parent_id: parent,
      web_search: q.options.webSearch, temporary: q.options.temporary,
      space_id: q.options.spaceId, canvas_id: q.options.canvasId,
    }, { id: 'pending', role: 'user', content: q.question, files: q.files, parent_id: parent });
  }, [busy, start]);

  const regenerate = useCallback((userId) => start({ regenerate: userId }), [start]);

  const stop = useCallback(() => {
    if (!run.current) return;
    run.current.stopped = true;
    run.current.controller.abort();
    setStatus('Stopping');
  }, []);

  const show = useCallback(async (messageId) => {
    try {
      const data = await api(`/sessions/${chat.id}`, 'PATCH', { show_message: messageId });
      setChat((c) => (c.id === chat.id ? { ...c, leaf: data.active_leaf } : c));
    } catch (e) { onError(e.message); }
  }, [chat.id, onError]);

  const rate = useCallback(async (messageId, rating, comment = '') => {
    try {
      await api(`/sessions/${chat.id}/messages/${messageId}/feedback`, 'PUT', { rating, comment });
      setChat((c) => ({ ...c, messages: c.messages.map((m) => (m.id === messageId ? { ...m, rating } : m)) }));
    } catch (e) { onError(e.message); }
  }, [chat.id, onError]);

  const path = useMemo(() => pathTo(chat.messages, chat.leaf), [chat.messages, chat.leaf]);
  return { chat, path, busy, error, status, open, send, regenerate, stop, show, rate };
}
