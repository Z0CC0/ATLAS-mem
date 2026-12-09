#!/usr/bin/env node
/**
 * ATLAS memory — lists: what is rows, not a fact.
 *
 * A note is one fact, short enough to be judged true or false. The films someone watched, the
 * series and the season they reached, recipes, books: those are rows, and a note of 300 rows
 * read whole costs 300 rows every time one of them is asked about. A list is a markdown table
 * in `<vault>/lists/<name>.md`, one row per thing, that a person can open and edit by hand and
 * that this tool reads and writes, so the model asks for the rows it needs and never opens the
 * file.
 *
 *   node lists.mjs names  <vault> [--json]
 *   node lists.mjs new    <vault> <list> --fields title,year,vote [--description "<one line>"]
 *   node lists.mjs field  <vault> <list> <new-field>
 *   node lists.mjs add    <vault> <list> field=value [field=value …]
 *   node lists.mjs set    <vault> <list> "<key>" field=value [field=value …]
 *   node lists.mjs remove <vault> <list> "<key>"
 *   node lists.mjs show   <vault> <list> [--fields a,b] [--where "field>=value"] [--sort [-]field]
 *                                        [--limit N] [--count] [--json]
 *   node lists.mjs find   <vault> "<words>" [--list <name>] [--limit N] [--json]
 *
 * The first field is the key: the name a row is known by. `add` refuses a key the list already
 * has (letter case and accents ignored) and says so, which is how "have I seen this one" is
 * answered for nothing; `set` changes a row that exists. A field the list does not have is
 * refused with the names it accepts, never added by a typo: `field` adds a column on purpose.
 *
 * `--where` takes one condition and may be repeated: `=` equal, `!=` different, `~` contains,
 * `>` `>=` `<` `<=` compared as numbers when both sides are numbers, as text otherwise (which
 * orders ISO dates). The file's frontmatter holds a name and a description and nothing this
 * tool needs: the fields are the header of the table, so an application that rewrites
 * frontmatter cannot break a list. Text above and below the table is kept as it is.
 *
 * `new` adds the list's one line to `MEMORY.md` when the vault has one. A list is outside the
 * notes on purpose: nothing links it to code and nothing checks it. No dependencies.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const listsDir = (vault) => join(vault, 'lists');
/** Lower case, no accents: how two keys, two field names or a word and a cell are compared. */
const fold = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const slugOf = (s) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const fieldOf = (s) => fold(s).replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '');
const refuse = (message, usage = false) => Object.assign(new Error(message), { usage });

// ---------------------------------------------------------------------------------------
// the file

/** One table line into its cells. `\|` is a pipe inside a cell, not the end of it. */
function cells(line) {
  const t = line.trim();
  const out = [];
  let cur = '';
  for (let i = 0; i < t.length; i += 1) {
    if (t[i] === '\\' && t[i + 1] === '|') { cur += '|'; i += 1; } else if (t[i] === '|') { out.push(cur.trim()); cur = ''; } else cur += t[i];
  }
  out.push(cur.trim());
  if (t.startsWith('|')) out.shift();
  if (out.length && out[out.length - 1] === '' && /(^|[^\\])\|$/.test(t)) out.pop();
  return out;
}

const cellText = (v) => String(v == null ? '' : v).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
const isTableLine = (l) => l.trim().startsWith('|');
const isRule = (l) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l.trim());

