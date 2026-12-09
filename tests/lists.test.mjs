// Lists: rows kept in a markdown table a person can edit, read and written only through the tool,
// and named by the recall hook when a prompt says a list's name.
// node --test tests/lists.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const tool = path.join(here, '..', 'tools', 'lists.mjs');
const lists = await import(pathToFileURL(tool).href);
const recall = createRequire(import.meta.url)(path.join(here, '..', 'hooks', 'atlas-recall.js'));

const vault = () => fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-lists-'));
const run = (...args) => lists.main(args);
const refused = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function films(v) {
  run('new', v, 'Film', '--fields', 'Title,year,vote,seen,notes', '--description', 'Films watched, with a vote');
  run('add', v, 'film', 'title=Inception', 'year=2010', 'vote=9', 'seen=2026-11-02', 'notes=dreams | heist');
  run('add', v, 'film', 'title=Il Padrino', 'year=1972', 'vote=10', 'seen=2026-01-15');
  run('add', v, 'film', 'title=Amélie', 'year=2001', 'vote=7,5');
  return v;
}

test('a new list is a markdown table with its fields as the header, and one line in the index', () => {
  const v = vault();
  fs.writeFileSync(path.join(v, 'MEMORY.md'), '# Memory\n- [A note](a-note.md) — hook\n');
  const out = run('new', v, 'Film', '--fields', 'Title, year,vote', '--description', 'Films watched');
  assert.match(out, /fields: title, year, vote \(key: title\)/);
  assert.match(out, /one line added to MEMORY\.md/);
  const text = fs.readFileSync(path.join(v, 'lists', 'film.md'), 'utf8');
  assert.match(text, /^---\nname: film\ndescription: Films watched\n---\n\n\| title \| year \| vote \|\n\|---\|---\|---\|\n$/);
  const index = fs.readFileSync(path.join(v, 'MEMORY.md'), 'utf8');
  assert.match(index, /- \[A note\]\(a-note\.md\) — hook\n- \[film\]\(lists\/film\.md\) — list: Films watched\./);
  refused(() => run('new', v, 'film', '--fields', 'a'), /already exists/);
  refused(() => run('new', v, 'books'), /needs its fields/);
});

test('without an index the line is printed, and no MEMORY.md is created', () => {
  const v = vault();
  assert.match(run('new', v, 'film', '--fields', 'title'), /no MEMORY\.md in this vault; the index line would be:\n- \[film\]/);
  assert.ok(!fs.existsSync(path.join(v, 'MEMORY.md')));
});

test('add refuses a key that is there whatever its case or accents, and a field the list lacks', () => {
  const v = films(vault());
  refused(() => run('add', v, 'film', 'title=INCEPTION'), /already in the list: Inception \| 2010 \| 9/);
  refused(() => run('add', v, 'film', 'title=amelie', 'vote=8'), /already in the list: Amélie/);
  refused(() => run('add', v, 'film', 'title=Heat', 'rating=8'), /no field "rating" in this list\. Its fields: title, year, vote, seen, notes/);
  refused(() => run('add', v, 'film', 'year=1995'), /a row needs its key: title=/);
  assert.equal(run('show', v, 'film', '--count'), '3');
});

test('a pipe inside a value survives the file and comes back as it went in', () => {
  const v = films(vault());
  assert.match(fs.readFileSync(path.join(v, 'lists', 'film.md'), 'utf8'), /\| Inception \| 2010 \| 9 \| 2026-11-02 \| dreams \\\| heist \|/);
  const { rows } = JSON.parse(run('show', v, 'film', '--where', 'title=inception', '--json'));
  assert.equal(rows[0].notes, 'dreams | heist');
});

test('set changes a row found by its key, and never makes two rows of one name', () => {
  const v = films(vault());
  assert.match(run('set', v, 'film', 'amelie', 'vote=8', 'notes=rewatched'), /Amélie \| 2001 \| 8 \|  \| rewatched/);
  refused(() => run('set', v, 'film', 'Heat', 'vote=8'), /no row "Heat"/);
  refused(() => run('set', v, 'film', 'amelie', 'title=Inception'), /another row is already called "Inception"/);
  refused(() => run('set', v, 'film', 'amelie'), /nothing to change/);
  assert.match(run('remove', v, 'film', 'il padrino'), /removed from film: Il Padrino[\s\S]*2 rows/);
});

test('show filters, sorts numbers as numbers and dates as text, and gives only the columns asked for', () => {
  const v = films(vault());
  assert.equal(run('show', v, 'film', '--where', 'vote>=8', '--sort', '-vote', '--fields', 'title,vote'), 'film: 2 rows matching, of 3 · title | vote\nIl Padrino | 10\nInception | 9');
  // 7,5 is a number below 8, and 10 is above 9: neither is compared as text
  assert.equal(run('show', v, 'film', '--where', 'vote<8', '--fields', 'title'), 'film: 1 row matching, of 3 · title\nAmélie');
  // an empty cell is neither before nor after a date, and sorts last
  assert.equal(run('show', v, 'film', '--sort', 'seen', '--fields', 'title'), 'film: 3 rows · title\nIl Padrino\nInception\nAmélie');
  assert.equal(run('show', v, 'film', '--where', 'seen>2026-06-01', '--fields', 'title'), 'film: 1 row matching, of 3 · title\nInception');
  assert.equal(run('show', v, 'film', '--where', 'notes~HEIST', '--where', 'year=2010', '--count'), '1');
  assert.match(run('show', v, 'film', '--limit', '1'), /^film: first 1 of 3 rows · /);
  refused(() => run('show', v, 'film', '--where', 'rating>3'), /no field "rating"/);
  refused(() => run('show', v, 'film', '--fields', 'title,director'), /no field "director"/);
  refused(() => run('show', v, 'books'), /no list "books"\. Lists here: film\./);
});

