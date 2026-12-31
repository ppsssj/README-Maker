# Changelog

## Unreleased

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
