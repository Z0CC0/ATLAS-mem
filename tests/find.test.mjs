// find: one or two places for a question, across notes, lists and the code graph, by the words.
// node --test tests/find.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const tool = path.join(here, '..', 'tools', 'find.mjs');
const finder = await import(pathToFileURL(tool).href);
const lists = await import(pathToFileURL(path.join(here, '..', 'tools', 'lists.mjs')).href);
const cg = await import(pathToFileURL(path.join(here, '..', 'tools', 'codegraph.mjs')).href);
const parse = await import(pathToFileURL(path.join(here, '..', 'tools', 'parse.mjs')).href);
await parse.load(['x.js']);

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const note = (name, description, body = '', extra = '') => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: project\n${extra}---\n\n${body}\n`;

function vault() {
  const v = tmp('atlas-find-');
  const notes = {
    'github-repo-rules': `---\nname: GitHub repo rules\ndescription: Rules for creating a GitHub repository, private by default\nmetadata:\n  type: feedback\n  kind: procedure\n---\n\n1. Private by default.\n`,
    'atlas-style': `---\nname: ATLAS style\ndescription: Visual style of the ATLAS apps, black with one red\nmetadata:\n  type: reference\n  kind: style\n---\n\nColours and type.\n`,
    'retry-limit': note('Retry limit', 'Why the retry limit is 3', 'The payment API locks the account at 5. <private>the vendor password is hunter2</private>'),
    'old-retry': note('Old retry limit', 'Why the retry limit was 5', 'Before the lockout.', '  superseded: 2026-10-01 by [[retry-limit]]\n'),
    'tomatoes': note('Tomatoes', 'When to plant them', 'Bicycles appear here once, and gardening twice: gardening.'),
  };
  for (let i = 0; i < 8; i += 1) notes[`other-${i}`] = note(`Other ${i}`, `Something unrelated number ${i}`, 'Nothing here.');
  for (const [slug, text] of Object.entries(notes)) fs.writeFileSync(path.join(v, `${slug}.md`), text);
  lists.main(['new', v, 'film', '--fields', 'title,year,vote', '--description', 'Films watched, with a vote']);
  lists.main(['add', v, 'film', 'title=Inception', 'year=2010', 'vote=9']);
  lists.main(['add', v, 'film', 'title=Blade Runner 2049', 'year=2017', 'vote=9']);
  lists.main(['new', v, 'serie', '--fields', 'title,season', '--description', 'TV series followed and the last season watched']);
  lists.main(['add', v, 'serie', 'title=Severance', 'season=2']);
  return v;
}

test('two words are one when they differ by an ending, and not when one only starts like the other', () => {
  assert.ok(finder.same('film', 'films'));
  assert.ok(finder.same('ricetta', 'ricette'));
  assert.ok(finder.same('repository', 'repositories'));
  assert.ok(!finder.same('film', 'filming'));
  assert.ok(!finder.same('git', 'github'));
  assert.ok(!finder.same('progetto', 'progress'));
});

test('a request for a procedure finds the note that holds it, with its type and kind', async () => {
  const v = vault();
  const found = await finder.find(v, 'crea la repo di questo lavoro, segui le regole per i repository github');
  assert.equal(found[0].kind, 'note');
  assert.equal(found[0].slug, 'github-repo-rules');
  assert.equal(found[0].type, 'feedback, procedure');
  assert.equal(found[0].path, path.join(v, 'github-repo-rules.md'));
  const style = await finder.find(v, 'copia lo stile di atlas');
  assert.equal(style[0].slug, 'atlas-style');
});

test('at most k places come back, and nothing when nothing names it', async () => {
  const v = vault();
  assert.ok((await finder.find(v, 'retry limit github repository atlas style')).length <= 2);
  assert.equal((await finder.find(v, 'retry limit github repository atlas style', { k: 4 })).length, 4);
  assert.deepEqual(await finder.find(v, 'quantum chromodynamics'), []);
  assert.match(finder.say([], v), /^nothing in memory names that/);
});

test('one word in a body is chance, two are a match; a superseded note comes after its winner', async () => {
  const v = vault();
  assert.deepEqual(await finder.find(v, 'bicycles'), []);
  assert.equal((await finder.find(v, 'bicycles and gardening'))[0].slug, 'tomatoes');
  const retry = await finder.find(v, 'retry limit');
  assert.deepEqual(retry.map((r) => r.slug), ['retry-limit', 'old-retry']);
  assert.equal(retry[1].superseded, true);
  assert.match(finder.say(retry, v), /2\. note {2}old-retry.*SUPERSEDED: follow its winner/);
});

test('a private span is never matched and never printed', async () => {
  const v = vault();
  assert.deepEqual(await finder.find(v, 'vendor password hunter2'), []);
  assert.doesNotMatch(JSON.stringify(await finder.find(v, 'retry limit', { k: 8 })), /hunter2/);
});

test('a suspect note says so', async () => {
  const v = vault();
  fs.mkdirSync(path.join(v, '.atlas'));
  fs.writeFileSync(path.join(v, '.atlas', 'links.json'), JSON.stringify({ notes: { 'retry-limit': { trust: 'suspect', links: [] } } }));
  const found = await finder.find(v, 'retry limit', { k: 1 });
  assert.equal(found[0].suspect, true);
  assert.match(finder.say(found, v), /SUSPECT: its code has changed/);
});

test('a list is found by its name, and by one of its rows, and then the row comes too', async () => {
  const v = vault();
  const byName = await finder.find(v, 'guarda la mia memoria film e proponimene uno nuovo');
  assert.equal(byName[0].kind, 'list');
  assert.equal(byName[0].slug, 'film');
  assert.equal(byName[0].rows, 2);
  assert.deepEqual(byName[0].matching, [], 'the name of a list names no row');
  const byRow = await finder.find(v, 'ho visto Inception');
  assert.equal(byRow[0].slug, 'film');
  assert.deepEqual(byRow[0].matching, [{ title: 'Inception', year: '2010', vote: '9' }]);
  const said = finder.say(byRow, v);
  assert.match(said, /1\. list {2}film {2}2 rows · title \| year \| vote/);
  assert.match(said, /row: Inception \| 2010 \| 9/);
  assert.match(said, /never the whole file/);
  assert.equal((await finder.find(v, 'delle serie che ho visto è uscita una nuova stagione'))[0].slug, 'serie');
});

test('only what looks like a name of code is looked for in the graph', () => {
  assert.deepEqual(finder.codeNames('where is retryPayment and parse_config, also `Thing.run()` and the limit'), ['Thing.run', 'retryPayment', 'parse_config'].map((n) => n.split('.').pop()));
  assert.deepEqual(finder.codeNames('dove sono le regole per i repository'), []);
});

test('a definition is answered with its file and its lines, from the graph', { skip: parse.ready('x.js') ? false : 'the optional parser is not installed' }, async () => {
  const v = vault();
  const root = tmp('atlas-find-root-');
  const proj = path.join(root, 'shop');
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'src', 'pay.js'), '// payments\n\nfunction retryPayment(n) {\n  if (n > 3) return false;\n  return true;\n}\n\nfunction other() { return retryPayment(1); }\n\nmodule.exports = { retryPayment, other };\n');
  const g = await cg.scan(root, {});
  assert.deepEqual(cg.where(g, 'retryPayment').map((f) => [f.how, f.project, f.path, f.first, f.last]), [['exact', 'shop', 'src/pay.js', 3, 6]]);
  assert.equal(cg.where(g, 'retrypayment')[0].how, 'case');
  assert.equal(cg.where(g, 'Payment')[0].how, 'contains');
  assert.deepEqual(cg.where(g, 'nothingLikeThis'), []);
  assert.match(cg.whereReport(g, 'retryPayment'), /^shop\/src\/pay\.js:3-6 {2}\S+ retryPayment {2}called by 1, calls 0$/);
  assert.match(cg.whereReport(g, 'zzz'), /^no top-level definition named "zzz" in this graph$/);

  fs.mkdirSync(path.join(v, '.atlas'), { recursive: true });
  fs.writeFileSync(path.join(v, '.atlas', 'graph.json'), JSON.stringify(g));
  const found = await finder.find(v, 'where is retryPayment and why is the retry limit 3', { k: 1 });
  assert.deepEqual(found.map((f) => f.kind), ['note', 'code']);
  assert.equal(found[1].path, path.join(proj, 'src', 'pay.js'));
  assert.deepEqual([found[1].first, found[1].last], [3, 6]);
  assert.match(finder.say(found, v), /2\. code {2}retryPayment .* in shop\n {3}.*pay\.js:3-6$/);
  // a name that is only contained in another is not offered as that definition
  assert.deepEqual((await finder.find(v, 'where is `Payment`', { k: 1 })).filter((f) => f.kind === 'code'), []);
});

test('from the command line', () => {
  const v = vault();
  const ok = spawnSync(process.execPath, [tool, v, 'regole per i repository github', '--k', '1'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /^1\. note {2}github-repo-rules {2}\[feedback, procedure\]\n/);
  assert.equal(ok.stdout.trim().split('\n').length, 3);
  const json = spawnSync(process.execPath, [tool, v, 'film', '--json'], { encoding: 'utf8' });
  assert.equal(JSON.parse(json.stdout)[0].slug, 'film');
  assert.equal(spawnSync(process.execPath, [tool, v], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [tool, path.join(v, 'missing'), 'x'], { encoding: 'utf8' }).status, 1);
});
