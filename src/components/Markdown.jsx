import React, { memo, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy } from 'lucide-react';
import { previewFor } from './Preview';
import { copyText } from './ui';

const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/;
const MATH = /(\$\$[\s\S]*?\$\$|\\\$|\$(?![\s$])(?:[^$\n]*?[^\s\\$])?\$(?!\d))/;

/** Prepares AI text for Markdown: other LaTeX brackets, money signs and [1] source marks. Code is left alone. */
export function prepare(text, sourceCount = 0) {
  return text.split(CODE).map((part, i) => {
    if (i % 2) return part;
    return part
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => `\n$$$$\n${m.trim()}\n$$$$\n`)
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => `$${m.trim()}$`)
      .split(MATH)
      // A $ that does not close like a formula is money, as in "$5 and $10".
      .map((piece, j) => (j % 2 ? piece : piece
        .replace(/\$/g, '\\$')
        .replace(/\[(\d{1,2})\](?![(:])/g, (mark, n) => (n >= 1 && n <= sourceCount ? `[${n}](#source-${n})` : mark))))
      .join('');
  }).join('');
}

const plainText = (node) => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(plainText).join('') : plainText(node?.props?.children || ''));

function CodeBlock({ children, live }) {
  const [copied, setCopied] = useState(false);
  const className = React.Children.toArray(children)[0]?.props?.className || '';
  const language = /language-([\w+#-]+)/.exec(className)?.[1] || 'code';
  const View = previewFor(language);
  const [preview, setPreview] = useState(language === 'mermaid');
  const show = View && preview && !live; // half-written code is not run
  const copy = async () => {
    await copyText(plainText(children));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="code">
      <div className="code-head">
        <span className="grow">{language}</span>
        {View && !live && <button type="button" aria-pressed={preview} onClick={() => setPreview(!preview)}>{preview ? 'Show code' : 'Preview'}</button>}
        <button type="button" onClick={copy}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy'}</button>
      </div>
      {show ? <View code={plainText(children)} /> : <pre>{children}</pre>}
    </div>
  );
}

const NONE = [];

function Markdown({ text, sources = NONE, live = false }) {
  const components = useMemo(() => ({
    pre: ({ children }) => <CodeBlock live={live}>{children}</CodeBlock>,
    table: ({ children }) => <div className="table"><table>{children}</table></div>,
    // Outside images can leak chat text through their address, so they are shown as links.
    img: ({ src, alt }) => <a href={src} target="_blank" rel="noopener noreferrer">{alt || 'Image'}</a>,
    a: ({ href, children }) => {
      const source = sources[Number(/^#source-(\d+)$/.exec(href || '')?.[1]) - 1];
      if (source) return <a className="cite" href={source.url} title={source.title} target="_blank" rel="noopener noreferrer">{children}</a>;
      return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
    },
  }), [sources, live]);
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false }], [rehypeHighlight, { ignoreMissing: true }]]}
        components={components}
      >
        {prepare(text, sources.length)}
      </ReactMarkdown>
    </div>
  );
}

export default memo(Markdown);
