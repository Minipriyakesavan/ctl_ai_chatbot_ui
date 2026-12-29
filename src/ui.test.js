import { transform } from 'sucrase';
import { reactPage } from './components/Preview';
import { plain } from './components/Connectors';
import { pathTo } from './hooks/useChat';
import { calculator, columnName, display, editable, parse } from './services/sheet';
import { groupChats } from './components/Sidebar';

jest.mock('./components/Markdown', () => ({ __esModule: true, default: () => null }));

test('shows only the chosen branch', () => {
  const m = (id, parent_id) => ({ id, parent_id });
  const all = [m('q', null), m('a1', 'q'), m('a2', 'q'), m('q2', 'a1')];
  expect(pathTo(all, 'q2').map((x) => x.id)).toEqual(['q', 'a1', 'q2']);
  expect(pathTo(all, 'a2').map((x) => x.id)).toEqual(['q', 'a2']);
  expect(pathTo([m('a', 'b'), m('b', 'a')], 'a')).toHaveLength(2);
});

test('groups chats and hides archived ones', () => {
  const now = Date.now();
  const groups = groupChats([{ timestamp: now }, { timestamp: 0, pinned: true }, { timestamp: now, archived: true }, { timestamp: 0 }]);
  expect(groups.map(([name, list]) => [name, list.length])).toEqual([['Pinned', 1], ['Today', 1], ['Older', 1]]);
});

test('hidden characters are visible in an action', () => {
  expect(plain('to: a\u202Eb\u200B\n')).toBe('to: a[U+202E]b[U+200B]\n');
});

test('React code becomes a page and cannot end its own script', () => {
  const page = reactPage("import React, { useState } from 'react';\nexport default function App() { return <b>{'</script><img src=x>'}</b>; }", transform, '', '');
  expect(page).not.toContain("'</script><img");
  expect(page).toContain('createElement');
});

test('an Excel sheet calculates and reads typed values like Excel', () => {
  const cells = [[['Qty'], ['Rate'], ['Cost']], [[2], [1500], ['=A2*B2']], [[3], [100], ['=A3*B3']],
    [[null], [null], ['=SUM(C2:C3)']], [['=1/0'], ['=B5'], ['=IF(C4>3000,"High","Low")']], [["=SUM('My Costs'!C:C)"], ['=NOPE(1)']]];
  const value = calculator([{ name: 'My Costs', cells: cells.slice(0, 4) }, { name: 'S', cells }]);
  expect(value('S', 3, 2)).toBe(3300);
  expect(value('S', 4, 2)).toBe('High');
  expect(value('S', 5, 0)).toBe(6600);
  expect(display(value('S', 4, 0))).toBe('#DIV/0!');
  expect(display(value('S', 4, 1))).toBe('#CIRC!');
  expect(display(value('S', 5, 1))).toBe('#NAME?');
  expect([0, 25, 26, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
  expect(display(1234.5, '"$"#,##0.00')).toBe('$1,234.50');
  const day = parse('2027-04-05', 'yyyy-mm-dd');
  expect([day, display(day, 'yyyy-mm-dd'), editable(day, 'yyyy-mm-dd')]).toEqual([46482, '2027-04-05', '2027-04-05']);
  expect(['1,500', '$20', '12%', '007', '', 'TRUE', 'R01, R02', '1.', '=A1'].map((t) => parse(t))).toEqual([1500, 20, 0.12, '007', null, true, 'R01, R02', '1.', '=A1']);
  expect(parse('a\x0bb')).toBe('ab');
  expect([editable(0.07, '0%'), parse('7%', '0%'), parse('7', '0%')]).toEqual(['7%', 0.07, 0.07]);
});
