#!/usr/bin/env node
/**
 * ATLAS memory — find: where it is, before anything is read.
 *
 * "Where is the note about the retry limit", "my films", "the rules for a new repository",
 * "where is retryPayment": the question goes to this tool, the tool looks in the notes, the
 * lists and, when there is one, the code graph, and answers with one or two places. The
 * reader then opens that file, or those lines, and nothing else. The search costs no tokens:
 * what is paid for is the question and the two lines that come back.
 *
 *   node find.mjs <vault> "<question>" [--k 2] [--graph <graph.json>] [--json]
 *
 * By the words, with no model and no network. A word counts more where it is rare, and twice
 * in a name or a description; two words match when one is the other with an ending ("film"
 * and "films", "ricetta" and "ricette"). A note is offered only when a word of the question
 * is in its name or description, or two are in its body: below that a match is chance. A
 * list is offered when the question names it, or names one of its rows, and then the row is
 * given too. Code is looked for only by a name that looks like one (`retryPayment`,
 * `parse_config`, or anything in backticks), exactly as written, in the graph given with
 * `--graph`, or in `<vault>/.atlas/graph.json` when that file exists.
 *
 * Nothing found is said in those words; the paraphrase the words miss is what
 * `embed.mjs search --words` is for. `<private>` spans are never read. No dependencies.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as lists from './lists.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

const STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'what', 'which', 'where', 'about', 'have', 'has', 'are', 'was', 'our', 'your', 'all', 'any', 'how', 'did', 'does', 'into', 'not', 'you', 'che', 'con', 'per', 'una', 'uno', 'gli', 'del', 'dei', 'nel', 'non', 'mia', 'mio', 'miei', 'mie', 'dove', 'come', 'cosa', 'sono', 'alla', 'alle', 'dal', 'dalla', 'della', 'delle', 'dello', 'degli', 'nella', 'nelle', 'sulla', 'sulle', 'questo', 'questa', 'quello', 'quella', 'quale', 'quali', 'sta', 'stanno', 'abbiamo', 'avevo', 'fatto', 'fare', 'note', 'nota', 'memory', 'memoria', 'find', 'trova', 'cerca', 'guarda', 'look', 'show']);
const fold = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const wordsOf = (s) => [...new Set(fold(s).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w)))];

/** Two words are one when they are equal, or the shorter is the longer without its ending. */
function same(a, b) {
  if (a === b) return true;
  const n = Math.min(a.length, b.length);
  if (n < 4) return false;
  let i = 0;
  while (i < n && a[i] === b[i]) i += 1;
  // an ending is two letters on a short word (film, films) and three on a long one (repository, repositories)
  return i >= Math.max(4, n - 1) && Math.max(a.length, b.length) - i <= (n >= 8 ? 3 : 2);
}
const holds = (words, q) => words.some((w) => same(w, q));

