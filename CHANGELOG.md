# Changelog

## Unreleased

### Fixed

- Editing one block no longer rewrites the rest of the file. Nested lists, code inside lists, indented and `~~~` code, underlined headings, line breaks and other Markdown are kept as written.
- Typing right before the file changes elsewhere no longer loses the typed text.
- Saving right after typing, or while composing Korean text, includes the last input.
- Typing right after select all no longer loses the first letters.
- Undo right after typing takes back only the last input instead of dropping it with a warning.
- Code that contains ``` no longer breaks out of its code block.
- Level 5 and 6 headings show their real level.

### Changed

- Markdown that the editor cannot edit as a block is shown as a protected card with an **Edit Markdown** option.
- Numbered lists are edited as lists.