/** A list file into `{ name, description, fields, rows, before, after }`. Null when it holds no table. */
function parse(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const head = fm ? fm[1] : '';
  const get = (k) => { const r = new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(head); return r ? r[1].trim().replace(/^["']|["']$/g, '') : ''; };
  const lines = (fm ? text.slice(fm[0].length) : text).split(/\r?\n/);
  const at = lines.findIndex((l, i) => isTableLine(l) && lines[i + 1] !== undefined && isRule(lines[i + 1]));
  if (at < 0) return null;
  let end = at + 2;
  while (end < lines.length && isTableLine(lines[end])) end += 1;
  const fields = cells(lines[at]).map(fieldOf);
  const rows = lines.slice(at + 2, end).map((l) => { const c = cells(l); const row = {}; fields.forEach((f, i) => { row[f] = c[i] || ''; }); return row; });
  return { name: get('name'), description: get('description'), frontmatter: fm ? fm[0] : '', fields, rows, before: lines.slice(0, at).join('\n'), after: lines.slice(end).join('\n') };
}

function serialize(list) {
  const table = [`| ${list.fields.join(' | ')} |`, `|${list.fields.map(() => '---').join('|')}|`, ...list.rows.map((r) => `| ${list.fields.map((f) => cellText(r[f])).join(' | ')} |`)].join('\n');
  const parts = [list.before.trim(), table, list.after.trim()].filter(Boolean).join('\n\n');
  return `${list.frontmatter ? `${list.frontmatter.replace(/\s+$/, '')}\n\n` : ''}${parts}\n`;
}

const fileOf = (vault, name) => join(listsDir(vault), `${slugOf(name)}.md`);

function needVault(vault) {
  if (!vault) throw refuse('no vault given', true);
  const v = resolve(vault);
  let ok = false; try { ok = statSync(v).isDirectory(); } catch { ok = false; }
  if (!ok) throw refuse(`no such vault: ${v}`);
  return v;
}

/** Every list of a vault, parsed, by name. A file with no table is named, never guessed at. */
function all(vault) {
  const dir = listsDir(vault);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => {
    const slug = f.slice(0, -3);
    let list = null; try { list = parse(readFileSync(join(dir, f), 'utf8')); } catch { list = null; }
    return { slug, file: join(dir, f), list };
  });
}

function load(vault, name) {
  if (!name) throw refuse('which list? `names` shows them', true);
  const file = fileOf(vault, name);
  if (!existsSync(file)) {
    const have = all(vault).map((l) => l.slug);
    throw refuse(`no list "${slugOf(name)}". ${have.length ? `Lists here: ${have.join(', ')}.` : 'This vault has no list yet: `new` makes one.'}`);
  }
  const list = parse(readFileSync(file, 'utf8'));
  if (!list) throw refuse(`${file} holds no table: a header line, a line of dashes, then the rows`);
  return { file, list };
}

function save(file, list) {
  mkdirSync(join(file, '..'), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, serialize(list));
  renameSync(tmp, file);
}

// ---------------------------------------------------------------------------------------
// rows

/** `field=value` arguments into an object, refusing what the list does not have. */
function pairs(args, fields) {
  const out = {};
  for (const a of args) {
    const i = a.indexOf('=');
    if (i <= 0) throw refuse(`"${a}" is not field=value`, true);
    const f = fieldOf(a.slice(0, i));
    if (!fields.includes(f)) throw refuse(`no field "${f}" in this list. Its fields: ${fields.join(', ')}. \`field\` adds one.`);
    out[f] = a.slice(i + 1).trim();
  }
  return out;
}

const rowAt = (list, key) => list.rows.findIndex((r) => fold(r[list.fields[0]]) === fold(key));
const num = (s) => (/^-?\d+([.,]\d+)?$/.test(String(s).trim()) ? Number(String(s).trim().replace(',', '.')) : null);

function compare(a, b) {
  const x = num(a), y = num(b);
  if (x !== null && y !== null) return x - y;
  const p = fold(a), q = fold(b);
  return p < q ? -1 : p > q ? 1 : 0;
}

/** One `--where` into a test on a row. */
function condition(text, fields) {
  const m = /^([^=!~<>]+?)\s*(>=|<=|!=|=|~|>|<)\s*(.*)$/.exec(text);
  if (!m) throw refuse(`"${text}" is not a condition: field=value, field~text, field>=number`, true);
  const f = fieldOf(m[1]);
  if (!fields.includes(f)) throw refuse(`no field "${f}" in this list. Its fields: ${fields.join(', ')}.`);
  const op = m[2], want = m[3].trim().replace(/^["']|["']$/g, '');
  return (row) => {
    const have = row[f];
    if (op === '~') return fold(have).includes(fold(want));
    if (op === '=') return fold(have) === fold(want);
    if (op === '!=') return fold(have) !== fold(want);
    if (have === '') return false; // an empty cell is neither above nor below anything
    const c = compare(have, want);
    return op === '>' ? c > 0 : op === '>=' ? c >= 0 : op === '<' ? c < 0 : c <= 0;
  };
}

function select(list, { where = [], sort = null, limit = null, fields = null } = {}) {
  const tests = where.map((w) => condition(w, list.fields));
  let rows = list.rows.filter((r) => tests.every((t) => t(r)));
  if (sort) {
    const desc = sort.startsWith('-');
    const f = fieldOf(desc ? sort.slice(1) : sort);
    if (!list.fields.includes(f)) throw refuse(`no field "${f}" to sort by. Its fields: ${list.fields.join(', ')}.`);
    // empty cells last, whichever way the rest goes
    rows = [...rows].sort((a, b) => (a[f] === '' ? 1 : b[f] === '' ? -1 : (desc ? -1 : 1) * compare(a[f], b[f])));
  }
  const total = rows.length;
  if (limit !== null) rows = rows.slice(0, limit);
  let shown = list.fields;
  if (fields) {
    shown = fields.map(fieldOf);
    const bad = shown.filter((f) => !list.fields.includes(f));
    if (bad.length) throw refuse(`no field "${bad[0]}" in this list. Its fields: ${list.fields.join(', ')}.`);
  }
  return { rows, total, shown };
}

// a pipe inside a cell is shown escaped, as in the file, so a line reads back unambiguously
const line = (row, shown) => shown.map((f) => cellText(row[f])).join(' | ');

/** The rows that hold every word asked for, in any cell; when none does, those that hold one. */
function search(lists, words) {
  const want = fold(words).split(/\s+/).filter(Boolean);
  if (!want.length) throw refuse('no words to look for', true);
  const hits = [];
  for (const { slug, list } of lists) {
    if (!list) continue;
    for (const row of list.rows) {
      const text = fold(list.fields.map((f) => row[f]).join(' '));
      const n = want.filter((w) => text.includes(w)).length;
      if (n) hits.push({ list: slug, row, fields: list.fields, matched: n });
    }
  }
  const full = hits.filter((h) => h.matched === want.length);
  return { hits: (full.length ? full : hits).sort((a, b) => b.matched - a.matched), partial: !full.length && hits.length > 0 };
}

// ---------------------------------------------------------------------------------------
// the index

/** The list's line in MEMORY.md, added once. Returns what happened, in words. */
function indexLine(vault, slug, description) {
  const idx = join(vault, 'MEMORY.md');
  const text = `- [${slug}](lists/${slug}.md) — list: ${description || `the ${slug} list`}. Rows are read with the lists tool, never the whole file.`;
  if (!existsSync(idx)) return `no MEMORY.md in this vault; the index line would be:\n${text}`;
  const cur = readFileSync(idx, 'utf8');
  if (cur.includes(`(lists/${slug}.md)`)) return 'MEMORY.md already names it';
  writeFileSync(idx, `${cur.replace(/\s+$/, '')}\n${text}\n`);
  return 'one line added to MEMORY.md';
}

// ---------------------------------------------------------------------------------------
// commands

const VALUE_FLAGS = ['--fields', '--description', '--where', '--sort', '--limit', '--list'];

function main(argv) {
  const [cmd, ...rest] = argv;
  const flag = (n) => rest.includes(n);
  const opts = (n) => rest.flatMap((a, i) => (a === n && rest[i + 1] !== undefined ? [rest[i + 1]] : []));
  const opt = (n) => opts(n)[0] ?? null;
  const pos = rest.filter((a, i) => !(a.startsWith('--') && (VALUE_FLAGS.includes(a) || ['--json', '--count'].includes(a))) && !(i > 0 && VALUE_FLAGS.includes(rest[i - 1])));
  const limit = opt('--limit') === null ? null : Math.max(0, Number(opt('--limit')) || 0);

  switch (cmd) {
    case 'names': {
      const vault = needVault(pos[0]);
      const lists = all(vault);
      if (flag('--json')) return JSON.stringify(lists.map((l) => ({ name: l.slug, file: l.file, rows: l.list ? l.list.rows.length : null, fields: l.list ? l.list.fields : null, description: l.list ? l.list.description : '' })), null, 2);
      if (!lists.length) return 'no list in this vault yet: `new <vault> <list> --fields a,b,c` makes one';
      return lists.map((l) => (l.list ? `${l.slug}  ${l.list.rows.length} rows  fields: ${l.list.fields.join(', ')}${l.list.description ? `  — ${l.list.description}` : ''}` : `${l.slug}  unreadable: no table in the file`)).join('\n');
    }
    case 'new': {
      const vault = needVault(pos[0]);
      const slug = slugOf(pos[1] || '');
      if (!slug) throw refuse('usage: new <vault> <list> --fields a,b,c [--description "<one line>"]', true);
      const fields = [...new Set((opt('--fields') || '').split(',').map(fieldOf).filter(Boolean))];
      if (!fields.length) throw refuse('a list needs its fields: --fields title,year,vote (the first is the key a row is known by)', true);
      const file = fileOf(vault, slug);
      if (existsSync(file)) throw refuse(`the list "${slug}" already exists: ${file}`);
      const description = (opt('--description') || '').replace(/\r?\n/g, ' ').trim();
      save(file, { frontmatter: `---\nname: ${slug}\ndescription: ${description || `The ${slug} list`}\n---\n`, fields, rows: [], before: '', after: '' });
      return `made ${file}\nfields: ${fields.join(', ')} (key: ${fields[0]})\n${indexLine(vault, slug, description)}`;
    }
    case 'field': {
      const vault = needVault(pos[0]);
      const { file, list } = load(vault, pos[1]);
      const f = fieldOf(pos[2] || '');
      if (!f) throw refuse('usage: field <vault> <list> <new-field>', true);
      if (list.fields.includes(f)) return `the list already has "${f}"`;
      list.fields.push(f);
      save(file, list);
      return `added the field "${f}"; ${list.rows.length} rows have it empty`;
    }
    case 'add': {
      const vault = needVault(pos[0]);
      const { file, list } = load(vault, pos[1]);
      const row = pairs(pos.slice(2), list.fields);
      const key = row[list.fields[0]];
      if (!key) throw refuse(`a row needs its key: ${list.fields[0]}=<value>`, true);
      const at = rowAt(list, key);
      if (at >= 0) throw refuse(`already in the list: ${line(list.rows[at], list.fields)}\n\`set\` changes it`);
      list.rows.push(Object.fromEntries(list.fields.map((f) => [f, row[f] || ''])));
      save(file, list);
      return `added to ${slugOf(pos[1])}: ${line(list.rows[list.rows.length - 1], list.fields)}\n${list.rows.length} rows`;
    }
    case 'set': {
      const vault = needVault(pos[0]);
      const { file, list } = load(vault, pos[1]);
      if (!pos[2]) throw refuse('usage: set <vault> <list> "<key>" field=value [field=value …]', true);
      const at = rowAt(list, pos[2]);
      if (at < 0) throw refuse(`no row "${pos[2]}" in ${slugOf(pos[1])}. \`add\` makes one; \`find\` looks for it by a word.`);
      const change = pairs(pos.slice(3), list.fields);
      if (!Object.keys(change).length) throw refuse('nothing to change: give field=value', true);
      const newKey = change[list.fields[0]];
      if (newKey !== undefined) {
        if (!newKey) throw refuse('the key of a row cannot be emptied');
        const other = rowAt(list, newKey);
        if (other >= 0 && other !== at) throw refuse(`another row is already called "${newKey}"`);
      }
      Object.assign(list.rows[at], change);
      save(file, list);
      return `changed in ${slugOf(pos[1])}: ${line(list.rows[at], list.fields)}`;
    }
    case 'remove': {
      const vault = needVault(pos[0]);
      const { file, list } = load(vault, pos[1]);
      if (!pos[2]) throw refuse('usage: remove <vault> <list> "<key>"', true);
      const at = rowAt(list, pos[2]);
      if (at < 0) throw refuse(`no row "${pos[2]}" in ${slugOf(pos[1])}`);
      const [gone] = list.rows.splice(at, 1);
      save(file, list);
      return `removed from ${slugOf(pos[1])}: ${line(gone, list.fields)}\n${list.rows.length} rows`;
    }
    case 'show': {
      const vault = needVault(pos[0]);
      const { list } = load(vault, pos[1]);
      const { rows, total, shown } = select(list, { where: opts('--where'), sort: opt('--sort'), limit, fields: opt('--fields') ? opt('--fields').split(',') : null });
      if (flag('--count')) return String(total);
      if (flag('--json')) return JSON.stringify({ list: slugOf(pos[1]), total, of: list.rows.length, fields: shown, rows: rows.map((r) => Object.fromEntries(shown.map((f) => [f, r[f]]))) }, null, 2);
      const plural = (n) => `${n} row${n === 1 ? '' : 's'}`;
      let count = total === list.rows.length ? plural(total) : `${plural(total)} matching, of ${list.rows.length}`;
      if (rows.length < total) count = `first ${rows.length} of ${count}`;
      const head = `${slugOf(pos[1])}: ${count} · ${shown.join(' | ')}`;
      return [head, ...rows.map((r) => line(r, shown))].join('\n');
    }
    case 'find': {
      const vault = needVault(pos[0]);
      const lists = opt('--list') ? [{ slug: slugOf(opt('--list')), ...load(vault, opt('--list')) }] : all(vault);
      const { hits, partial } = search(lists, pos.slice(1).join(' '));
      const cut = limit === null ? 20 : limit;
      if (flag('--json')) return JSON.stringify({ partial, total: hits.length, hits: hits.slice(0, cut).map((h) => ({ list: h.list, row: h.row })) }, null, 2);
      if (!hits.length) return 'no row holds those words';
      const out = hits.slice(0, cut).map((h) => `${h.list}: ${line(h.row, h.fields)}`);
      if (partial) out.unshift('no row holds every word; these hold some:');
      if (hits.length > cut) out.push(`and ${hits.length - cut} more: narrow the words, or --limit`);
      return out.join('\n');
    }
    default:
      throw refuse('usage: node lists.mjs <names|new|field|add|set|remove|show|find> <vault> …', true);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${main(process.argv.slice(2))}\n`);
  } catch (err) {
    process.stderr.write(`lists: ${err.message}\n`);
    process.exitCode = err.usage ? 2 : 1;
  }
}

export { main, parse, serialize, cells, all, load, select, search, fold, slugOf, fieldOf, listsDir };
