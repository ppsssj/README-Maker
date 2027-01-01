import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { frontmatter } from "micromark-extension-frontmatter";
import { gfm } from "micromark-extension-gfm";
import type { RootContent } from "mdast";

/**
 * The Markdown file is the source of truth. Blocks are ranges of the original text:
 * a block the user did not touch is always written back from its own source, never
 * re-generated. All text handled here uses "\n" line endings.
 */

export interface Block {
  id: string;
  /** The exact text of the block. */
  source: string;
  /** What the block contains, for display. */
  label: string;
  /** Kinds that are shown but never edited visually, such as HTML. */
  protected: boolean;
  /** Front matter only works at the very top of the file. */
  pinned?: boolean;
}

/** A block as the editor sends it back: untouched, or with new Markdown. */
export type EditedBlock =
  | { id: string; type: "same" }
  | { id: string; type: "markdown"; source: string };

interface SourceNode {
  type: string;
  /** Offsets relative to the start of the owning block. */
  start: number;
  end: number;
}

interface SourceBlock extends Block {
  start: number;
  end: number;
  nodes: SourceNode[];
}

export interface ParsedDocument {
  text: string;
  blocks: SourceBlock[];
}

export type ComposeResult = { ok: true; text: string } | { ok: false };

export interface TextEditRange {
  start: number;
  end: number;
  text: string;
}

const LIST_START = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const PROTECTED: Record<string, string> = {
  html: "HTML",
  definition: "Link references",
  footnoteDefinition: "Footnote",
  yaml: "Front matter",
  toml: "Front matter"
};

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function parseNodes(text: string): RootContent[] {
  return fromMarkdown(text, {
    extensions: [gfm(), frontmatter(["yaml", "toml"])],
    mdastExtensions: [gfmFromMarkdown(), frontmatterFromMarkdown(["yaml", "toml"])]
  }).children;
}

function range(node: RootContent): { start: number; end: number } {
  return {
    start: node.position?.start.offset ?? 0,
    end: node.position?.end.offset ?? 0
  };
}

/** Leading indentation is part of a block: it is what makes indented code code. */
function includeIndent(text: string, offset: number): number {
  let start = offset;
  while (start > 0 && (text[start - 1] === " " || text[start - 1] === "\t")) {
    start -= 1;
  }
  return start === 0 || text[start - 1] === "\n" ? start : offset;
}