function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { get: () => '', body: text };
  const get = (k) => { const r = new RegExp(`^\\s*${k}:\\s*(.*)$`, 'm').exec(m[1]); return r ? r[1].trim().replace(/^["']|["']$/g, '') : ''; };
  return { get, body: text.slice(m[0].length) };
}

/** Every note and every list of a vault as one kind of thing: a place, with a head and a body of words. */
function places(vault) {
  const out = [];
  for (const f of readdirSync(vault)) {
    if (!f.endsWith('.md') || f === 'MEMORY.md') continue;
    let text; try { text = readFileSync(join(vault, f), 'utf8'); } catch { continue; }
    const { get, body } = frontmatter(text.replace(/<private>[\s\S]*?<\/private>/gi, ' '));
    const slug = f.slice(0, -3);
    out.push({ kind: 'note', slug, path: join(vault, f), type: [get('type'), get('kind')].filter(Boolean).join(', '), description: get('description') || get('name'), superseded: /^\s*superseded:/m.test(text), head: wordsOf(`${slug.replace(/-/g, ' ')} ${get('name')} ${get('description')}`), body: wordsOf(body) });
  }
  for (const l of lists.all(vault)) {
    if (!l.list) continue;
    const key = l.list.fields[0];
    out.push({ kind: 'list', slug: l.slug, path: l.file, description: l.list.description, rows: l.list.rows.length, fields: l.list.fields, list: l.list, head: wordsOf(`${l.slug.replace(/-/g, ' ')} ${l.list.description}`), body: wordsOf(l.list.rows.map((r) => r[key]).join(' ')) });
  }
  return out;
}

function suspects(vault) {
  try {
    const side = JSON.parse(readFileSync(join(vault, '.atlas', 'links.json'), 'utf8'));
    return new Set(Object.entries(side.notes || {}).filter(([, e]) => e.trust === 'suspect').map(([s]) => s));
  } catch { return new Set(); }
}

/** The places a question is about, best first. Pure. */
function rank(question, all) {
  const query = wordsOf(question);
  if (!query.length || !all.length) return [];
  const df = new Map(query.map((q) => [q, all.reduce((n, p) => n + (holds(p.head, q) || holds(p.body, q) ? 1 : 0), 0)]));
  const idf = (q) => Math.log((all.length + 1) / (df.get(q) + 0.5)) + 0.2;
  return all.map((p) => {
    let score = 0, inHead = 0, inBody = 0;
    for (const q of query) {
      if (holds(p.head, q)) { score += 2 * idf(q); inHead += 1; } else if (holds(p.body, q)) { score += idf(q); inBody += 1; }
    }
    // a note someone superseded is reached through its winner, never offered first
    if (p.superseded) score *= 0.25;
    return { place: p, score, inHead, inBody };
  }).filter((r) => r.inHead > 0 || r.inBody >= 2 || (r.place.kind === 'list' && r.inBody >= 1)).sort((a, b) => b.score - a.score || a.place.slug.localeCompare(b.place.slug));
}

/** The names in a question that look like code: in backticks, camelCase, snake_case, or with a dot call. */
function codeNames(question) {
  const out = new Set();
  for (const m of String(question).matchAll(/`([^`]+)`/g)) out.add(m[1].trim().replace(/\(\)$/, ''));
  for (const m of String(question).matchAll(/\b[A-Za-z_$][A-Za-z0-9_$]*\b/g)) {
    const w = m[0];
    if (w.length >= 4 && (/[a-z][A-Z]/.test(w) || (/_/.test(w) && /[A-Za-z]/.test(w)))) out.add(w);
  }
  return [...out].filter((n) => /^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(n)).map((n) => n.split('.').pop());
}

async function inCode(graphFile, question) {
  const names = codeNames(question);
  if (!names.length || !graphFile || !existsSync(graphFile)) return [];
  const cg = await import(pathToFileURL(join(HERE, 'codegraph.mjs')).href);
  let g; try { g = cg.loadGraph(graphFile); } catch { return []; }
  const out = [];
  for (const n of names) for (const f of cg.where(g, n).filter((x) => x.how !== 'contains')) out.push({ kind: 'code', name: f.name, symbolKind: f.kind, project: f.project, path: f.root ? join(f.root, f.path) : `${f.project}/${f.path}`, first: f.first, last: f.last });
  return out;
}

async function find(vault, question, { k = 2, graph = null } = {}) {
  const v = resolve(vault);
  const bad = suspects(v);
  const ranked = rank(question, places(v)).slice(0, k);
  const out = ranked.map((r) => {
    const p = r.place;
    if (p.kind === 'note') return { kind: 'note', slug: p.slug, path: p.path, type: p.type || null, description: p.description, suspect: bad.has(p.slug), superseded: p.superseded };
    const { hits } = lists.search([{ slug: p.slug, list: p.list }], wordsOf(question).join(' '));
    // only the rows that hold a word the list's own name and description do not: "my films" names the list, not a row
    const own = wordsOf(question).filter((q) => !holds(p.head, q));
    const rows = own.length ? hits.filter((h) => own.some((q) => fold(p.fields.map((f) => h.row[f]).join(' ')).includes(q))).slice(0, 3).map((h) => h.row) : [];
    return { kind: 'list', slug: p.slug, path: p.path, description: p.description, rows: p.rows, fields: p.fields, matching: rows };
  });
  const graphFile = graph || (existsSync(join(v, '.atlas', 'graph.json')) ? join(v, '.atlas', 'graph.json') : null);
  return [...out, ...(await inCode(graphFile, question)).slice(0, Math.max(2, k))];
}

function say(found, vault) {
  if (!found.length) return 'nothing in memory names that: no note, no list, no definition. Say so, or ask in other words with `embed.mjs search --words`.';
  const out = [];
  found.forEach((f, i) => {
    if (f.kind === 'note') {
      out.push(`${i + 1}. note  ${f.slug}${f.type ? `  [${f.type}]` : ''}${f.suspect ? '  SUSPECT: its code has changed' : ''}${f.superseded ? '  SUPERSEDED: follow its winner' : ''}`, `   ${f.path}`, `   ${f.description || '(no description)'}`);
    } else if (f.kind === 'list') {
      out.push(`${i + 1}. list  ${f.slug}  ${f.rows} row${f.rows === 1 ? "" : "s"} · ${f.fields.join(' | ')}`, `   ${f.path}`, `   ${f.description || '(no description)'}`);
      for (const r of f.matching) out.push(`   row: ${f.fields.map((x) => r[x]).join(' | ')}`);
      out.push(`   read rows with: node lists.mjs show "${vault}" ${f.slug} [--where …] [--fields …], never the whole file`);
    } else {
      out.push(`${i + 1}. code  ${f.name}  ${f.symbolKind}  in ${f.project}`, `   ${f.path}:${f.first}-${f.last}`);
    }
  });
  return out.join('\n');
}

async function main(argv) {
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const pos = argv.filter((a, i) => !['--k', '--graph', '--json'].includes(a) && !(i > 0 && ['--k', '--graph'].includes(argv[i - 1])));
  if (!pos[0] || !pos[1]) throw Object.assign(new Error('usage: node find.mjs <vault> "<question>" [--k 2] [--graph <graph.json>] [--json]'), { usage: true });
  const vault = resolve(pos[0]);
  if (!existsSync(vault)) throw new Error(`no such vault: ${vault}`);
  const k = Math.min(8, Math.max(1, Number(opt('--k')) || 2));
  const found = await find(vault, pos.slice(1).join(' '), { k, graph: opt('--graph') });
  return argv.includes('--json') ? JSON.stringify(found, null, 2) : say(found, vault);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${await main(process.argv.slice(2))}\n`);
  } catch (err) {
    process.stderr.write(`find: ${err.message}\n`);
    process.exitCode = err.usage ? 2 : 1;
  }
}

export { find, rank, places, same, wordsOf, codeNames, say, main };
