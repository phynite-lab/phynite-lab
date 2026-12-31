# Project notes and Labbook

Open **Labbook** from a project. Use the plus beside **Project note** to create a document. The label opens a list of notes in that project. A local link opens a specific note on the same desktop while that address is active. It gives no other computer access.

## Write and read

Existing notes open as documents. The pencil opens the source editor. Use Markdown headings, lists, tables, links and fenced code. Write inline math between single dollar signs or use display math on separate lines.

```markdown
For a fixed cell, compare the energy per atom at two cutoffs.

$$
\Delta E_i = \frac{\left| E_i - E_{i-1} \right|}{N_{\mathrm{atoms}}}
$$
```

**Preview** renders the current draft. KaTeX runs with trust disabled. Raw HTML stays inert and Markdown images are links, so reading a note does not fetch an external image. Use Cmd/Ctrl-F in the source field to find text, Cmd/Ctrl-B to emphasize a selection and Cmd/Ctrl-S to checkpoint now. **Done** saves and returns to reading. The options menu downloads the current Markdown, including unsaved text. A note can contain up to 1 MiB of UTF-8. Keep large images in project files.

## Save, compare and recover

The editor saves an independent browser draft after 500 ms idle and an app draft after one second. During continuous typing, the respective deadlines are two and five seconds. After 1.25 seconds of inactivity, the local core saves changed text and title as an immutable revision with a parent and checksum. A delayed acknowledgement preserves any typing since that save. The Activity list opens specific revisions for comparison. A comment attaches to the revision being discussed. Send it explicitly using the arrow or Cmd/Ctrl-Enter.

A concurrent edit stops an automatic overwrite. Compare the latest revision, save a copy, or keep the draft as a separate note before opening the newest text. If the browser blocks recovery storage, the local app still saves revisions. Keep the editor open until Saved appears. If both storage paths fail, keep the tab open and export a copy. Browser recovery is scoped to the owner, project, note and editor. It requires the local UI to remain available.

Previous proposals remain accessible through the options menu. Review the exact text before accepting a change. Accepting records a revision with the proposal provenance. An edit that advances the head makes an older proposal stale. This cannot launch a calculation.

## Scope

- A local project archive includes notes, drafts, comments and revisions. Project synchronization and Research Memory exclude these private records.
- The desktop Labbook board keeps its threads in local workspace storage, outside project archives. Creation is explicit. Later title and body edits autosave. **Done** returns to reading. Closing during an edit waits for a successful save and leaves the draft open on conflict. The activity log preserves comments, status changes, edits, assignments and restoration. Older entries retain their original replies without invented events.
- On the Research website the selected workspace controls access. Creating a team entry or editing an existing one writes to that workspace. No local note is uploaded by opening it.

For an isolated test, start a disposable desktop with no account or personal data. Run `node scripts/smoke-labbook.mjs --isolated PORT` and repeat with `--dark --webkit`. This writes a test project and a local discussion. The script simulates a solver inventory and installer only for the connector test. It does not start a solver or download tools.