test('find looks in every list, wants every word, and says when it settled for some', () => {
  const v = films(vault());
  run('new', v, 'serie', '--fields', 'title,season');
  run('add', v, 'serie', 'title=Il Padrino della serie', 'season=1');
  assert.equal(run('find', v, 'padrino', '1972'), 'film: Il Padrino | 1972 | 10 | 2026-01-15 | ');
  assert.equal(run('find', v, 'padrino').split('\n').length, 2);
  assert.equal(run('find', v, 'padrino', '--list', 'serie'), 'serie: Il Padrino della serie | 1');
  assert.match(run('find', v, 'inception', 'zzz'), /^no row holds every word; these hold some:\nfilm: Inception/);
  assert.equal(run('find', v, 'zzz'), 'no row holds those words');
});

test('a list edited by hand is read as it is, and what surrounds the table is kept', () => {
  const v = vault();
  fs.mkdirSync(path.join(v, 'lists'));
  const file = path.join(v, 'lists', 'books.md');
  fs.writeFileSync(file, '---\nname: books\ndescription: Books read\nappAddedThis: true\n---\n\nKept by hand since 2024.\n\n| Title | Author |\n| :--- | ---: |\n| Dune | Herbert |\n\nA line after the table.\n');
  assert.equal(run('show', v, 'books'), 'books: 1 row · title | author\nDune | Herbert');
  run('add', v, 'books', 'title=Solaris', 'author=Lem');
  run('field', v, 'books', 'vote');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /appAddedThis: true\n---\n\nKept by hand since 2024\.\n\n\| title \| author \| vote \|/);
  assert.match(text, /\| Solaris \| Lem \|  \|\n\nA line after the table\.\n$/);
  // a file with no table is named as unreadable, never guessed at
  fs.writeFileSync(path.join(v, 'lists', 'broken.md'), 'just words\n');
  assert.match(run('names', v), /books {2}2 rows {2}fields: title, author, vote {2}— Books read\nbroken {2}unreadable: no table in the file/);
  refused(() => run('show', v, 'broken'), /holds no table/);
});

test('from the command line: a refusal is exit 1 on stderr, a wrong call is exit 2', () => {
  const v = films(vault());
  const ok = spawnSync(process.execPath, [tool, 'show', v, 'film', '--count'], { encoding: 'utf8' });
  assert.equal(ok.status, 0); assert.equal(ok.stdout, '3\n');
  const dup = spawnSync(process.execPath, [tool, 'add', v, 'film', 'title=inception'], { encoding: 'utf8' });
  assert.equal(dup.status, 1); assert.match(dup.stderr, /^lists: already in the list/);
  assert.equal(spawnSync(process.execPath, [tool, 'nope'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [tool, 'names', path.join(v, 'missing')], { encoding: 'utf8' }).status, 1);
});

test('no note-reading tool sees a list: the folder is beside the notes, not among them', () => {
  const v = films(vault());
  fs.writeFileSync(path.join(v, 'a-note.md'), '---\nname: A note\ndescription: About gardening tools\n---\n\nBody.\n');
  assert.deepEqual(recall.readNotes(v).map((n) => n.slug), ['a-note']);
});

test('the recall hook names a list when the prompt says its name, once a session, and not otherwise', () => {
  const v = films(vault());
  run('new', v, 'ricette', '--fields', 'name,time', '--description', 'Recipes that worked');
  const found = recall.readLists(v);
  assert.deepEqual(found.map((l) => [l.slug, l.rows]), [['film', 3], ['ricette', 0]]);
  const named = (p) => recall.listsNamed(p, found).map((l) => l.slug);
  assert.deepEqual(named('ho visto questo film, guarda la mia memoria film'), ['film']);
  assert.deepEqual(named('which films did I like most'), ['film']);
  assert.deepEqual(named('una ricetta veloce per stasera'), ['ricette']);
  assert.deepEqual(named('fix the parser of the build'), []);
  assert.deepEqual(named('filming starts tomorrow'), [], 'a longer word that starts the same is another word');

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-lhome-'));
  fs.writeFileSync(path.join(home, 'atlas.json'), JSON.stringify({ vault: v }));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home };
  delete env.ATLAS_SKIP_HOOKS;
  const hook = path.join(here, '..', 'hooks', 'atlas-recall.js');
  const ask = (prompt, session) => spawnSync(process.execPath, [hook], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt, cwd: home, session_id: session }), encoding: 'utf8', env }).stdout;
  const session = `lists-${process.pid}-${Date.now()}`;
  const first = JSON.parse(ask('guarda la mia memoria film e proponimene uno nuovo', session)).hookSpecificOutput.additionalContext;
  assert.match(first, /Lists in .*lists this may be about\. Ask tools\/lists\.mjs for the rows needed/);
  assert.match(first, /\n- film \(3 rows\): Films watched, with a vote$/);
  assert.doesNotMatch(first, /Inception/, 'no row of the list is in the context');
  assert.equal(ask('e un altro film ancora, per favore', session), '', 'named once a session');
  assert.equal(ask('sistema il parser della build per favore', `${session}-b`), '');
});
