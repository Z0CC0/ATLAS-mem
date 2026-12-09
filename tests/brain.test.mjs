// brain: the one page a person opens to look at the memory. What it holds, what it must never
// hold, and that the script in it is a script.
// node --test tests/brain.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const tool = path.join(here, '..', 'tools', 'brain.mjs');
const brain = await import(pathToFileURL(tool).href);
const lists = await import(pathToFileURL(path.join(here, '..', 'tools', 'lists.mjs')).href);

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const note = (name, description, type, body, extra = '') => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: ${type}\n${extra}---\n\n${body}\n`;

function vault() {
  const v = tmp('atlas-brain-');
  fs.writeFileSync(path.join(v, 'MEMORY.md'), '# Memory\n');
  fs.writeFileSync(path.join(v, 'repo-rules.md'), note('Repo rules', 'Rules for a new repository', 'feedback', '1. Private.\n\nSee [[style]], [[style|the style]], [[no-such-note]] and [[repo-rules]].', '  kind: procedure\n'));
  fs.writeFileSync(path.join(v, 'style.md'), note('Style', 'How the apps look', 'reference', 'Black and red. The films are in [[lists/film]] and [the series](lists/serie.md); rules in [rules](repo-rules.md).\n\nA note may say </script><script>alert(1)</script> and $& and `code`.', '  kind: style\n'));
  fs.writeFileSync(path.join(v, 'retry.md'), note('Retry', 'Why the retry limit is 3', 'project', 'Stops at 3. <private>the key is hunter2</private> After.\n\n```\n<private>second secret</private>\n```', '  source: auto\n'));
  fs.writeFileSync(path.join(v, 'old.md'), note('Old', '(superseded) the limit was 5', 'project', 'Was 5.', '  superseded: 2026-10-01 by [[retry]]\n'));
  lists.main(['new', v, 'film', '--fields', 'title,vote', '--description', 'Films watched']);
  lists.main(['add', v, 'film', 'title=Inception', 'vote=9']);
  lists.main(['new', v, 'serie', '--fields', 'title,season']);
  fs.mkdirSync(path.join(v, '.atlas'), { recursive: true });
  fs.writeFileSync(path.join(v, '.atlas', 'links.json'), JSON.stringify({ notes: {
    retry: { trust: 'suspect', links: [{ repo: 'C:\\work\\shop', file: 'src\\pay.ts', symbol: 'retryPayment' }, { repo: 'C:\\work\\shop', file: 'src\\pay.ts', symbol: 'MAX_RETRY' }] },
    style: { trust: 'firm', links: [{ repo: '/work/atlas/', file: 'ui/theme.css', symbol: 'root' }] },
    gone: { trust: 'firm', links: [{ repo: '/work/x', file: 'a.js', symbol: 'a' }] },
  } }));
  return v;
}

test('the page holds every note, list and linked code file, and the links between them', () => {
  const data = brain.collect(vault());
  assert.deepEqual(data.notes.map((n) => n.slug), ['old', 'repo-rules', 'retry', 'style']);
  const by = Object.fromEntries(data.notes.map((n) => [n.slug, n]));
  // a link to itself and a link to a note that is not there are not lines
  assert.deepEqual(by['repo-rules'].out, ['style']);
  assert.deepEqual(by.style.out, ['repo-rules']);
  assert.deepEqual(by.style.lists.sort(), ['film', 'serie']);
  assert.equal(by['repo-rules'].kind, 'procedure');
  assert.equal(by['repo-rules'].type, 'feedback');
  assert.equal(by.retry.suspect, true);
  assert.equal(by.retry.auto, true);
  assert.equal(by.old.superseded, true);
  assert.equal(by.style.suspect, false);
  assert.match(by.retry.changed, /^\d{4}-\d{2}-\d{2}$/);
  // two definitions in one file are one point; a link of a note that is gone makes none
  assert.deepEqual(data.code, [{ id: '1', repo: 'shop', file: 'src/pay.ts', symbols: ['retryPayment', 'MAX_RETRY'] }, { id: '2', repo: 'atlas', file: 'ui/theme.css', symbols: ['root'] }]);
  assert.deepEqual(by.retry.code, ['1']);
  assert.deepEqual(data.lists.map((l) => [l.slug, l.fields, l.rows.length]), [['film', ['title', 'vote'], 1], ['serie', ['title', 'season'], 0]]);
  assert.deepEqual(data.lists[0].rows, [{ title: 'Inception', vote: '9' }]);
});

test('a private span is in no part of the page', () => {
  const v = vault();
  const html = brain.page(brain.collect(v));
  assert.doesNotMatch(html, /hunter2|second secret/);
  assert.ok(html.includes(JSON.stringify(brain.PRIVATE).slice(1, -1)), 'a marker stands where it was');
  assert.match(html, /Stops at 3\. .* After\./);
});

test('a note cannot end the script, change the page, or be read as a replacement pattern', () => {
  const html = brain.page(brain.collect(vault()), 'A <title> & "more"');
  assert.match(html, /<title>A &lt;title&gt; &amp; &quot;more&quot;<\/title>/);
  assert.equal(html.split('</script>').length, 2, 'the only </script> is the page\'s own');
  assert.ok(html.includes('\\u003c/script>\\u003cscript>alert(1)'));
  assert.ok(html.includes('and $& and `code`'));
  assert.doesNotMatch(html, /__ATLAS_(DATA|TITLE)__/);
});

test('the script of the page parses, and the data in it is the data collected', () => {
  const data = brain.collect(vault());
  const html = brain.page(data);
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  assert.doesNotThrow(() => new vm.Script(script), 'a syntax error would leave an empty page');
  const literal = /^const DATA = (.*);$/m.exec(script)[1];
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInNewContext(`(${literal})`))), JSON.parse(JSON.stringify(data)));
  // nothing is fetched: the page works from a file, with no network
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href=|@import|fetch\(|https?:\/\/(?!code\.claude\.com)[a-z]/i);
});

test('an empty vault makes a page that says it is empty', () => {
  const v = tmp('atlas-brain-empty-');
  const data = brain.collect(v);
  assert.deepEqual([data.notes, data.lists, data.code], [[], [], []]);
  assert.match(brain.page(data), /This memory is empty/);
});

test('from the command line: written beside the sidecar unless told where, and a missing vault is refused', () => {
  const v = vault();
  const r = spawnSync(process.execPath, [tool, v], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = path.join(v, '.atlas', 'brain.html');
  assert.equal(r.stdout.trim(), `written   ${out}  (4 notes, 2 lists, 2 code files, 6 links)`);
  assert.ok(fs.statSync(out).size > 10000);
  const there = path.join(tmp('atlas-brain-out-'), 'deep', 'page.html');
  assert.equal(spawnSync(process.execPath, [tool, v, there, '--title', 'Mine'], { encoding: 'utf8' }).status, 0);
  assert.match(fs.readFileSync(there, 'utf8'), /<title>Mine<\/title>/);
  // the page beside the notes is not taken for a note by the next run
  assert.match(spawnSync(process.execPath, [tool, v], { encoding: 'utf8' }).stdout, /\(4 notes, /);
  assert.equal(spawnSync(process.execPath, [tool, path.join(v, 'missing')], { encoding: 'utf8' }).status, 1);
  assert.equal(spawnSync(process.execPath, [tool], { encoding: 'utf8' }).status, 2);
});
