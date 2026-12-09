# Find — one or two places, before anything is read

The index answers most questions (`recall.md`). When it does not name the thing, or the
question is "where", the tool is asked, and it answers with places: a note's path, a list
with the row that matched, a definition with its file and its lines.

```
node "${CLAUDE_PLUGIN_ROOT}/tools/find.mjs" "<vault>" "<the question, in the person's words>" [--k 2] [--graph "<graph.json>"]
```

Then read what it named and nothing else: the note whole (a note is never used from its
description alone), the rows of a list through `lists.mjs`, the lines of a definition and
not its file.

```
1. note  github-repo-rules  [feedback]
   C:/notes/vault/github-repo-rules.md
   Rules for creating a GitHub repository: private by default, README in English, MIT
2. list  film  132 rows · title | year | vote | seen | notes
   C:/notes/vault/lists/film.md
   row: Inception | 2010 | 9 | 2026-11-02 | heist in dreams
3. code  retryPayment  function_declaration  in shop
   C:/work/shop/src/pay.ts:40-95
```

## How to ask

In the words the person used, plus the name of the thing when you know it. It matches words,
not meaning: "the rules for a new repository" finds a note whose name or description says
repository; "how we start a project" may not. A name of code is found only as it is written
(`retryPayment`, `parse_config`, or anything in backticks), in the graph given with
`--graph`, or in `<vault>/.atlas/graph.json` when it is there (`codegraph.mjs scan <root>
--out "<vault>/.atlas/graph.json"` makes it; `codegraph.mjs where <graph.json> <name>` asks
the graph alone).

`--k` is how many notes and lists come back, two unless told. More than two only when the
first two were read and neither was it.

## When it says nothing

"Nothing in memory names that" is an answer, and it is passed on as it is. Before that, one
more try is worth it when the question was a paraphrase: `embed.mjs search "<vault>" "<the
question>" --k 3 --words`, which needs its package and says so when it is missing. Never a
fact invented to fill the gap, and never the whole vault read to be sure.

## A procedure or a style, asked for by name

"Follow the rules in memory for a GitHub repository", "use the style of that app": find the
note, read it whole, and follow it as written. A step the note does not cover is asked about,
not improvised and then reported as the procedure. A note marked `SUSPECT` is followed with
the warning said first; a note marked `SUPERSEDED` is not followed: its winner is.
