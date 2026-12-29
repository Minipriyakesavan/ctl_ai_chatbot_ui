import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, Trash2, TrendingUp, Zap } from 'lucide-react';
import { api } from '../services/api';
import { MyConnectors } from './Connectors';
import { PROVIDERS } from './ModelPicker';
import { Confirm, Dialog, IconButton, Switch } from './ui';

const TABS = ['General', 'Personalisation', 'Memory', 'Connectors', 'Archived chats', 'Token usage'];

function General({ settings, save }) {
  const [temperature, setTemperature] = useState(settings.temperature);
  return (
    <>
      <label>Creativity: {temperature}
        <input type="range" min="0" max="1" step="0.1" value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} onPointerUp={() => save({ temperature })} onKeyUp={() => save({ temperature })} />
        <small>Lower is more predictable, higher is more varied. Some newer models, including Claude, do not use this setting.</small>
      </label>
    </>
  );
}

function Personalisation({ settings, save }) {
  const [about, setAbout] = useState(settings.about);
  const [style, setStyle] = useState(settings.style);
  const changed = about !== settings.about || style !== settings.style;
  return (
    <>
      <Switch label="Use these instructions" checked={settings.instructions_on} onChange={(v) => save({ instructions_on: v })} />
      <label>About you<textarea rows={4} maxLength={1500} placeholder="For example: I am a geotechnical engineer in Ohio." value={about} onChange={(e) => setAbout(e.target.value)} /></label>
      <label>How should CTL AI reply?<textarea rows={4} maxLength={1500} placeholder="For example: Keep it short and use metric units." value={style} onChange={(e) => setStyle(e.target.value)} /></label>
      <div className="row end"><button type="button" className="btn primary" disabled={!changed} onClick={() => save({ about, style }, 'Saved. This applies to your next message.')}>Save</button></div>
    </>
  );
}

function Memory({ settings, save, notify }) {
  const [items, setItems] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const load = useCallback(() => api('/memories').then((d) => setItems(d.memories)).catch((e) => notify(e.message)), [notify]);
  useEffect(() => { load(); }, [load]);
  const remove = (id) => api(`/memories${id ? `/${id}` : ''}`, 'DELETE').then(load).catch((e) => notify(e.message));
  return (
    <>
      <Switch label="Use memory" hint="CTL AI remembers useful facts you share and uses them in new chats." checked={settings.memory_on} onChange={(v) => save({ memory_on: v })} />
      <ul className="list">
        {(items || []).map((m) => <li key={m.id}><span>{m.text}</span><IconButton label={`Delete memory: ${m.text}`} onClick={() => remove(m.id)}><Trash2 size={16} /></IconButton></li>)}
      </ul>
      {items && !items.length && <p className="note">Nothing saved yet. Try “Remember that I prefer metric units.”</p>}
      {items?.length > 0 && <div className="row end"><button type="button" className="btn danger" onClick={() => setConfirming(true)}>Delete all</button></div>}
      {confirming && <Confirm title="Delete all memories?" text="CTL AI will forget everything it saved about you. Your chats stay." action="Delete all" onConfirm={() => remove()} onClose={() => setConfirming(false)} />}
    </>
  );
}

function Archived({ chats, onChange, onOpen, notify }) {
  const list = chats.filter((c) => c.archived);
  if (!list.length) return <p className="note">You have no archived chats.</p>;
  return (
    <ul className="list">
      {list.map((c) => (
        <li key={c.sessionId}>
          <button type="button" className="link ellipsis" onClick={() => onOpen(c.sessionId)}>{c.title}</button>
          <button type="button" className="btn" onClick={() => api(`/sessions/${c.sessionId}`, 'PATCH', { archived: false }).then(onChange).catch((e) => notify(e.message))}>Restore</button>
        </li>
      ))}
    </ul>
  );
}

const short = (v = 0) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(2)}K` : v.toLocaleString());

function UsageCard({ title, icon, data }) {
  return (
    <section className="usage-card">
      <h3><span className="logo">{icon}</span>{title}</h3>
      {Object.entries(PROVIDERS).map(([id, name]) => <p key={id} className={`use-${id}`}>{name}<strong>{short(data[id]?.total_tokens)}</strong></p>)}
      <p className="use-total">Total<strong>{short(data.combined.total_tokens)}</strong></p>
    </section>
  );
}

function BudgetForm({ budget, save, onSaved }) {
  const [amount, setAmount] = useState(String(budget.limit));
  const submit = (e) => { e.preventDefault(); save({ budget: Number(amount) }, 'Monthly limit saved.').then(onSaved); };
  return (
    <form onSubmit={submit}>
      <label htmlFor="budget">Monthly limit in dollars, for OpenAI and for Claude each</label>
      <div className="row budget">
        <input id="budget" type="number" min="1" max={budget.max} step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button type="submit" className="btn primary" disabled={Number(amount) === budget.limit}>Save</button>
      </div>
    </form>
  );
}

function Usage({ save, notify }) {
  const [data, setData] = useState(null);
  const load = useCallback(() => api('/token-usage/stats').then((d) => setData(d.data)).catch((e) => notify(e.message)), [notify]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <p className="note">Loading…</p>;
  return (
    <>
      {data.budget?.limit > 0 && <BudgetForm key={data.budget.limit} budget={data.budget} save={save} onSaved={load} />}
      {data.budget?.limit > 0 && <p>{['openai', 'claude'].map((id) => <strong key={id}>{PROVIDERS[id]}: ${data.budget[id].toFixed(2)} of ${data.budget.limit.toFixed(2)} used this month.<br /></strong>)}It resets on the 1st. Gemini and Groq are not limited.</p>}
      <UsageCard title="Today's Usage" icon={<Calendar size={20} />} data={data.today} />
      <UsageCard title="Total Usage" icon={<TrendingUp size={20} />} data={data.overall} />
      <div className="center"><button type="button" className="btn" onClick={load}><Zap size={16} /> Refresh usage data</button></div>
    </>
  );
}

export default function SettingsDialog({ settings, setSettings, chats, onChange, onOpen, notify, onClose }) {
  const [tab, setTab] = useState(TABS[0]);
  const save = (changes, message) => api('/me', 'PATCH', changes)
    .then((d) => { setSettings(d.settings); if (message) notify(message); }).catch((e) => notify(e.message));
  return (
    <Dialog title="Settings" onClose={onClose} className="wide">
      <div className="settings">
        <div className="tabs" role="group" aria-label="Settings sections">{TABS.map((t) => <button type="button" key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>{t}</button>)}</div>
        <div className="tab-body">
          {tab === 'General' && <General {...{ settings, save }} />}
          {tab === 'Personalisation' && <Personalisation {...{ settings, save }} />}
          {tab === 'Memory' && <Memory {...{ settings, save, notify }} />}
          {tab === 'Connectors' && <MyConnectors notify={notify} />}
          {tab === 'Archived chats' && <Archived {...{ chats, onChange, notify }} onOpen={(id) => { onOpen(id); onClose(); }} />}
          {tab === 'Token usage' && <Usage save={save} notify={notify} />}
        </div>
      </div>
    </Dialog>
  );
}
