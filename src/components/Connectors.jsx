import React, { useCallback, useEffect, useState } from 'react';
import { Check, Github, Plug, Plus, Slack, Trash2, Sparkles, ChevronDown, ChevronRight, Pencil, Link } from 'lucide-react';
import { api, callbackUrl } from '../services/api';
import { Confirm, Dialog, IconButton, Switch } from './ui';

const words = (name) => name.replace(/[_-]+/g, ' ');
// Characters that hide or reorder text must not change what a person believes they approve.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu; // eslint-disable-line no-control-regex
export const plain = (value) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2))
  .replace(HIDDEN, (c) => `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);

const STATUS = {
  running: 'Working…', done: 'Done', failed: 'This did not work', cancelled: 'Cancelled', expired: 'This request has expired',
  unknown: 'The result is not known. Please check in the other system before you try again.',
};

/** A change the AI prepared in another system. It shows exactly what is stored on the server and will be sent. */
export function ActionCard({ id }) {
  const [action, setAction] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/actions/${id}`).then(setAction).catch((e) => setError(e.message)); }, [id]);
  const decide = async (approve) => {
    setBusy(true);
    setError('');
    try { setAction(await api(`/actions/${id}`, 'POST', { approve })); } catch (e) {
      setError(e.message);
      api(`/actions/${id}`).then(setAction).catch(() => {});
    }
    setBusy(false);
  };
  if (!action) return error ? <p className="note">{error}</p> : null;
  return (
    <section className="research action" aria-label={`Action in ${action.connector}`}>
      <h3>{action.connector}: {words(action.tool)}</h3>
      <dl>{action.args.map(([k, v]) => <React.Fragment key={k}><dt>{plain(words(k))}</dt><dd>{plain(v)}</dd></React.Fragment>)}</dl>
      {action.status === 'pending' ? (
        <div className="row between">
          <small>{busy ? 'Working…' : 'Nothing is done until you approve. Approved actions are recorded for administrators.'}</small>
          <span className="row"><button type="button" className="btn" disabled={busy} onClick={() => decide(false)}>Cancel</button><button type="button" className="btn primary" disabled={busy} onClick={() => decide(true)}>Approve</button></span>
        </div>
      ) : <p role="status" className={['failed', 'unknown'].includes(action.status) ? 'error' : 'note'}>{STATUS[action.status]}{action.result && `: ${plain(action.result)}`}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** Opens the sign-in page of the other system in a new tab. The tab opens at once, so it is not blocked as a pop-up. */
async function signIn(id, notify) {
  const tab = window.open('', '_blank');
  try {
    const { url } = await api(`/connectors/${id}/connect`, 'POST', {});
    if (!tab) return notify('Please allow pop-ups for this site and try again.');
    tab.opener = null;
    tab.location.replace(url);
  } catch (e) {
    tab?.close();
    notify(e.message);
  }
  return undefined;
}

/** For systems where each person makes a token on the system's own page and pastes it here. */
function TokenDialog({ item, onDone, onClose, notify }) {
  const [busy, setBusy] = useState(false);
  const save = (e) => {
    e.preventDefault();
    setBusy(true);
    api(`/connectors/${item.id}/token`, 'POST', { token: new FormData(e.target).get('token') })
      .then(() => { notify(`${item.name} is connected.`); onDone(); onClose(); })
      .catch((err) => { notify(err.message); setBusy(false); });
  };
  return (
    <Dialog title={`Connect ${item.name}`} onClose={onClose} keepOpen>
      <p>1. <a href={item.token_page} target="_blank" rel="noopener noreferrer">Open {item.name}</a>, create a token and copy it.</p>
      <p className="spaced">2. Paste it here. It is stored encrypted and used only for you.</p>
      <form onSubmit={save}>
        <label className="spaced">Token<input type="password" name="token" autoComplete="new-password" required /></label>
        <div className="row end"><button type="submit" className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Connect'}</button></div>
      </form>
    </Dialog>
  );
}

/** Returns connect(item) and the window it may need. */
function useConnect(notify, onDone) {
  const [item, setItem] = useState(null);
  const connect = (c) => {
    if (!c.token_page) return signIn(c.id, notify);
    window.open(c.token_page, '_blank', 'noopener,noreferrer');
    return setItem(c);
  };
  return [connect, item && <TokenDialog item={item} notify={notify} onDone={onDone} onClose={() => setItem(null)} />];
}

/** Loads a list now and each time the person comes back from the sign-in tab. */
function useList(path, notify) {
  const [items, setItems] = useState(null);
  const load = useCallback(() => api(path).then((d) => setItems(d[path.split('/').pop()])).catch((e) => notify(e.message)), [path, notify]);
  useEffect(() => {
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);
  return [items, setItems, load];
}

export function MyConnectors({ notify }) {
  const [items, , load] = useList('/connectors', notify);
  const [leaving, setLeaving] = useState(null);
  const [connect, tokenDialog] = useConnect(notify, load);
  if (!items) return <p className="note">Loading…</p>;
  if (!items.length) return <p className="note">No systems are available yet. An administrator can add them.</p>;
  return (
    <>
      <p className="note">CTL AI uses your own account and sees only what you can see. It asks you before it changes anything.</p>
      <ul className="list">
        {items.map((c) => (
          <li key={c.id}>
            <span className="grow">{c.name} {c.connected && <small>Connected</small>}
              {c.description && <small className="block">{c.description}</small>}
              <small className="block">Can read: {c.can_read.map(words).join(', ') || 'nothing'}</small>
              <small className="block">Asks you first: {c.can_write.map(words).join(', ') || 'nothing'}</small>
            </span>
            {c.connected ? <button type="button" className="btn" onClick={() => setLeaving(c)}>Disconnect</button>
              : <button type="button" className="btn primary" onClick={() => connect(c)}>Connect</button>}
          </li>
        ))}
      </ul>
      {leaving && <Confirm title={`Disconnect ${leaving.name}?`} text="CTL AI deletes your sign-in and cancels actions that wait for approval." action="Disconnect" onConfirm={() => api(`/connectors/${leaving.id}`, 'DELETE').then(load).catch((e) => notify(e.message))} onClose={() => setLeaving(null)} />}
      {tokenDialog}
    </>
  );
}

const FIELDS = [
  ['name', 'Name'], ['description', 'What it is for', { required: false }], ['url', 'MCP server address', { type: 'url' }],
  ['authorize_url', 'Sign-in address', { type: 'url' }], ['token_url', 'Token address', { type: 'url' }], ['client_id', 'Client ID', { autoComplete: 'off' }],
  ['client_secret', 'Client secret', { type: 'password', autoComplete: 'new-password', required: false }], ['scopes', 'Permissions (scopes)', { required: false }],
];

// Systems whose addresses are public and fixed. With token_page each person pastes their own token;
// the others need a client ID and secret from an app registered there.
const PRESETS = [
  { name: 'GitHub', description: 'Read public GitHub repositories', url: 'https://api.githubcopilot.com/mcp/readonly', token_page: 'https://github.com/settings/personal-access-tokens/new?name=CTL+AI&expires_in=30' },
  { name: 'Slack', description: 'Search and read public Slack channels', url: 'https://mcp.slack.com/mcp', authorize_url: 'https://slack.com/oauth/v2_user/authorize', token_url: 'https://slack.com/api/oauth.v2.user.access', scopes: 'search:read.public,channels:history' },
];

const ICONS = { GitHub: Github, Slack };

function Manage({ item, setItems, reload, notify, onDelete }) {
  const [connect, tokenDialog] = useConnect(notify, reload);
  const [tools, setTools] = useState(item.tools);
  const saved = JSON.stringify(item.tools);
  const Icon = ICONS[item.name] || Plug;
  useEffect(() => setTools(JSON.parse(saved)), [saved]);
  const send = (path, method, body, message) => api(`/admin/connectors/${item.id}${path}`, method, body).then((d) => { setItems(d.connectors); if (message) notify(message); }).catch((e) => notify(e.message));
  const set = (hash, change) => setTools(tools.map((t) => (t.hash === hash ? { ...t, ...change } : t)));
  return (
    <section className="approval">
      <ul className="plugins">
        <li>
          <span className="plugin-icon"><Icon size={22} /></span>
          <span className="grow"><strong>{item.name}</strong><small className="block">{item.description}</small><small className="block">{item.url}</small></span>
          <IconButton label={`Delete ${item.name}`} onClick={() => onDelete(item)}><Trash2 size={16} /></IconButton>
        </li>
      </ul>
      <Switch label="People can use it" checked={item.enabled} onChange={(enabled) => send('', 'PATCH', { enabled })} />
      <div className="row">
        {!item.connected && <button type="button" className="btn" onClick={() => connect(item)}>Sign in to check it</button>}
        {tokenDialog}
        <button type="button" className="btn" disabled={!item.connected} onClick={() => send('/tools', 'POST', {})}>{tools.length ? 'Check for changes' : 'Load tools'}</button>
      </div>
      {tools.length > 0 && (
        <>
          <p className="note">Choose “Reads only” only when the tool cannot change or send anything. All other tools ask the person first.</p>
          <ul className="list">
            {tools.map((t) => (
              <li key={t.hash}><span className="grow">{words(t.name)}<small className="block">{plain(t.description)}</small></span>
                <select aria-label={`Permission for ${words(t.name)}`} value={!t.allowed ? 'off' : t.write ? 'write' : 'read'} onChange={(e) => set(t.hash, { allowed: e.target.value !== 'off', write: e.target.value !== 'read' })}>
                  <option value="off">Off</option><option value="read">Reads only</option><option value="write">Asks first</option>
                </select>
              </li>
            ))}
          </ul>
          <div className="row end"><button type="button" className="btn primary" disabled={JSON.stringify(tools) === saved} onClick={() => send('', 'PATCH', { tools }, 'Saved.')}>Save tools</button></div>
        </>
      )}
    </section>
  );
}

export function ManageConnectors({ notify }) {
  const [items, setItems, load] = useList('/admin/connectors', notify);
  const [adding, setAdding] = useState(null); // the values the new form starts with
  const [deleting, setDeleting] = useState(null);
  if (!items) return <p className="note">Loading…</p>;
  const add = (e) => {
    e.preventDefault();
    api('/admin/connectors', 'POST', Object.fromEntries(new FormData(e.target))).then((d) => { setItems(d.connectors); setAdding(null); }).catch((err) => notify(err.message));
  };
  return (
    <>
      {items.map((c) => <Manage key={c.id} item={c} setItems={setItems} reload={load} notify={notify} onDelete={setDeleting} />)}
      {!items.length && !adding && <p className="note">Connect a company system through its MCP server. Each person signs in with their own account.</p>}
      {adding ? (
        <form onSubmit={add}>
          {FIELDS.filter(([name]) => !adding.token_page || ['name', 'description', 'url'].includes(name)).map(([name, label, props]) => <label key={name}>{label}<input name={name} required defaultValue={adding[name]} {...props} /></label>)}
          {adding.token_page
            ? <><input type="hidden" name="token_page" value={adding.token_page} /><p className="note">No app or secret is needed. Each person connects with a token they make themselves.</p></>
            : <p className="note">Create an app for CTL AI in the other system first. Give it this return (callback) address: <code>{callbackUrl}</code></p>}
          <div className="row end"><button type="button" className="btn" onClick={() => setAdding(null)}>Cancel</button><button type="submit" className="btn primary">Add</button></div>
        </form>
      ) : (
        <ul className="plugins">
          {[...PRESETS.filter((p) => !items.some((c) => c.name === p.name)), { name: 'Another system', description: 'Any system with its own MCP server' }].map((p) => {
            const Icon = ICONS[p.name] || Plug;
            return (
              <li key={p.name}>
                <span className="plugin-icon"><Icon size={22} /></span>
                <span className="grow"><strong>{p.name}</strong><small className="block">{p.description}</small></span>
                <IconButton label={`Add ${p.name}`} onClick={() => setAdding(p.url ? p : {})}><Plus size={20} /></IconButton>
              </li>
            );
          })}
        </ul>
      )}
      {deleting && <Confirm title={`Delete ${deleting.name}?`} text="Everyone is disconnected and their sign-ins are deleted." action="Delete" onConfirm={() => api(`/admin/connectors/${deleting.id}`, 'DELETE').then((d) => setItems(d.connectors)).catch((e) => notify(e.message))} onClose={() => setDeleting(null)} />}
    </>
  );
}

/** Every system a person can connect with their own account, set up or not. */
export function Plugins({ notify, onSetUp, onUse, onSkillChange, active, onClose }) {
  const [items, , load] = useList('/connectors', notify);
  const [skills, , loadSkills] = useList('/skills', notify);
  const [editing, setEditing] = useState(null); // {} for a new skill of one's own
  const [linking, setLinking] = useState(''); // '', 'ask' or 'busy' while adding a skill from a link
  const [linked, setLinked] = useState(null); // the skills found behind a link
  const [filter, setFilter] = useState('');
  const [adds, setAdds] = useState({}); // by address: 'busy' or 'done'
  const findSkills = (e) => {
    e.preventDefault();
    setLinking('busy');
    setLinked(null);
    api('/skills/find', 'POST', Object.fromEntries(new FormData(e.target)))
      .then((found) => {
        if (found.skills.length === 1) {
          // single skill URL — add immediately without showing a list
          return addSkill(found.skills[0]).then(closeLink);
        }
        setLinked(found); setFilter(''); setLinking('ask');
      })
      .catch((err) => { notify(err.message); setLinking('ask'); });
  };
  const addSkill = async ({ url }) => {
    setAdds((a) => ({ ...a, [url]: 'busy' }));
    try {
      const { left_out: left, ...found } = await api('/skills/fetch', 'POST', { url });
      await api('/skills', 'POST', found);
      setAdds((a) => ({ ...a, [url]: 'done' }));
      loadSkills();
      notify(left?.length ? `Added to My skills. Too long to include: ${left.join(', ')}.` : 'Added to My skills.');
    } catch (err) {
      setAdds((a) => ({ ...a, [url]: undefined }));
      notify(err.message);
    }
  };
  const closeLink = () => { setLinking(''); setLinked(null); setAdds({}); };
  const matches = linked?.skills.filter((s) => s.title.toLowerCase().includes(filter.trim().toLowerCase()));
  const [removing, setRemoving] = useState(null);
  const saveSkill = (e) => {
    e.preventDefault();
    api(editing.name ? `/skills/${editing.name}` : '/skills', editing.name ? 'PATCH' : 'POST', Object.fromEntries(new FormData(e.target)))
      .then((saved) => { if (active === saved.name) onSkillChange(saved); setEditing(null); loadSkills(); notify('Skill saved.'); })
      .catch((err) => notify(err.message));
  };
  const removeSkill = () => api(`/skills/${removing.name}`, 'DELETE')
    .then(() => { if (active === removing.name) onSkillChange(null); loadSkills(); }).catch((e) => notify(e.message));
  const [query, setWords] = useState('');
  const [leaving, setLeaving] = useState(null);
  const [connect, tokenDialog] = useConnect(notify, load);
  const [opened, setOpened] = useState('');
  const found = skills?.filter((s) => `${s.title} ${s.description} ${s.name}`.toLowerCase().includes(query.trim().toLowerCase()));
  const skill = (s) => (
    <li key={s.name} className={s.vendor === 'mine' ? 'own' : undefined}>
      <span className="plugin-icon"><Sparkles size={22} /></span>
      <span className="grow"><strong>{s.title}</strong><small className="block">{s.description}</small>{s.guide && <small className="block"><em>Guide only</em></small>}</span>
      <span className="row">
        {s.vendor === 'mine' && <IconButton label={`Edit ${s.title}`} onClick={() => setEditing(s)}><Pencil size={16} /></IconButton>}
      {s.vendor === 'mine' && <IconButton label={`Delete ${s.title}`} onClick={() => setRemoving(s)}><Trash2 size={16} /></IconButton>}
      <button type="button" className="btn" aria-label={`Use ${s.title}`} aria-pressed={active === s.name} onClick={() => { onClose(); onUse(active === s.name ? null : s); }}>{active === s.name ? 'Active' : 'Use'}</button>
      </span>
    </li>
  );
  const all = items && [...items, ...PRESETS.filter((p) => !items.some((c) => c.name === p.name))];
  const shown = all?.filter((c) => `${c.name} ${c.description}`.toLowerCase().includes(query.trim().toLowerCase()));
  const add = (c) => {
    if (c.id) connect(c);
    else if (onSetUp) onSetUp();
    else notify(`An administrator has to set up ${c.name} first.`);
  };
  return (
    <Dialog title="Plugins" keepOpen={Boolean(editing || linking)} onClose={onClose} className="wide">
      <input type="search" aria-label="Search plugins" placeholder="Search plugins" value={query} onChange={(e) => setWords(e.target.value)} />
      <p className="note spaced">Connect your own account. CTL AI sees only what you can see, and asks before it changes anything.</p>
      {!shown && <p className="note spaced">Loading…</p>}
      <ul className="plugins">
        {shown?.map((c) => {
          const Icon = ICONS[c.name] || Plug;
          return (
            <li key={c.id || c.name}>
              <span className="plugin-icon"><Icon size={22} /></span>
              <span className="grow"><strong>{c.name}</strong><small className="block">{c.description}</small>{!c.id && <small className="block">Not set up yet</small>}</span>
              {c.connected
                ? <IconButton label={`Disconnect ${c.name}`} aria-pressed onClick={() => setLeaving(c)}><Check size={20} /></IconButton>
                : <IconButton label={`Connect ${c.name}`} onClick={() => add(c)}><Plus size={20} /></IconButton>}
            </li>
          );
        })}
      </ul>
      <h3>Skills</h3>
      <p className="note spaced">Ready instructions for a kind of work. “Guide only” needs scripts or another app, so CTL AI can explain the steps but cannot run them.</p>
      {editing ? (
        <form onSubmit={saveSkill} className="spaced">
          <label>Name<input name="title" required maxLength={80} defaultValue={editing.title} placeholder="Site visit report" /></label>
          <label>What it is for<input name="description" maxLength={200} defaultValue={editing.description} placeholder="Reports after a site visit" /></label>
          <label>Instructions<textarea name="instructions" required maxLength={20000} rows={8} defaultValue={editing.instructions}
            placeholder="Write the report with these headings: Site, Date, Observations, Actions. Keep it under one page. Ask me for anything that is missing." /></label>
          <div className="row end"><button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button><button type="submit" className="btn primary">Save skill</button></div>
        </form>
      ) : linking ? (
        <div className="spaced">
          <form onSubmit={findSkills}>
            <label>Link to a skill or a GitHub repository<input type="url" name="url" required maxLength={1000} placeholder="https://github.com/owner/repository" /></label>
            {linking === 'busy' && <p className="note loading" role="status"><span className="spinner" />Looking for skills…</p>}
            <div className="row end"><button type="button" className="btn" disabled={linking === 'busy'} onClick={closeLink}>{linked ? 'Done' : 'Cancel'}</button><button type="submit" className="btn primary" disabled={linking === 'busy'}>Find skills</button></div>
          </form>
          {linked && (
            <>
              <p className="note spaced">{linked.skills.length} {linked.skills.length === 1 ? 'skill' : 'skills'} found{linked.incomplete && ' (the list is not complete)'}. Skills steer the AI, so add only from sources you trust.</p>
              {linked.skills.length > 1 && <input type="search" aria-label="Search these skills" placeholder="Search these skills" value={filter} onChange={(e) => setFilter(e.target.value)} />}
              <ul className="list linked">
                {matches.slice(0, 100).map((s) => (
                  <li key={s.url}>
                    <a className="grow" href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a>
                    <button type="button" className="btn" aria-label={`Add ${s.title}`} disabled={!!adds[s.url]} onClick={() => addSkill(s)}>
                      {adds[s.url] === 'busy' ? <span className="spinner small" /> : adds[s.url] ? 'Added' : 'Add'}</button>
                  </li>
                ))}
              </ul>
              {matches.length > 100 && <p className="note">Showing 100 of {matches.length}. Search to find the others.</p>}
            </>
          )}
        </div>
      ) : (
        <div className="row">
          <button type="button" className="btn primary own-new" onClick={() => setEditing({})}><Plus size={16} />Create your own skill</button>
          <button type="button" className="btn own-new" onClick={() => setLinking('ask')}><Link size={16} />Add from link</button>
        </div>
      )}
      {!editing && !linking && found?.some((s) => s.vendor === 'mine') && <><h4>My skills</h4><ul className="plugins">{found.filter((s) => s.vendor === 'mine').map(skill)}</ul></>}
      {!skills && <p className="note loading" role="status"><span className="spinner" />Loading skills…</p>}
      {skills && <h4>Ready to use</h4>}
      <ul className="plugins">{found?.filter((s) => s.featured).map(skill)}</ul>
      {removing && <Confirm title={`Delete ${removing.title}?`} text="This skill is deleted for good." action="Delete" onConfirm={removeSkill} onClose={() => setRemoving(null)} />}
      {[['openai', 'OpenAI'], ['anthropic', 'Claude'], ['google', 'Google Gemini and Cloud']].map(([id, label]) => {
        const group = found?.filter((s) => !s.featured && s.vendor === id);
        if (!group?.length) return null;
        const show = !!query.trim() || opened === id;
        return (
          <React.Fragment key={id}>
            <button type="button" className="btn skill-group" aria-expanded={show} onClick={() => setOpened(show ? '' : id)}>{label} ({group.length})<span className="grow" />{show ? <ChevronDown size={18} /> : <ChevronRight size={18} />}</button>
            {show && <ul className="plugins">{group.map(skill)}</ul>}
          </React.Fragment>
        );
      })}
      {leaving && <Confirm title={`Disconnect ${leaving.name}?`} text="CTL AI deletes your sign-in and cancels actions that wait for approval." action="Disconnect" onConfirm={() => api(`/connectors/${leaving.id}`, 'DELETE').then(load).catch((e) => notify(e.message))} onClose={() => setLeaving(null)} />}
      {tokenDialog}
    </Dialog>
  );
}
