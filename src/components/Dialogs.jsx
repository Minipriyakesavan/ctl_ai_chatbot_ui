import React, { useEffect, useState } from 'react';
import { api } from '../services/api';
import { Dialog } from './ui';

export const SHORTCUTS = [
  ['Search chats', 'Ctrl + K'], ['New chat', 'Ctrl + Shift + O'], ['Show shortcuts', 'Ctrl + /'],
  ['Stop the answer', 'Esc'], ['Send', 'Enter'], ['New line', 'Shift + Enter'],
];

export function ShortcutsDialog({ onClose }) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} className="small">
      <dl className="shortcuts">{SHORTCUTS.map(([name, keys]) => <div key={name}><dt>{name}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
    </Dialog>
  );
}

export function SearchDialog({ chats, onOpen, onClose }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const words = query.trim();
    if (!words) { setFound(null); return undefined; }
    let current = true;
    const timer = setTimeout(() => api(`/sessions?q=${encodeURIComponent(words)}`)
      .then((d) => { if (current) { setFound(d.sessions); setError(''); } })
      .catch((e) => current && setError(e.message)), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [query]);
  const list = found || chats.filter((c) => !c.archived).slice(0, 10);
  return (
    <Dialog title="Search chats" onClose={onClose}>
      <input autoFocus aria-label="Search chats" placeholder="Search titles and messages" value={query} onChange={(e) => setQuery(e.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="results">
        {list.map((c) => (
          <button type="button" key={c.sessionId} className="menu-item" onClick={() => { onOpen(c.sessionId); onClose(); }}>
            <span className="ellipsis">{c.title}</span><small>{new Date(c.timestamp).toLocaleDateString()}</small>
          </button>
        ))}
        {!list.length && <p className="note">No chats found.</p>}
      </div>
    </Dialog>
  );
}

const GUIDE = [
  ['Ask anything', 'Type a message and press Enter. Choose the AI model next to the Send button.'],
  ['Add files', 'Drop files anywhere, paste an image, or press +. You can add 5 files, up to 25 MB in total: PDF, Word, Excel, PowerPoint, text, code and images.'],
  ['Create files', 'Ask for a PDF, Word, Excel or PowerPoint file. A download button appears under the answer.'],
  ['Write together', 'Ask for a letter, report or program and it opens beside the chat. Edit it yourself, or select some text and say how it should change. Earlier versions are kept.'],
  ['Pictures and data', 'Ask for a picture, or add a spreadsheet and ask for totals and charts. The calculation runs in a closed space at OpenAI, and you can open the code it used.'],
  ['Search the web', 'CTL AI searches by itself when it needs recent facts. Press + and Search the web to make sure it does. Open the numbers in the answer to see each source.'],
  ['Deep research', 'Press Deep research below the message box for a long report from many websites. You check the plan first, then you can close the page.'],
  ['Scheduled tasks', 'Open your name at the bottom left and choose Scheduled tasks, for example a summary every Monday at 9:00.'],
  ['Connectors', 'Open Plugins in the sidebar to let CTL AI read company systems with your own account. It asks you before it changes anything.'],
  ['Skills', 'Open Plugins in the sidebar and press Use beside a skill, or create your own. It stays on for this chat until you remove it above the message box.'],
  ['Change your mind', 'Edit a message you sent, or press Try again. Earlier versions are kept; use the arrows to go back.'],
  ['Make it yours', 'In Settings, tell CTL AI about you and how you like answers. You can see and delete everything it remembers.'],
  ['Projects and assistants', 'A project keeps the chats, files and instructions of one job together. An assistant is a helper you set up once and can share.'],
  ['Share a chat', 'Open the menu next to a chat and choose Share. Colleagues with the link can read a copy. You can delete the link at any time.'],
  ['Diagrams and pages', 'Ask for a flowchart or a small web page. Press Preview above the code to see it.'],
  ['Temporary chat', 'Temporary chats stay out of your history and memory, and are deleted after a day.'],
  ['Check important facts', 'AI can make mistakes. Check numbers, designs and safety information before you use them.'],
];

export function GuideDialog({ onClose }) {
  return (
    <Dialog title="User guide" onClose={onClose}>
      {GUIDE.map(([title, text]) => <section className="guide" key={title}><h3>{title}</h3><p>{text}</p></section>)}
    </Dialog>
  );
}
