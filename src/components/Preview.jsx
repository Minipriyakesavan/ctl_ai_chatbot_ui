import React, { useEffect, useState } from 'react';

// The page also sets frame-src 'none' in public/index.html, so preview code cannot move the frame to another site.
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/** Runs AI-written HTML with no access to this page, its cookies, its storage or the network. */
export function HtmlPreview({ code }) {
  // Never add allow-same-origin here: it would let the code act as the signed-in user.
  return <iframe className="preview" title="Preview" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="${CSP}"><meta charset="utf-8">${code}`} />;
}

let count = 0;

/** Draws a diagram. It is shown as an image, so nothing inside it can run. */
export function Diagram({ code }) {
  const [state, setState] = useState({});
  useEffect(() => {
    let current = true;
    count += 1;
    const id = `diagram-${count}`;
    import('mermaid').then(async ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default', htmlLabels: false, flowchart: { htmlLabels: false }, suppressErrorRendering: true });
      const { svg } = await mermaid.render(id, code);
      if (current) setState({ svg });
    }).catch(() => current && setState({ failed: true }));
    return () => { current = false; };
  }, [code]);
  if (state.failed) return <p className="note pad">This diagram could not be drawn. Its code is still available.</p>;
  if (!state.svg) return <p className="note pad">Drawing…</p>;
  return <img className="diagram" alt="Diagram" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(state.svg)}`} />;
}

// Runs inside the preview frame. The AI's code gets React and nothing else.
const RUN = `
var __used = false, __dom = Object.assign({}, ReactDOM, { createRoot: function (el) { __used = true; return ReactDOM.createRoot(el); } });
var __fail = function (e) { document.getElementById('root').textContent = 'This preview stopped: ' + ((e && e.message) || e); };
window.onerror = function (message, a, b, c, e) { __fail(e || message); };
window.onunhandledrejection = function (e) { __fail(e.reason); };
var __require = function (name) {
  if (name === 'react') return React;
  if (name === 'react-dom' || name === 'react-dom/client') return __dom;
  if (/\\.css$/.test(name)) return {};
  throw new Error('previews have only React, not “' + name + '”.');
};`;
const HOOKS = 'useState, useEffect, useRef, useMemo, useCallback, useReducer, useContext, useLayoutEffect, useId, createContext, Fragment, memo, forwardRef';

/** Turns React code into a page. Exported for the test. transform is sucrase's; it only rewrites text and runs nothing. */
export function reactPage(code, transform, react, reactDom) {
  const js = transform(code, { transforms: ['jsx', 'typescript', 'imports'], jsxRuntime: 'classic', production: true }).code;
  const names = [...code.matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|class)\s+([A-Z]\w*)/gm)].map((m) => m[1]);
  const main = names.includes('App') ? 'App' : names[names.length - 1];
  const script = (text) => `<script>${text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')}</script>`;
  return `<style>body{font-family:system-ui;margin:16px}</style><div id="root"></div>${script(react)}${script(reactDom)}${script(RUN)}${script(`
(function (require, ReactDOM, exports, { ${HOOKS} }) {
  var module = { exports: exports };
  var __main = (function () {
${js}
    return exports.default || module.exports.default || ${main ? `(typeof ${main} !== 'undefined' && ${main})` : 'null'};
  })();
  if (__used) return;
  if (!__main) throw new Error('there is no component to show.');
  __dom.createRoot(document.getElementById('root')).render(React.createElement(__main));
})(__require, __dom, {}, React);`)}`;
}

const file = (name) => fetch(`${process.env.PUBLIC_URL}/preview/${name}.production.min.js`)
  .then(async (r) => {
    const text = await r.text();
    // A server without the preview folder answers with the app's own page.
    if (!r.ok || text.trimStart().startsWith('<')) throw new Error('its files are missing on the server.');
    return text;
  });

/** Runs an AI-written React component in the same closed frame as HTML. */
export function ReactPreview({ code }) {
  const [state, setState] = useState({});
  useEffect(() => {
    let current = true;
    Promise.all([import('sucrase'), file('react'), file('react-dom')])
      .then(([{ transform }, react, reactDom]) => reactPage(code, transform, react, reactDom))
      .then((page) => current && setState({ page }), (e) => current && setState({ error: e.message }));
    return () => { current = false; };
  }, [code]);
  if (state.error) return <p className="note pad">This preview does not work: {state.error}</p>;
  return state.page ? <HtmlPreview code={state.page} /> : <p className="note pad">Loading…</p>;
}

/** The preview for a programming language, if it has one. */
export const previewFor = (language) => ({
  html: HtmlPreview, svg: HtmlPreview, mermaid: Diagram, jsx: ReactPreview, tsx: ReactPreview, react: ReactPreview,
}[(language || '').toLowerCase()]);
