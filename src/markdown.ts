import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { frontmatter } from "micromark-extension-frontmatter";
import { gfm } from "micromark-extension-gfm";
import type { List, RootContent } from "mdast";

/**
 * The Markdown file is the source of truth. Blocks are views over ranges of the
 * original text: a block the user did not touch is always written back from its
 * own source, never re-generated. All text handled here uses "\n" line endings.
 */

export type ReadmeBlockType =
  | "title"
  | "paragraph"
  | "list"
  | "checklist"
  | "code"
  | "image"
  | "divider"
  | "raw"
  /** A block the editor did not touch. Only its id is sent back. */
  | "same"
  /** A block the editor wrote, as Markdown in `source`. */
  | "markdown";

export interface ChecklistItem {
  checked: boolean;
  text: string;
}

export interface ReadmeBlock {
  id: string;
  type: ReadmeBlockType;
  text?: string;
  level?: number;
  language?: string;
  code?: string;
  alt?: string;
  url?: string;
  previewUrl?: string;
  items?: string[];
  checklistItems?: ChecklistItem[];
  ordered?: boolean;
  start?: number;
  /** Markdown source of a protected ("raw") block. */
  source?: string;
  /** What a protected block contains, for display. */
  label?: string;
  /** Front matter only works at the very top of the file. */
  pinned?: boolean;
}

interface SourceNode {
  type: string;
  /** Offsets relative to the start of the owning block. */
  start: number;
  end: number;
}

interface SourceListItem {
  /** Text between the previous item and this one ("" for the first item). */
  before: string;
  raw: string;
  text: string;
  checked?: boolean;
}

interface SourceBlock {
  block: ReadmeBlock;
  source: string;
  start: number;
  end: number;
  nodes: SourceNode[];
  listItems?: SourceListItem[];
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

const ITEM_PREFIX = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)/;
const LIST_START = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const TASK_BOX = /^\[([ xX])\](?:[ \t]+|$)/;
const HARD_BREAK = /( {2,}|\\)\n/;
const SIMPLE_IMAGE = /^!\[((?:[^[\]\\]|\\.)*)\]\((?:<([^<>\n]*)>|([^\s()<>]*))((?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?)[ \t]*\)$/;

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
      previous.block.source = previous.source;
      continue;
    }

    const id = `${idPrefix}-${blocks.length + 1}`;
    blocks.push({ ...describe(id, node, source), source, start, end: position.end, nodes: [sourceNode] });
  }

  return { text, blocks };
}

function describe(
  id: string,
  node: RootContent,
  source: string
): { block: ReadmeBlock; listItems?: SourceListItem[] } {
  switch (node.type) {
    case "heading": {
      const heading = readHeading(source);
      if (heading) {
        return { block: { id, type: "title", level: node.depth, text: heading.text } };
      }
      return raw(id, source, "Heading");
    }

    case "paragraph": {
      const trimmed = source.trim();
      const image = trimmed.match(SIMPLE_IMAGE);
      if (image) {
        return {
          block: { id, type: "image", alt: image[1].replace(/\\([[\]\\])/g, "$1"), url: image[2] ?? image[3] ?? "" }
        };
      }
      return { block: { id, type: "paragraph", text: trimmed } };
    }

    case "thematicBreak":
      return { block: { id, type: "divider" } };

    case "code": {
      const fence = readFence(source);
      return fence
        ? { block: { id, type: "code", language: fence.info, code: node.value } }
        : raw(id, source, "Indented code");
    }

    case "list":
      return describeList(id, node, source);

    case "table":
      return raw(id, source, "Table");
    case "html":
      return raw(id, source, "HTML");
    case "blockquote":
      return raw(id, source, "Quote");
    case "definition":
      return raw(id, source, "Link references");
    case "footnoteDefinition":
      return raw(id, source, "Footnote");
    case "yaml":
      return { block: { ...raw(id, source, "Front matter").block, pinned: true } };
    default:
      return (node.type as string) === "toml"
        ? { block: { ...raw(id, source, "Front matter").block, pinned: true } }
        : raw(id, source, "Markdown");
  }
}

function raw(id: string, source: string, label: string): { block: ReadmeBlock } {
  return { block: { id, type: "raw", source, label } };
}

