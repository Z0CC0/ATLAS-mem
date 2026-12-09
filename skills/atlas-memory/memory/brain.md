# Brain — the memory, for the person to look at

The notes are written for a model to find. This is for the person they belong to: one HTML
page with every note, every list and every code file a note is linked to, as a graph (a
point per document, a line per link) and as a plain list of documents. A click opens the
document to read; a list opens as a table that sorts and filters.

```
node "${CLAUDE_PLUGIN_ROOT}/tools/brain.mjs" "<vault>" [<out.html>] [--open]
```

Without a second path the page is written to `<vault>/.atlas/brain.html`. `--open` opens it
in the browser when the person asked to see it; the tool says when it could not, and then
the path is given to open by hand. Say the line the tool printed (how many notes, lists,
code files and links) and where the page is. Nothing else needs saying.

## What it is and is not

- A picture taken when the command ran. After notes change, the page is made again; it does
  not follow the vault by itself, and it says its date.
- Read-only. Nothing on the page changes a note. A change the person asks for after reading
  is `write.md`, `lists.md` or `tidy.md`, and then the page is made again.
- One file, nothing fetched from the network, no server. It can be opened on any machine the
  file is copied to. `<private>` spans are replaced by a marker before the page is written,
  so the file never contains them; everything else in the notes is in it, which is worth one
  line before the person sends it to someone.

## Reading the graph with the person

A point with no line is a note nothing links to: not wrong, and often a note that deserves a
`[[link]]` to its neighbours (`tidy.md`). A red dashed ring is a note `memcheck` holds as
suspect. A dotted line goes to code a note describes; the code itself is not in the page.
Asked "why are these two linked": the line is a `[[wikilink]]` or a markdown link in one of
the two notes; open that note and quote the sentence.
