# Lists — what is rows, not a fact

A note is one fact. The films watched, the series and the season reached, recipes, books
read, places to go back to: those are rows. Written as a note they would be read whole every
time one row is asked about. A list is a markdown table in `<vault>/lists/<name>.md` that the
person can open and edit by hand, and that one tool reads and writes:

```
node "${CLAUDE_PLUGIN_ROOT}/tools/lists.mjs" <command> "<vault>" …
```

**A list is never read with the Read tool and never edited by hand from here.** Rows are asked
for, and what comes back is the rows asked for. That is the whole saving.

## Which list, and whether there is one

`names "<vault>"` prints every list with its rows and its fields. The index names them too,
one line each, and the recall hook names a list when the prompt says its name. A request
about rows with no list for them ("I watched this film" and no `film` list): offer to make
one, name the fields you would give it, and make it on a yes.

```
lists.mjs new "<vault>" film --fields title,year,vote,seen,notes --description "Films watched, with a vote out of ten"
```

The first field is the key: the name a row is known by. Choose the fields from what the
person said they want to keep, few, and in the vault's language. `field "<vault>" <list>
<name>` adds a column later. The tool adds the list's line to `MEMORY.md`.

## Writing a row

```
lists.mjs add "<vault>" film title="Arrival" year=2016 vote=8 seen=2026-09-01
lists.mjs set "<vault>" serie "Severance" season=3 status="up to date"
lists.mjs remove "<vault>" film "Arrival"
```

`add` refuses a key the list already has, whatever its letter case or accents, and prints the
row that is there: that is the answer to "have I seen this one". Then `set` changes it. A
field the list does not have is refused with the names it accepts; fix the name, and add a
column only when the person wants one. Dates are written `YYYY-MM-DD`, so they sort. What the
person did not say is left empty, never filled in from general knowledge: a year or a
director looked up is your research, not their memory, unless they ask for it to be kept.

## Reading rows

```
lists.mjs show "<vault>" film --fields title,vote                    every row, two columns
lists.mjs show "<vault>" film --where "vote>=8" --sort -seen --limit 10
lists.mjs show "<vault>" serie --where "status~waiting"
lists.mjs show "<vault>" film --count
lists.mjs find "<vault>" "blade runner"                              the word in any list, any cell
```

`--where` may be repeated; `=` equal, `!=` different, `~` contains, `>` `>=` `<` `<=` as
numbers when both sides are numbers and as text otherwise. Ask for the columns the question
needs: "suggest a film like this one" needs the titles and the votes, not the notes of every
row.

## What a list is for, by the request

- "I watched X" → `add` (or `set` when it is there), then say what was written in one line.
- "Suggest one I have not seen, like X" → `show` the titles with their votes, and suggest
  from outside the list. What is in the list is the taste and the exclusions; the suggestion
  is yours and is said to be yours.
- "Is there a new season of something I follow" → `show` the series with the season reached.
  Whether a new season exists is not in memory and not in your head: it is looked up, with
  `atlas-research` or a web search, and each answer names its source. No way to look it up
  in this session: say so and give the list, never a guess.
- A fact about the taste itself ("no horror", "votes are out of ten") is a note, type `user`,
  linked to the list with `[[lists/film]]`.

## Not a list

One fact, however short: a note. A procedure: a note (`write.md`). Rows that exist somewhere
else and are kept there (a spreadsheet, an app's own export): a `reference` note that points
at it, never a copy that goes stale.