function describeList(
  id: string,
  list: List,
  source: string
): { block: ReadmeBlock; listItems?: SourceListItem[] } {
  const items = readListItems(list, source);
  if (!items) {
    return raw(id, source, "Nested list");
  }

  const tasks = items.filter((item) => item.checked !== undefined).length;
  if (tasks > 0 && (tasks < items.length || list.ordered)) {
    return raw(id, source, "Mixed checklist");
  }

  if (tasks > 0) {
    return {
      block: {
        id,
        type: "checklist",
        checklistItems: items.map((item) => ({ checked: item.checked === true, text: item.text }))
      },
      listItems: items
    };
  }

  const block: ReadmeBlock = { id, type: "list", items: items.map((item) => item.text) };
  if (list.ordered) {
    block.ordered = true;
    block.start = list.start ?? 1;
  }
  return { block, listItems: items };
}

/** Returns undefined when the list holds more than one line of text per item can express. */
function readListItems(list: List, source: string): SourceListItem[] | undefined {
  const listStart = list.position?.start.offset ?? 0;
  // `source` may begin with indentation that the list node itself does not include.
  const lead = source.length - ((list.position?.end.offset ?? 0) - listStart);
  const items: SourceListItem[] = [];
  let previousEnd = 0;

  for (const item of list.children) {
    if (item.children.length > 1 || (item.children[0] && item.children[0].type !== "paragraph")) {
      return undefined;
    }

    const start = includeIndent(source, (item.position?.start.offset ?? 0) - listStart + lead);
    const end = (item.position?.end.offset ?? 0) - listStart + lead;
    const rawItem = source.slice(start, end);
    const prefix = rawItem.match(ITEM_PREFIX);
    if (!prefix || HARD_BREAK.test(rawItem)) {
      return undefined;
    }

    const content = rawItem.slice(prefix[0].length);
    const box = list.ordered ? null : content.match(TASK_BOX);
    items.push({
      before: items.length === 0 ? "" : source.slice(previousEnd, start),
      raw: rawItem,
      // A soft line break renders as a space, so a wrapped item is one line in the editor.
      text: (box ? content.slice(box[0].length) : content).replace(/[ \t]*\n[ \t]*/g, " ").trim(),
      ...(box ? { checked: box[1] !== " " } : {})
    });
    previousEnd = end;
  }

  return items;
}

interface HeadingSource {
  text: string;
  open: string;
  close: string;
  underline?: string;
}

