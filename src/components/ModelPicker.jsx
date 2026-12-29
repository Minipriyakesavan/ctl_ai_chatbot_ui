import React, { useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { Menu } from './ui';

export const PROVIDERS = { openai: 'OpenAI', groq: 'Groq', claude: 'Claude', gemini: 'Gemini' };

const EFFORTS = { low: 'Low', medium: 'Medium', high: 'High' };

export default function ModelPicker({ models, value, onChange }) {
  const [showAll, setShowAll] = useState({});
  const last = useRef({}); // the model last used with each provider
  const { all = [], featured = all } = models[value.provider] || {};
  const current = all.find((m) => m.id === value.model);
  const name = PROVIDERS[value.provider];
  const efforts = current?.efforts || [];
  const effort = value.effort || 'medium';
  const pick = (provider, model) => { last.current[value.provider] = value.model; onChange({ provider, model, effort }); };
  const pickProvider = (id) => {
    const list = models[id].all;
    pick(id, last.current[id] || (list.find((m) => m.is_default) || list[0])?.id);
  };
  // The short list always includes the default and the chosen model.
  const list = showAll[value.provider] ? all : all.filter((m) => m.is_default || m.id === value.model || featured.some((f) => f.id === m.id));
  return (
    <Menu up align="right" label="Choose a model" className={`model-btn ${value.provider}`} icon={<><span className="ellipsis">{name}{current && ` (${current.label.replace(`${name} `, '')})`}{efforts.length > 0 && ` · ${EFFORTS[effort]}`}</span><ChevronDown size={16} /></>}>
      {(close) => (
        <div className="models">
          <div className="providers">
            <h2>Provider</h2>
            {Object.entries(PROVIDERS).filter(([id]) => models[id]).map(([id, label]) => (
              <button key={id} type="button" className={`provider ${id}`} aria-pressed={id === value.provider} onClick={() => id !== value.provider && pickProvider(id)}>
                {label}{id === value.provider && <ChevronRight size={14} />}
              </button>
            ))}
          </div>
          <div className={`versions-list ${value.provider}`}>
            <h2>Version / Model</h2>
            {list.map((m) => (
              <button key={m.id} type="button" className="version" aria-pressed={m.id === value.model} onClick={() => { pick(value.provider, m.id); close(); }}>
                <span>{m.label}{m.is_default && <b>DEFAULT</b>}{m.id === value.model && <Check size={14} />}</span>
                <small>{m.id}</small>
              </button>
            ))}
            {efforts.length > 0 && (
              <div className="effort" role="group" aria-label="Thinking effort">
                <h2>Effort</h2>
                {efforts.map((e) => <button key={e} type="button" className="chip" aria-pressed={e === effort} onClick={() => onChange({ ...value, effort: e })}>{EFFORTS[e]}</button>)}
                <small>High thinks longer, and costs more.</small>
              </div>
            )}
            {!all.length && <p className="note pad">Loading versions…</p>}
            {(showAll[value.provider] || all.length > list.length) && (
              <button type="button" className="more" onClick={() => setShowAll({ ...showAll, [value.provider]: !showAll[value.provider] })}>
                {showAll[value.provider] ? 'Show less' : `Show all (${all.length} models)`}
              </button>
            )}
          </div>
        </div>
      )}
    </Menu>
  );
}
