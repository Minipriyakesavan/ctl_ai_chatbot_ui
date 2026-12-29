import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Maximize2, Minimize2, Undo2, X } from 'lucide-react';
import { api, fileUrl } from '../services/api';
import { calculator, columnName, display, editable, parse } from '../services/sheet';
import { IconButton } from './ui';

const ROW = 20; // Excel's normal row height
const COLUMN = 69;
const BATCH = 5000; // the most changes the server takes at once
const MOVES = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

function look(style, value) {
  const type = typeof value;
  const align = { left: 'left', right: 'right', center: 'center', centerContinuous: 'center' }[style.align]
    || (type === 'number' ? 'right' : type === 'boolean' || (value && type === 'object') ? 'center' : 'left');
  return {
    textAlign: align,
    justifyContent: { top: 'flex-start', center: 'center' }[style.valign] || 'flex-end',
    whiteSpace: style.wrap ? 'pre-wrap' : 'pre',
    fontWeight: style.bold ? 700 : undefined,
    fontStyle: style.italic ? 'italic' : undefined,
    textDecoration: [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
    fontSize: style.size ? `${(style.size * 4) / 3}px` : undefined,
    fontFamily: style.font ? `"${style.font.replace(/["\\]/g, '')}", Calibri, Carlito, sans-serif` : undefined,
    color: style.color,
    paddingLeft: style.indent ? 3 + style.indent * 9 : undefined,
  };
}

const Row = memo(function Row({ row, cells, below, values, shown, styles, widths, height, top, spans, gridlines, selected, draft, onDraft }) {
  const line = gridlines ? '1px solid #e1e1e1' : '1px solid transparent';
  return (
    <tr style={{ height, display: height ? undefined : 'none' }}>
      <th scope="row" className={selected >= 0 ? 'on' : ''} style={top === null ? undefined : { top, zIndex: 5 }}>{row + 1}</th>
      {widths.map((width, col) => {
        const span = spans.get(`${row},${col}`);
        if (span === null) return null; // covered by a merged cell
        const style = styles[cells[col]?.[1]] || {};
        const next = styles[cells[col + (span?.cols || 1)]?.[1]] || {};
        const under = styles[below?.[col]?.[1]] || {};
        const edge = style.fill ? `1px solid ${style.fill}` : line;
        const text = shown[col];
        // Like Excel, long text runs on over the empty cells beside it.
        let room = width;
        if (span) room = span.width;
        else if (typeof values[col] === 'string' && !style.wrap && (!style.align || style.align === 'left')) {
          for (let c = col + 1; c < widths.length && !shown[c] && spans.get(`${row},${c}`) === undefined; c += 1) room += widths[c];
        }
        const tooWide = typeof values[col] === 'number' && text.length * (style.size || 11) * 0.62 > room + 8;
        return (
          <td
            key={col}
            id={`cell-${row}-${col}`}
            data-row={row}
            data-col={col}
            role="gridcell"
            aria-selected={selected === col}
            colSpan={span?.cols}
            rowSpan={span?.rows}
            className={selected === col ? 'on' : ''}
            style={{
              background: style.fill,
              borderRight: style.right || next.left || edge,
              borderBottom: style.bottom || under.top || edge,
              borderTop: row === 0 ? style.top : undefined,
              borderLeft: col === 0 ? style.left : undefined,
              ...(top !== null && { position: 'sticky', top, zIndex: room > width ? 4 : 3 }),
            }}
          >
            {selected === col && draft !== null
              ? <input autoFocus aria-label="Cell" maxLength={32767} value={draft} onChange={(e) => onDraft(e.target.value)} />
              : <div style={{ ...look(style, values[col]), width: room - 1, height: (span?.height || height) - 1 }}><span>{tooWide ? '#'.repeat(Math.max(1, Math.floor(room / 9))) : text}</span></div>}
          </td>
        );
      })}
    </tr>
  );
}, (a, b) => Object.keys(b).every((k) => (k === 'shown' || k === 'values' ? a[k].every((v, i) => v === b[k][i]) && a[k].length === b[k].length : a[k] === b[k])));

function setCells(sheets, changes) {
  return sheets.map((sheet) => {
    const mine = changes.filter((c) => c.sheet === sheet.name);
    if (!mine.length) return sheet;
    const cells = [...sheet.cells];
    const copied = new Set();
    mine.forEach(({ row, col, value }) => {
      while (cells.length <= row) cells.push([]);
      if (!copied.has(row)) { cells[row] = [...cells[row]]; copied.add(row); }
      while (cells[row].length <= col) cells[row].push([null, null]);
      cells[row][col] = [value, cells[row][col][1]];
    });
    return { ...sheet, cells };
  });
}

/** An Excel file beside the chat, with its own formatting. Every change is saved into the file. */
const SpreadsheetPanel = forwardRef(function SpreadsheetPanel({ file, onClose, notify }, ref) {
  const [book, setBook] = useState(null); // { sheets, styles }
  const [failed, setFailed] = useState('');
  const [active, setActive] = useState(0);
  const [at, setAt] = useState([0, 0]);
  const [draft, setDraft] = useState(null); // text being typed, or null
  const [inBar, setInBar] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [full, setFull] = useState(false);
  const [state, setState] = useState('');
  const [undo, setUndo] = useState([]);
  const [reload, setReload] = useState(0);
  const grid = useRef(null);
  const waiting = useRef([]);
  const saving = useRef(null);
  const typed = useRef(null); // the same as draft, but always up to date

  useEffect(() => {
    let current = true;
    api(`/files/${file.id}/table`).then((d) => current && setBook(d)).catch((e) => current && setFailed(e.message));
    return () => { current = false; };
  }, [file.id, reload]);

  const sheet = book?.sheets[active];
  const type = useCallback((text) => { typed.current = text; setDraft(text); }, []);

  const save = useCallback(() => {
    // One request at a time, so an older change never replaces a newer one.
    if (saving.current) return saving.current;
    if (!waiting.current.length) return Promise.resolve(true);
    saving.current = (async () => {
      try {
        while (waiting.current.length) {
          const changes = waiting.current.slice(0, BATCH);
          setState('Saving…');
          await api(`/files/${file.id}/table`, 'PUT', { changes }); // eslint-disable-line no-await-in-loop
          waiting.current.splice(0, changes.length);
          setState('Saved');
        }
        return true;
      } catch (e) {
        setState('Not saved');
        notify(e.message);
        if (e.status !== 400) return false;
        // The file refuses this change, so show what the file really holds instead of trying forever.
        waiting.current = [];
        setUndo([]);
        setReload((n) => n + 1);
        return true;
      } finally { saving.current = null; }
    })();
    return saving.current;
  }, [file.id, notify]);

  const change = useCallback((changes, remember = true) => {
    if (!changes.length) return;
    if (remember) {
      const old = changes.map((c) => ({ ...c, value: book.sheets.find((s) => s.name === c.sheet).cells[c.row]?.[c.col]?.[0] ?? null }));
      setUndo((u) => [...u.slice(-49), old]);
    }
    setBook((b) => ({ ...b, sheets: setCells(b.sheets, changes) }));
    waiting.current.push(...changes);
    save();
  }, [book, save]);

  const formatAt = useCallback(([row, col]) => book.styles[sheet.cells[row]?.[col]?.[1]]?.format, [book, sheet]);
  const commit = useCallback(() => {
    const text = typed.current;
    if (text === null) return;
    type(null);
    setInBar(false);
    const [row, col] = at;
    const old = sheet.cells[row]?.[col]?.[0] ?? null;
    if (text !== editable(old, formatAt(at))) change([{ sheet: sheet.name, row, col, value: parse(text, formatAt(at)) }]);
  }, [at, sheet, change, formatAt, type]);

  const flush = useCallback(() => { commit(); return save(); }, [commit, save]);
  useImperativeHandle(ref, () => ({ flush }), [flush]);
  const last = useRef(flush);
  last.current = flush;
  useEffect(() => () => { last.current(); }, []); // closing the panel saves too

  const { merged, widths: fileWidths, heights: fileHeights } = sheet || {};
  const fileRows = sheet?.cells.length;
  const spans = useMemo(() => {
    const map = new Map();
    merged?.forEach(([r1, c1, r2, c2]) => {
      for (let r = r1; r <= Math.min(r2, fileRows); r += 1) for (let c = c1; c <= Math.min(c2, 200); c += 1) map.set(`${r},${c}`, null);
      let width = 0;
      let height = 0;
      for (let c = c1; c <= c2; c += 1) width += fileWidths[c] ?? COLUMN;
      for (let r = r1; r <= r2; r += 1) height += fileHeights[r] ?? ROW;
      map.set(`${r1},${c1}`, { rows: r2 - r1 + 1, cols: c2 - c1 + 1, width, height });
    });
    return map;
  }, [merged, fileWidths, fileHeights, fileRows]);

  const value = useMemo(() => book && calculator(book.sheets), [book]);
  // Empty rows and columns to type in, unless the file has more than is shown.
  const rowCount = sheet ? Math.max(sheet.cells.length + (sheet.more ? 0 : 10), sheet.more ? 0 : 50) : 0;
  const colCount = sheet ? Math.max(sheet.widths.length, ...sheet.cells.map((r) => r.length)) + (sheet.more ? 0 : 6) : 0;
  const widths = useMemo(() => Array.from({ length: colCount }, (_, c) => fileWidths[c] ?? COLUMN), [fileWidths, colCount]);
  const rows = useMemo(() => Array.from({ length: rowCount }, (_, r) => {
    const values = widths.map((_w, c) => value(sheet.name, r, c));
    return { values, shown: values.map((v, c) => display(v, book.styles[sheet.cells[r]?.[c]?.[1]]?.format)) };
  }), [book, sheet, value, widths, rowCount]);

  if (!book || !sheet) {
    return (
      <aside className="canvas" aria-label={file.name}>
        <header className="canvas-head"><strong className="ellipsis grow">{file.name}</strong><IconButton label="Close" onClick={onClose}><X size={20} /></IconButton></header>
        <p className="note pad" role="status">{failed || (book ? 'This file has no sheets to show.' : 'Loading…')}</p>
      </aside>
    );
  }

  const [row, col] = at;
  const go = (to) => {
    setAt(to);
    requestAnimationFrame(() => {
      const box = grid.current;
      const cell = box?.querySelector(`#cell-${to[0]}-${to[1]}`);
      if (!cell) return;
      // The headings and frozen rows cover the edges of the box.
      const a = box.getBoundingClientRect();
      const b = cell.getBoundingClientRect();
      const scale = zoom / 100;
      const frozen = getComputedStyle(cell).position === 'sticky' ? 0 : heights.slice(0, sheet.frozen).reduce((x, y) => x + y, 0);
      const over = { top: a.top + (ROW + frozen) * scale, left: a.left + 44 * scale, bottom: a.top + box.clientHeight, right: a.left + box.clientWidth };
      if (b.top < over.top) box.scrollTop -= over.top - b.top; else if (b.bottom > over.bottom) box.scrollTop += b.bottom - over.bottom;
      if (b.left < over.left) box.scrollLeft -= over.left - b.left; else if (b.right > over.right) box.scrollLeft += Math.min(b.right - over.right, b.left - over.left);
    });
  };
  const move = (dr, dc) => {
    const span = spans.get(`${row},${col}`);
    let r = row + (dr > 0 ? span?.rows || 1 : dr);
    let c = col + (dc > 0 ? span?.cols || 1 : dc);
    // A covered cell belongs to the merged cell above or to the left of it.
    const owner = sheet.merged.find(([r1, c1, r2, c2]) => r >= r1 && r <= r2 && c >= c1 && c <= c2);
    if (owner) [r, c] = owner;
    while (r > 0 && r < rowCount - 1 && heights[r] === 0) r += dr || 1;
    while (c > 0 && c < colCount - 1 && widths[c] === 0) c += dc || 1;
    go([Math.max(0, Math.min(rowCount - 1, r)), Math.max(0, Math.min(colCount - 1, c))]);
  };
  const heights = Array.from({ length: rowCount }, (_, r) => sheet.heights[r] ?? ROW);
  const finish = (dr, dc) => { commit(); move(dr, dc); grid.current.focus({ preventScroll: true }); };
  const raw = editable(sheet.cells[row]?.[col]?.[0], formatAt(at));

  const takeBack = () => {
    if (!undo.length) return;
    change(undo[undo.length - 1], false);
    setUndo(undo.slice(0, -1));
  };
  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (draft !== null) {
      if (e.key === 'Enter') { e.preventDefault(); finish(e.shiftKey ? -1 : 1, 0); }
      else if (e.key === 'Tab') { e.preventDefault(); finish(0, e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.stopPropagation(); type(null); setInBar(false); grid.current.focus({ preventScroll: true }); }
      return;
    }
    if (e.target !== grid.current) return;
    const key = e.ctrlKey || e.metaKey;
    if (key && e.key.toLowerCase() === 'z') { e.preventDefault(); takeBack(); }
    else if (key || e.altKey) return;
    else if (MOVES[e.key]) { e.preventDefault(); move(...MOVES[e.key]); }
    else if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); type(raw); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (raw) change([{ sheet: sheet.name, row, col, value: null }]); }
    else if (e.key.length === 1) { e.preventDefault(); type(e.key); }
  };
  const onPaste = (e) => {
    if (draft !== null || e.target !== grid.current) return;
    e.preventDefault();
    const lines = e.clipboardData.getData('text/plain').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
    const changes = lines.flatMap((l, r) => l.map((text, c) => ({ sheet: sheet.name, row: row + r, col: col + c, value: parse(text.slice(0, 32767), formatAt([row + r, col + c])) })))
      .filter((c) => c.row < rowCount && c.col < colCount && spans.get(`${c.row},${c.col}`) !== null);
    change(changes);
  };
  const pick = (e) => {
    const cell = e.target.closest('td');
    if (!cell || e.target.tagName === 'INPUT') return;
    e.preventDefault();
    commit();
    setAt([Number(cell.dataset.row), Number(cell.dataset.col)]);
    grid.current.focus({ preventScroll: true });
  };
  const download = async (e) => {
    e.preventDefault();
    if (await flush()) window.location.assign(fileUrl(file.id));
  };

  let offset = ROW;
  return (
    <aside className={`canvas sheet ${full ? 'full' : ''}`} aria-label={file.name}>
      <header className="canvas-head">
        <FileSpreadsheet size={20} color="#16a34a" />
        <strong className="ellipsis">{file.name.replace(/\.xlsx$/i, '')}</strong>
        <span className="sheet-kind">XLSX</span>
        <small className="grow" role="status">{state}</small>
        <select aria-label="Zoom" value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>{[50, 75, 90, 100, 125, 150, 200].map((z) => <option key={z} value={z}>{z}%</option>)}</select>
        <IconButton label="Undo" disabled={!undo.length} onClick={takeBack}><Undo2 size={18} /></IconButton>
        <a className="icon-btn" href={fileUrl(file.id)} aria-label="Download" title="Download" onClick={download}><Download size={18} /></a>
        <IconButton label={full ? 'Smaller' : 'Full screen'} onClick={() => setFull(!full)}>{full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</IconButton>
        <IconButton label="Close" onClick={onClose}><X size={20} /></IconButton>
      </header>
      <div className="sheet-bar">
        <span>{columnName(col)}{row + 1}</span>
        <i>fx</i>
        <input
          aria-label="Formula bar"
          maxLength={32767}
          value={draft ?? raw}
          onFocus={() => { if (typed.current === null) type(raw); setInBar(true); }}
          onChange={(e) => type(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={commit}
        />
      </div>
      <div
        className="sheet-scroll"
        ref={grid}
        role="grid"
        tabIndex={0}
        aria-label={sheet.name}
        aria-activedescendant={`cell-${row}-${col}`}
        onKeyDown={onKeyDown}
        onMouseDown={pick}
        onDoubleClick={(e) => e.target.closest('td') && draft === null && type(raw)}
        onBlur={(e) => e.target.tagName === 'INPUT' && commit()}
        onCopy={(e) => { if (draft === null) { e.preventDefault(); e.clipboardData.setData('text/plain', rows[row].shown[col]); } }}
        onPaste={onPaste}
      >
        <table style={{ zoom: zoom / 100, width: widths.reduce((a, b) => a + b, 44) }}>
          <colgroup><col style={{ width: 44 }} />{widths.map((w, c) => <col key={c} style={{ width: w }} />)}</colgroup>
          <thead><tr><th aria-label="Row" />{widths.map((w, c) => <th key={c} scope="col" className={c === col ? 'on' : ''}>{w > 0 && columnName(c)}</th>)}</tr></thead>
          <tbody>
            {rows.map(({ values, shown }, r) => {
              const top = r < Math.min(sheet.frozen, 15) ? offset : null;
              offset += heights[r];
              return (
                <Row
                  key={r}
                  row={r}
                  cells={sheet.cells[r] || NONE}
                  below={sheet.cells[r + 1]}
                  values={values}
                  shown={shown}
                  styles={book.styles}
                  widths={widths}
                  height={heights[r]}
                  top={top}
                  spans={spans}
                  gridlines={sheet.gridlines}
                  selected={r === row ? col : -1}
                  draft={r === row && !inBar ? draft : null}
                  onDraft={type}
                />
              );
            })}
          </tbody>
        </table>
        {sheet.more && <p className="note pad">Only the first {rowCount} rows and {colCount} columns are shown. Download the file to see everything.</p>}
      </div>
      <div className="sheet-tabs" role="tablist" aria-label="Sheets">
        {book.sheets.map((s, i) => (
          <button key={s.name} type="button" role="tab" aria-selected={i === active} onClick={() => { commit(); setActive(i); setAt([0, 0]); grid.current.scrollTo(0, 0); grid.current.focus(); }}>{s.name}</button>
        ))}
      </div>
    </aside>
  );
});

const NONE = [];
export default SpreadsheetPanel;
