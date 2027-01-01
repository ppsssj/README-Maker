# Changelog

## Unreleased

### Experiment: visual editor (branch `experiment/milkdown-editor`)

- The editor is now built on Milkdown. Text looks the way it will on GitHub, without Markdown symbols.
- Enter goes on to the next paragraph. `/` or the + button adds lists, tables, images and more.
- A bar over selected text makes it bold, italic, struck through, code or a link.
- Nested lists, checklists, quotes and tables are edited in place. HTML is shown rendered, with its source one click away.
- Buttons in the title bar switch between the editor and the Markdown source.

### Fixed

- Editing one block no longer rewrites the rest of the file. Nested lists, code inside lists, indented and `~~~` code, underlined headings, line breaks and other Markdown are kept as written.
- Typing right before the file changes elsewhere no longer loses the typed text.
- Saving right after typing, or while composing Korean text, includes the last input.
- Typing right after select all no longer loses the first letters.
- Undo right after typing takes back only the last input instead of dropping it with a warning.
- Code that contains ``` no longer breaks out of its code block.
- An empty file can be started with one click. The box that said "drop it here" did not accept drops.
- Level 5 and 6 headings show their real level.

### Changed

- Markdown that the editor cannot edit as a block is shown as a protected card with an **Edit Markdown** option.
- Toolbar items can be clicked, not only dragged. The new block goes below the one being edited.
- Numbered lists are edited as lists.
