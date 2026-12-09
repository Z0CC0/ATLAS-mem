#!/usr/bin/env node
/**
 * ATLAS memory — the brain: one page to look at the memory.
 *
 * The notes are written for a model to find; this is for the person they belong to. One HTML
 * file, with nothing to install and nothing fetched from the network, holds every note, every
 * list and every code file a note is linked to, and shows them two ways: as a graph, a point
 * per document and a line per link, and as a plain list of documents. A click opens the
 * document to read; a list opens as a table that sorts and filters.
 *
 *   node brain.mjs <vault> [<out.html>] [--title "<page title>"] [--open]
 *
 * Without `<out.html>` the page is written to `<vault>/.atlas/brain.html`, beside the other
 * files this build keeps and no note-reading tool looks at. `--open` asks the system to open
 * it in the browser, and says so when it cannot.
 *
 * What a line means: a `[[wikilink]]` or a markdown link from one note to another note or to a
 * list (solid), and a link from a note to the code it describes, taken from
 * `<vault>/.atlas/links.json` (dotted). A note that `memcheck` holds as suspect is ringed.
 *
 * It is a picture, not a window: the page holds the memory as it was when the command ran, and
 * it changes nothing. `<private>` spans are replaced by a marker before anything is written, so
 * the page never contains them. The page itself is `brain-page.html`, beside this file.
 */

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lists from './lists.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PRIVATE = '\u0002private\u0002';
// inside <script>: a body that holds </script> must not end the element
const jsonForScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function sidecar(vault) {
  try { const s = JSON.parse(readFileSync(join(vault, '.atlas', 'links.json'), 'utf8')); return s && s.notes && typeof s.notes === 'object' ? s.notes : {}; } catch { return {}; }
}

/** The last folder of a repository path: what a person calls the project. */
const repoName = (repo) => String(repo || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'code';

/** Everything the page shows, read from the vault. Pure but for the reads. */
function collect(vault) {
  const v = resolve(vault);
  const side = sidecar(v);
  const files = readdirSync(v).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md').sort();
  const slugs = new Set(files.map((f) => f.slice(0, -3)));
  const all = lists.all(v).filter((l) => l.list);
  const listSlugs = new Set(all.map((l) => l.slug));
  const code = new Map(); // "repo|file" → { id, repo, file, symbols }

  const notes = files.map((f) => {
    const slug = f.slice(0, -3);
    const raw = readFileSync(join(v, f), 'utf8');
    const text = raw.replace(/<private>[\s\S]*?<\/private>/gi, PRIVATE);
    const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
    const head = fm ? fm[1] : '';
    const get = (k) => { const r = new RegExp(`^\\s*${k}:\\s*(.*)$`, 'm').exec(head); return r ? r[1].trim().replace(/^["']|["']$/g, '') : ''; };
    const body = fm ? text.slice(fm[0].length) : text;
    const out = new Set(), toLists = new Set();
    const target = (t) => {
      const s = t.trim().replace(/^\.\//, '').replace(/\.md$/, '');
      if (s.startsWith('lists/') && listSlugs.has(s.slice(6))) toLists.add(s.slice(6));
      else if (slugs.has(s) && s !== slug) out.add(s);
    };
    for (const m of body.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)) target(m[1]);
    for (const m of body.matchAll(/\]\(([^)\s]+\.md)\)/g)) target(m[1]);
    const entry = side[slug] || {};
    const ids = [];
    for (const l of entry.links || []) {
      if (!l || !l.file) continue;
      const key = `${l.repo || ''}|${l.file}`;
      if (!code.has(key)) code.set(key, { id: String(code.size + 1), repo: repoName(l.repo), file: String(l.file).replace(/\\/g, '/'), symbols: [] });
      const c = code.get(key);
      if (l.symbol && !c.symbols.includes(l.symbol)) c.symbols.push(l.symbol);
      if (!ids.includes(c.id)) ids.push(c.id);
    }
    let changed = ''; try { changed = statSync(join(v, f)).mtime.toISOString().slice(0, 10); } catch { changed = ''; }
    return { slug, file: f, name: get('name'), description: get('description'), type: get('type'), kind: get('kind'), body: body.trim(), out: [...out], lists: [...toLists], code: ids, suspect: entry.trust === 'suspect', superseded: /^\s*superseded:/m.test(head), auto: get('source') === 'auto', changed };
  });

  return {
    made: new Date().toISOString().slice(0, 10),
    notes,
    lists: all.map((l) => ({ slug: l.slug, file: `lists/${l.slug}.md`, description: l.list.description, fields: l.list.fields, rows: l.list.rows.map((r) => Object.fromEntries(l.list.fields.map((f) => [f, String(r[f] || '').replace(/<private>[\s\S]*?<\/private>/gi, 'private')]))) })),
    code: [...code.values()],
  };
}

function page(data, title = 'ATLAS memory') {
  const template = readFileSync(join(HERE, 'brain-page.html'), 'utf8');
  // split, not replace: a `$&` in a note must not be read as a replacement pattern
  return template.split('__ATLAS_TITLE__').join(esc(title)).split('__ATLAS_DATA__').join(jsonForScript(data));
}

function openInBrowser(file) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', file]] : process.platform === 'darwin' ? ['open', [file]] : ['xdg-open', [file]];
  return new Promise((done) => { try { execFile(cmd, args, { windowsHide: true }, (err) => done(!err)); } catch { done(false); } });
}

async function main(argv) {
  const ti = argv.indexOf('--title');
  const pos = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--title');
  if (!pos[0]) throw Object.assign(new Error('usage: node brain.mjs <vault> [<out.html>] [--title "<page title>"] [--open]'), { usage: true });
  const vault = resolve(pos[0]);
  let ok = false; try { ok = statSync(vault).isDirectory(); } catch { ok = false; }
  if (!ok) throw new Error(`no such vault: ${vault}`);
  const out = resolve(pos[1] || join(vault, '.atlas', 'brain.html'));
  const data = collect(vault);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, page(data, ti >= 0 && argv[ti + 1] ? argv[ti + 1] : 'ATLAS memory'));
  const links = data.notes.reduce((n, x) => n + x.out.length + x.lists.length + x.code.length, 0);
  let line = `written   ${out}  (${data.notes.length} notes, ${data.lists.length} lists, ${data.code.length} code files, ${links} links)`;
  if (argv.includes('--open')) line += (await openInBrowser(out)) ? '\nopened in the browser' : '\ncould not open a browser from here: open the file by hand';
  return line;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(`${await main(process.argv.slice(2))}\n`); } catch (err) { process.stderr.write(`brain: ${err.message}\n`); process.exitCode = err.usage ? 2 : 1; }
}

export { collect, page, main, PRIVATE };