export function parseDocument(text: string, idPrefix = "block"): ParsedDocument {
  const blocks: SourceBlock[] = [];

  for (const node of parseNodes(text)) {
    const position = range(node);
    const start = includeIndent(text, position.start);
    const source = text.slice(start, position.end);
    const sourceNode = { type: node.type, start: position.start - start, end: position.end - start };

    const previous = blocks[blocks.length - 1];
    if (node.type === "definition" && previous?.nodes.every((item) => item.type === "definition")) {
      // A run of link references is one card, not one card per line.
      const shift = start - previous.start;
      previous.nodes.push({ type: node.type, start: sourceNode.start + shift, end: sourceNode.end + shift });
      previous.end = position.end;
      previous.source = text.slice(previous.start, position.end);
      continue;
    }

    const indentedCode = node.type === "code" && !/^ {0,3}(?:`{3,}|~{3,})/.test(source);
    blocks.push({
      id: `${idPrefix}-${blocks.length + 1}`,
      source,
      label: PROTECTED[node.type] ?? (indentedCode ? "Code" : "Markdown"),
      protected: node.type in PROTECTED || indentedCode,
      ...(PROTECTED[node.type] === "Front matter" ? { pinned: true } : {}),
      start,
      end: position.end,
      nodes: [sourceNode]
    });
  }

  return { text, blocks };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

interface WriteOptions {
  /** Put a blank line on both sides of changed blocks. */
  blankLines?: boolean;
  /** Use another list marker for changed lists so they do not join a neighbour. */
  otherMarker?: boolean;
  /** Separate neighbouring lists that cannot be told apart otherwise. */
  separateLists?: boolean;
}

/** Tried in order; the first one that leaves every untouched block intact wins. */
const WRITE_ATTEMPTS: WriteOptions[] = [
  {},
  { blankLines: true },
  { blankLines: true, otherMarker: true },
  { blankLines: true, separateLists: true }
];

/**
 * Builds the new file from the original text and the blocks as edited.
 *
 * Every candidate is parsed again and accepted only if each untouched block is
 * still found in place with the same type and extent. Returns `ok: false` when no
 * candidate passes, in which case the file must not be written.
 */
export function composeDocument(original: ParsedDocument, blocks: EditedBlock[]): ComposeResult {
  for (const options of WRITE_ATTEMPTS) {
    const candidate = write(original, blocks, options);
    if (candidate.text === original.text || keepsUntouchedBlocks(candidate)) {
      return { ok: true, text: candidate.text };
    }
  }
  return { ok: false };
}

interface Candidate {
  text: string;
  expected: SourceNode[];
}

function write(original: ParsedDocument, blocks: EditedBlock[], options: WriteOptions): Candidate {
  const byId = new Map(original.blocks.map((entry, index) => [entry.id, { entry, index }]));
  const used = new Set<string>();
  const expected: SourceNode[] = [];

  const first = original.blocks[0];
  const last = original.blocks[original.blocks.length - 1];
  let text = first ? original.text.slice(0, first.start) : "";
  let previous: { index: number; changed: boolean; listLike: boolean } | undefined;

  for (const block of blocks) {
    const base = used.has(block.id) ? undefined : byId.get(block.id);
    used.add(block.id);

    const changed = !base || (block.type === "markdown" && block.source !== base.entry.source);
    const source = !changed ? base.entry.source : block.type === "markdown" ? writeBlock(block.source, options) : "";
    if (source === "") {
      continue;
    }

    const index = base?.index ?? -1;
    const listLike = LIST_START.test(source) || Boolean(base && /^(?:Code|Footnote)$/.test(base.entry.label));
    if (previous) {
      const neighbours = index > 0 && previous.index === index - 1;
      const gap = neighbours
        ? original.text.slice(original.blocks[index - 1].end, original.blocks[index].start)
        : "\n\n";
      const touched = !neighbours || changed || previous.changed;
      if (options.separateLists && touched && listLike && previous.listLike) {
        text += "\n\n<!-- -->\n\n";
      } else {
        text += options.blankLines && touched && !/\n[ \t]*\n/.test(gap) ? "\n\n" : gap;
      }
    }

    if (!changed) {
      for (const node of base.entry.nodes) {
        expected.push({ type: node.type, start: text.length + node.start, end: text.length + node.end });
      }
    }
    text += source;
    previous = { index, changed, listLike };
  }

  if (last) {
    text += original.text.slice(last.end);
  } else if (text !== "") {
    text += "\n";
  } else {
    text = original.text;
  }

  return { text, expected };
}

function keepsUntouchedBlocks(candidate: Candidate): boolean {
  const found = new Set(
    parseNodes(candidate.text).map((node) => {
      const position = range(node);
      return `${node.type}:${position.start}:${position.end}`;
    })
  );
  return candidate.expected.every((node) => found.has(`${node.type}:${node.start}:${node.end}`));
}

function writeBlock(markdown: string, options: WriteOptions): string {
  const source = markdown.replace(/^(?:[ \t]*\n)+|\s+$/g, "");
  if (!options.otherMarker || !LIST_START.test(source)) {
    return source;
  }
  // Changes the marker of the outer items only. Nested lines are indented, so they do not match.
  return source
    .replace(/^[-*+](?=[ \t]|$)/gm, (marker) => marker === "-" ? "*" : "-")
    .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/gm, (_, number: string, mark: string) => number + (mark === "." ? ")" : "."));
}

// ---------------------------------------------------------------------------
// Text edits
// ---------------------------------------------------------------------------

/** The smallest single replacement that turns `before` into `after`. */
export function minimalEdit(before: string, after: string): TextEditRange | undefined {
  if (before === after) {
    return undefined;
  }

  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) {
    start += 1;
  }

  let tail = 0;
  while (tail < limit - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
    tail += 1;
  }

  // Never cut a surrogate pair (emoji) in half.
  if (start > 0 && isHighSurrogate(before, start - 1)) {
    start -= 1;
  }
  if (tail > 0 && isLowSurrogate(before, before.length - tail)) {
    tail -= 1;
  }

  return { start, end: before.length - tail, text: after.slice(start, after.length - tail) };
}

/**
 * Combines the user's edit with a change made elsewhere to the same file.
 * Returns undefined when both touched the same place.
 */
export function mergeTexts(base: string, mine: string, theirs: string): string | undefined {
  if (theirs === base || theirs === mine) {
    return mine;
  }
  const my = minimalEdit(base, mine);
  const their = minimalEdit(base, theirs);
  if (!my) {
    return theirs;
  }
  if (!their) {
    return mine;
  }

  if (my.end < their.start) {
    return theirs.slice(0, my.start) + my.text + theirs.slice(my.end);
  }
  if (their.end < my.start) {
    const shift = theirs.length - base.length;
    return theirs.slice(0, my.start + shift) + my.text + theirs.slice(my.end + shift);
  }
  return undefined;
}

function isHighSurrogate(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff;
}