function readHeading(source: string): HeadingSource | undefined {
  if (!source.includes("\n")) {
    const match = source.match(/^([ \t]*#{1,6})([ \t]+|$)(.*?)([ \t]+#+)?[ \t]*$/);
    if (!match) {
      return undefined;
    }
    // "## ##" is an empty heading with a closing sequence.
    if (/^#+$/.test(match[3]) && !match[4]) {
      return { open: match[1] + (match[2] || " "), text: "", close: ` ${match[3]}` };
    }
    return { open: match[1] + (match[2] || " "), text: match[3], close: match[4] ?? "" };
  }

  const setext = source.match(/^([^\n]+)\n([ \t]*(?:=+|-+)[ \t]*)$/);
  return setext ? { open: "", text: setext[1].trim(), close: "", underline: setext[2] } : undefined;
}

function readFence(source: string): { indent: string; fence: string; info: string } | undefined {
  const match = source.match(/^([ \t]*)(`{3,}|~{3,})([^\n]*)/);
  // Four columns of indentation make it indented code that merely looks like a fence.
  if (!match || match[1].length > 3 || match[1].includes("\t")) {
    return undefined;
  }
  return { indent: match[1], fence: match[2], info: match[3].trim() };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

interface WriteOptions {
  /** Put a blank line on both sides of changed blocks. */
  blankLines?: boolean;
  /** Use another list marker for changed lists so they do not join a neighbour. */
  otherMarker?: boolean;
  /** Treat Markdown block syntax typed into a paragraph as plain text. */
  escape?: boolean;
  /** Separate neighbouring lists that cannot be told apart otherwise. */
  separateLists?: boolean;
}

/** Tried in order; the first one that leaves every untouched block intact wins. */
const WRITE_ATTEMPTS: WriteOptions[] = [
  {},
  { blankLines: true },
  { blankLines: true, otherMarker: true },
  { blankLines: true, escape: true },
  { blankLines: true, escape: true, otherMarker: true },
  { blankLines: true, escape: true, separateLists: true }
];

/**
 * Builds the new file from the original text and the blocks as edited.
 *
 * Every candidate is parsed again and accepted only if each untouched block is
 * still found in place with the same type and extent. Returns `ok: false` when no
 * candidate passes, in which case the file must not be written.
 */
export function composeDocument(original: ParsedDocument, blocks: ReadmeBlock[]): ComposeResult {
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

function write(original: ParsedDocument, blocks: ReadmeBlock[], options: WriteOptions): Candidate {
  const byId = new Map(original.blocks.map((entry, index) => [entry.block.id, { entry, index }]));
  const used = new Set<string>();
  const expected: SourceNode[] = [];

  const first = original.blocks[0];
  const last = original.blocks[original.blocks.length - 1];
  let text = first ? original.text.slice(0, first.start) : "";
  let previous: { index: number; changed: boolean; listLike: boolean } | undefined;

  for (const block of blocks) {
    const known = used.has(block.id) ? undefined : byId.get(block.id);
    const written = block.type === "same" || block.type === "markdown";
    const base = known && (written || known.entry.block.type === block.type) ? known : undefined;
    used.add(block.id);

    const changed = !base || (block.type === "markdown"
      ? block.source !== base.entry.source
      : block.type !== "same" && !sameContent(base.entry.block, block));
    const source = changed ? writeBlock(block, base?.entry, options) : base.entry.source;
    if (source === "") {
      continue;
    }

    const index = base?.index ?? -1;
    const listLike = isListLike(block, base?.entry);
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

function isListLike(block: ReadmeBlock, entry?: SourceBlock): boolean {
  if (block.type === "same" && entry) {
    return isListLike(entry.block, entry);
  }
  return block.type === "list" ||
    (block.type === "markdown" && LIST_START.test(block.source ?? "")) ||
    block.type === "checklist" ||
    (block.type === "raw" && /list|Indented code|Footnote/i.test(entry?.block.label ?? ""));
}

function sameContent(left: ReadmeBlock, right: ReadmeBlock): boolean {
  switch (left.type) {
    case "title":
      return left.level === right.level && left.text === right.text;
    case "paragraph":
      return left.text === right.text;
    case "code":
      return left.language === right.language && left.code === right.code;
    case "image":
      return left.alt === right.alt && left.url === right.url;
    case "raw":
      return left.source === right.source;
    case "list":
      return JSON.stringify(left.items) === JSON.stringify(right.items);
    case "checklist":
      return JSON.stringify(left.checklistItems?.map((item) => [item.checked, item.text])) ===
        JSON.stringify(right.checklistItems?.map((item) => [item.checked, item.text]));
    default:
      return true;
  }
}

/** Markdown for a new or edited block. "" means the block has nothing to write. */
function writeBlock(block: ReadmeBlock, base: SourceBlock | undefined, options: WriteOptions): string {
  switch (block.type) {
    case "title":
      return writeHeading(block, base);

    case "paragraph": {
      const text = (block.text ?? "").replace(/^\s+|\s+$/g, "");
      return options.escape ? escapeBlockSyntax(text) : text;
    }

    case "list":
      return writeList((block.items ?? []).map((text) => ({ text })), base, options, false);

    case "checklist":
      return writeList(block.checklistItems ?? [], base, options, true);

    case "code":
      return writeCode(block, base);

    case "image": {
      const url = (block.url ?? "").trim();
      if (!url && !base) {
        return "";
      }
      const title = base?.source.trim().match(SIMPLE_IMAGE)?.[4] ?? "";
      const alt = oneLine(block.alt).replace(/[[\]\\]/g, "\\$&");
      return `![${alt}](${/[\s()<>]/.test(url) ? `<${url.replace(/[<>\n]/g, encodeURIComponent)}>` : url}${title})`;
    }

    case "divider":
      return base?.source ?? "---";

    case "same":
      return "";

    case "markdown": {
      const source = (block.source ?? "").replace(/^(?:[ \t]*\n)+|\s+$/g, "");
      return options.otherMarker && LIST_START.test(source) ? useOtherMarker(source) : source;
    }

    case "raw":
      return (block.source ?? "").replace(/^(?:[ \t]*\n)+|\s+$/g, "");
  }
}

function writeHeading(block: ReadmeBlock, base: SourceBlock | undefined): string {
  const text = oneLine(block.text);
  const level = Math.min(Math.max(Math.trunc(block.level ?? 1), 1), 6);
  const source = base && readHeading(base.source);

  if (source && base.block.level === level) {
    if (source.underline === undefined) {
      return source.open + text + source.close;
    }
    if (text) {
      return `${text}\n${source.underline}`;
    }
  }
  return `${"#".repeat(level)} ${text}`;
}

function writeCode(block: ReadmeBlock, base: SourceBlock | undefined): string {
  const source = base && readFence(base.source);
  const indent = source?.indent ?? "";
  const info = oneLine(block.language);
  const code = block.code ?? "";

  let marker = source?.fence[0] ?? "`";
  if (marker === "`" && info.includes("`")) {
    marker = "~";
  }

  // The fence must be longer than any fence-like line inside the code.
  const inner = code.match(marker === "`" ? /^[ \t]*`{3,}/gm : /^[ \t]*~{3,}/gm) ?? [];
  const length = Math.max(source?.fence.length ?? 3, ...inner.map((line) => line.trim().length + 1));
  const fence = marker.repeat(length);

  const body = code === "" ? [] : code.split("\n");
  return [fence + info, ...body, fence].map((line) => (line === "" ? line : indent + line)).join("\n");
}

function writeList(
  items: Array<{ text: string; checked?: boolean }>,
  base: SourceBlock | undefined,
  options: WriteOptions,
  tasks: boolean
): string {
  const next = items.map((item) => ({ ...item, text: oneLine(item.text) }));
  const old = base?.listItems ?? [];
  const same = (left: SourceListItem, right: { text: string; checked?: boolean }): boolean =>
    left.text === right.text && (!tasks || left.checked === right.checked);

  // Match each edited item with the source item it came from.
  let head = 0;
  let tail = 0;
  if (old.length === next.length) {
    head = next.length;
  } else {
    while (head < old.length && head < next.length && same(old[head], next[head])) {
      head += 1;
    }
    while (
      tail < old.length - head &&
      tail < next.length - head &&
      same(old[old.length - 1 - tail], next[next.length - 1 - tail])
    ) {
      tail += 1;
    }
  }

  const style = old[0]?.raw.match(ITEM_PREFIX);
  const spacing = old[1]?.before ?? "\n";
  const firstNumber = base?.block.start ?? 1;
  const numbers = old.map((item) => Number.parseInt(item.raw.trimStart(), 10));
  const counts = numbers.every((value, index) => value === firstNumber + index);

  return next
    .map((item, index) => {
      const source = index < head
        ? old[index]
        : index >= next.length - tail
          ? old[old.length - (next.length - index)]
          : undefined;

      const prefix = source?.raw.match(ITEM_PREFIX) ?? style;
      const indent = prefix?.[1] ?? "";
      let marker = prefix?.[2] ?? "-";
      if (base?.block.ordered && old.length !== next.length) {
        marker = `${counts ? firstNumber + index : firstNumber}${marker.slice(-1)}`;
      }
      if (options.otherMarker) {
        marker = /\d/.test(marker)
          ? marker.slice(0, -1) + (marker.endsWith(".") ? ")" : ".")
          : marker === "-" ? "*" : "-";
      }

      let content = item.text;
      let gap = prefix?.[3] || " ";
      if (source) {
        const rest = source.raw.slice(source.raw.match(ITEM_PREFIX)?.[0].length ?? 0);
        const body = tasks ? rest.replace(TASK_BOX, "") : rest;
        content = source.text === item.text ? body : item.text;
      } else {
        gap = gap.length > 4 ? " " : gap;
      }

      const box = tasks ? `[${item.checked ? writeCheck(source) : " "}] ` : "";
      const before = index === 0 ? "" : source?.before || spacing;
      return before + indent + marker + gap + box + content;
    })
    .join("");
}

/** Changes the marker of the outer items only. Nested lines are indented, so they do not match. */
function useOtherMarker(source: string): string {
  return source
    .replace(/^[-*+](?=[ \t]|$)/gm, (marker) => marker === "-" ? "*" : "-")
    .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/gm, (_, number: string, mark: string) => number + (mark === "." ? ")" : "."));
}

function writeCheck(source: SourceListItem | undefined): string {
  return source && /^\s*[-*+][ \t]+\[X\]/.test(source.raw) ? "X" : "x";
}

function escapeBlockSyntax(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const content = line.trimStart();
      const number = content.match(/^(\d{1,9})([.)])(?=\s|$)/);
      if (number) {
        return `${number[1]}\\${content.slice(number[1].length)}`;
      }
      return /^(?:[-+*](?:\s|$)|#{1,6}(?:\s|$)|>|`{3,}|~{3,}|=+\s*$|-+\s*$|(?:[-*_]\s*){3,}$|<|\||\[)/.test(content)
        ? `\\${content}`
        : content;
    })
    .join("\n");
}

function oneLine(value?: string): string {
  return (value ?? "").replace(/\s*\n\s*/g, " ").trim();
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
