import {
  defaultValueCtx, Editor, editorViewCtx, editorViewOptionsCtx, remarkStringifyOptionsCtx, rootCtx
} from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import {
  codeBlockSchema, codeLineEndPlugin, commonmark, hardbreakClearMarkPlugin, headingBreakPlugin, imageSchema,
  remarkPreserveEmptyLinePlugin, syncHeadingIdPlugin, syncListOrderPlugin
} from "@milkdown/kit/preset/commonmark";
import { gfm, tableCellSchema, tableHeaderSchema } from "@milkdown/kit/preset/gfm";
import { dropCursor } from "@milkdown/kit/prose/dropcursor";
import { gapCursor } from "@milkdown/kit/prose/gapcursor";
import type { Node } from "@milkdown/kit/prose/model";
import { NodeSelection, Plugin, Selection, TextSelection, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, EditorView } from "@milkdown/kit/prose/view";
import { $nodeSchema, $prose, $view } from "@milkdown/kit/utils";
import { align } from "./align";
import type { Block, EditedBlock } from "../markdown";
import { Codec } from "./codec";
import { blockPosition, currentBlock, enterAfterTitle, headingToText, insertElement, leaveBlock, moveBlock } from "./commands";
import { BlockHandle, completeUrl, SelectionBar, SlashMenu } from "./menus";
import { t } from "./text";
import { Toolbar } from "./toolbar";
import { CodeView, ImageView, ProtectedView, ViewTools } from "./views";
import "./style.css";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };
const vscode = acquireVsCodeApi();

// Written after a short pause, or once a second while typing goes on without one.
const SYNC_DELAY_MS = 120;
const SYNC_LIMIT_MS = 1000;

let view: EditorView;
let codec: Codec;
let slash: SlashMenu;
let bar: SelectionBar;
let handle: BlockHandle;
let toolbar: Toolbar;

let revision: number | undefined;
/** The file as it was last received: every block with the node made from it. */
let baseline: Array<{ id: string; source: string; node: Node }> = [];
/** What the extension was last told, and the document that stood for it. */
let sent = "[]";
let settled: Node | undefined;

let syncTimer = 0;
let firstPendingAt = 0;
let pending = false;
let bases = { document: "", root: "" };
let nextImage = 1;
const waitingImages = new Map<string, { position: number; replace: boolean; below: boolean }>();

const notice = document.getElementById("notice") as HTMLElement;

// --- Writing ---------------------------------------------------------------

function readBlocks(): EditedBlock[] {
  const children = childrenOf(view.state.doc);

  return align(children, baseline.map((entry) => entry.node)).flatMap((match, index): EditedBlock[] => {
    const before = match.index < 0 ? undefined : baseline[match.index];
    if (before && match.same) {
      return [{ id: before.id, type: "same" }];
    }
    const source = codec.toMarkdown(children[index], before);
    return source ? [{ id: before?.id ?? `new-${index}`, type: "markdown", source }] : [];
  });
}

function queueSync(): void {
  if (!pending) {
    firstPendingAt = Date.now();
  }
  pending = true;
  window.clearTimeout(syncTimer);
  const limit = Math.max(0, firstPendingAt + SYNC_LIMIT_MS - Date.now());
  syncTimer = window.setTimeout(() => {
    // Half a syllable, or a "/" that is about to become a list, is not worth an undo step.
    if (view.composing || slash.open) {
      syncTimer = window.setTimeout(queueSync, SYNC_DELAY_MS);
      return;
    }
    flush();
  }, Math.min(SYNC_DELAY_MS, limit));
}

/** Blocks to write, or undefined when nothing would change in the file. */
function takeEdit(): EditedBlock[] | undefined {
  window.clearTimeout(syncTimer);
  // Picks up input the browser has shown but the editor has not been told about yet.
  (view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
  if (!pending || revision === undefined) {
    return undefined;
  }
  pending = false;
  const blocks = readBlocks();
  const text = JSON.stringify(blocks);
  settled = view.state.doc;
  if (text === sent) {
    return undefined;
  }
  sent = text;
  return blocks;
}

function flush(): boolean {
  const blocks = takeEdit();
  if (blocks) {
    vscode.postMessage({ type: "applyBlocks", revision, blocks });
  }
  return Boolean(blocks);
}

// --- Receiving -------------------------------------------------------------

interface DocumentMessage {
  revision: number;
  blocks: Block[];
  documentBase: string;
  rootBase: string;
  history?: boolean;
}

function setDocument(message: DocumentMessage): void {
  const first = revision === undefined;
  if (!first) {
    // What was typed on the previous version goes first; the extension merges it.
    flush();
  }

  revision = message.revision;
  bases = { document: message.documentBase, root: message.rootBase };
  codec.setDefinitions(message.blocks);
  baseline = message.blocks.map((block) => ({ id: block.id, source: block.source, node: codec.toNode(block) }));

  const { schema, doc } = view.state;
  const nodes = baseline.map((entry) => entry.node);
  const next = schema.topNodeType.create(null, nodes.length ? nodes : emptyDocument());
  replaceDocument(doc, next, message.history === true);
  pending = false;
  sent = JSON.stringify(readBlocks());
  settled = view.state.doc;

  if (first) {
    document.body.classList.remove("loading");
    // The buttons work at the caret, so it starts where the reader is looking.
    const { doc: opened } = view.state;
    view.dispatch(view.state.tr.setSelection(Selection.findFrom(opened.resolve(0), 1, true) ?? Selection.atStart(opened)));
    if (!nodes.length) {
      view.focus();
    }
  }
}

function emptyDocument(): Node[] {
  const { heading, paragraph } = view.state.schema.nodes;
  return [heading.create({ level: 1 }), paragraph.create()];
}

/** Replaces only what differs, block by block, so the caret and the scroll position stay put. */
function replaceDocument(doc: Node, next: Node, moveCaret: boolean): void {
  const old = childrenOf(doc);
  const matches = align(childrenOf(next), old);
  const order = matches.map((match) => match.index).filter((index) => index >= 0);
  const inOrder = order.every((value, index) => index === 0 || value > order[index - 1]);

  const starts: number[] = [];
  doc.forEach((_, offset) => starts.push(offset));
  starts.push(doc.content.size);

  const tr = view.state.tr;
  let caret: number | undefined;
  let position = 0;
  let done = 0;
  const removeUntil = (index: number): void => {
    if (index > done) {
      tr.delete(position, position + starts[index] - starts[done]);
      caret = position;
    }
    done = index;
  };

  if (inOrder && order.length) {
    next.forEach((node, _, index) => {
      const match = matches[index];
      if (match.index < 0) {
        tr.insert(position, node);
        caret = position + node.nodeSize;
      } else {
        // Insert first, delete after: a document may never be empty.
        removeUntil(match.index);
        if (!match.same) {
          caret = replaceBlock(tr, position, old[match.index], node);
        }
        done = match.index + 1;
      }
      position += node.nodeSize;
    });
    removeUntil(old.length);
  }
  if (!tr.doc.eq(next)) {
    tr.replaceWith(0, tr.doc.content.size, next.content);
    caret = undefined;
  }
  if (!tr.docChanged) {
    return;
  }
  if (moveCaret && caret !== undefined) {
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(caret, tr.doc.content.size)), -1)).scrollIntoView();
  }
  view.dispatch(tr.setMeta("remote", true));
}

/** Returns the position right after the change. */
function replaceBlock(tr: Transaction, at: number, old: Node, node: Node): number {
  const start = old.content.findDiffStart(node.content);
  const end = old.content.findDiffEnd(node.content);
  if (old.sameMarkup(node) && old.inlineContent && start !== null && end) {
    const overlap = Math.max(0, start - Math.min(end.a, end.b));
    tr.replaceWith(at + 1 + start, at + 1 + end.a + overlap, node.content.cut(start, end.b + overlap));
    return at + 1 + end.b + overlap;
  }
  tr.replaceWith(at, at + old.nodeSize, node);
  return at + node.nodeSize;
}

function childrenOf(doc: Node): Node[] {
  const children: Node[] = [];
  doc.forEach((node) => children.push(node));
  return children;
}

function undo(type: "undo" | "redo"): void {
  // An empty line or an open "/" exists only here, so there is nothing for VS Code to undo.
  if (type === "undo" && settled && !view.state.doc.eq(settled) && JSON.stringify(readBlocks()) === sent) {
    replaceDocument(view.state.doc, settled, true);
    pending = false;
    return;
  }
  flush();
  vscode.postMessage({ type });
}

// --- Images and links ------------------------------------------------------

function resolveUrl(value: string): string {
  const url = value.trim();
  if (!url || /^(?:https?:|data:)/i.test(url)) {
    return url;
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) {
    return "";
  }
  return url.startsWith("/") ? bases.root + url.slice(1) : bases.document + url.replace(/^\.\//, "");
}

function pickImage(below = false): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.addEventListener("change", () => importImages([...(input.files ?? [])], undefined, below));
  input.click();
}

function importImages(files: File[], position = view.state.selection.from, below = false): boolean {
  const images = files.filter((file) => file.type.startsWith("image/"));
  const { selection } = view.state;
  const replace = !below && selection instanceof NodeSelection && selection.node.type.name === "image";
  images.forEach((file) => {
    const blockId = `image-${nextImage}`;
    nextImage += 1;
    waitingImages.set(blockId, { position, replace, below });
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      vscode.postMessage({ type: "importImageFile", blockId, fileName: file.name, dataUrl: reader.result });
    });
    reader.readAsDataURL(file);
  });
  return images.length > 0;
}

function placeImage(blockId: string, src: string): void {
  const target = waitingImages.get(blockId);
  waitingImages.delete(blockId);
  if (!target) {
    return;
  }
  const { schema, doc } = view.state;
  const at = Math.min(target.position, doc.content.size);
  const existing = target.replace ? doc.nodeAt(at) : null;
  if (existing?.type === schema.nodes.image) {
    view.dispatch(view.state.tr.setNodeMarkup(at, undefined, { ...existing.attrs, src }));
    return;
  }
  const alt = src.replace(/^.*\//, "").replace(/\.[^.]*$/, "");
  const image = schema.nodes.image.create({ src, alt });
  const $at = doc.resolve(at);
  const insideText = $at.parentOffset > 0 && $at.parentOffset < $at.parent.content.size;
  const nested = $at.depth > 1;
  if (target.below) {
    const index = Math.min($at.index(0), doc.childCount - 1);
    const line = doc.child(index);
    const end = blockPosition(view, index) + line.nodeSize;
    const empty = line.type === schema.nodes.paragraph && line.content.size === 0;
    const tr = view.state.tr.replaceWith(empty ? end - line.nodeSize : end, end, schema.nodes.paragraph.create(null, image));
    const after = tr.mapping.map(end);
    const next = tr.doc.nodeAt(after);
    if (next?.type !== schema.nodes.paragraph || next.content.size > 0) {
      tr.insert(after, schema.nodes.paragraph.create());
    }
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
    view.focus();
  } else if ($at.parent.inlineContent && !$at.parent.type.spec.code && $at.parent.content.size > 0 && (insideText || nested)) {
    view.dispatch(view.state.tr.insert(at, image));
  } else {
    view.dispatch(view.state.tr.setSelection(Selection.near($at)));
    insertElement(view, schema.nodes.paragraph.create(null, image));
  }
}

// --- Editor ----------------------------------------------------------------

const protectedSchema = $nodeSchema("protected", () => ({
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  isolating: true,
  attrs: { source: { default: "" }, label: { default: "Markdown" }, pinned: { default: false } },
  parseDOM: [{
    tag: "div[data-protected]",
    getAttrs: (dom) => ({ source: (dom as HTMLElement).dataset.protected, label: (dom as HTMLElement).dataset.label })
  }],
  toDOM: (node) => ["div", { "data-protected": node.attrs.source as string, "data-label": node.attrs.label as string }],
  parseMarkdown: { match: () => false, runner: () => undefined },
  toMarkdown: {
    match: (node) => node.type.name === "protected",
    runner: (state, node) => { state.addNode("html", undefined, node.attrs.source as string); }
  }
}));

// New tables and columns have no alignment, as people write them by hand ("---", not ":--").
const plainCells = [tableCellSchema, tableHeaderSchema].map((cell) => cell.extendSchema((previous) => (ctx) => {
  const schema = previous(ctx);
  return { ...schema, attrs: { ...schema.attrs, alignment: { ...schema.attrs?.alignment, default: null } } };
}));

const tools: ViewTools = { resolveUrl, preview: (source) => codec.preview(source) };

const placeholders = new Plugin({
  props: {
    decorations(state) {
      const { doc, selection } = state;
      const decorations: Decoration[] = [];
      doc.forEach((node, offset, index) => {
        if (node.content.size > 0 || !node.isTextblock || node.type.name === "code_block") {
          return;
        }
        const here = selection.empty && selection.$from.index(0) === index;
        const fresh = index === doc.childCount - 1 && index < 2;
        const text = node.type.name === "heading"
          ? index === 0 ? t.titlePlaceholder : t.headingPlaceholder
          : here || fresh ? t.textPlaceholder : "";
        if (text) {
          decorations.push(Decoration.node(offset, offset + node.nodeSize, { class: "placeholder", "data-placeholder": text }));
        }
      });
      return DecorationSet.create(doc, decorations);
    }
  }
});

const behaviour = new Plugin({
  props: {
    handleKeyDown(_, event) {
      if (slash.handleKey(event)) {
        return true;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        moveBlock(view, currentBlock(view), event.key === "ArrowUp" ? -1 : 1);
        return true;
      }
      if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey &&
        (event.key === "ArrowDown" || event.key === "Enter") && leaveBlock(view, event.key)) {
        return true;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.isComposing && enterAfterTitle(view)) {
        return true;
      }
      if (event.key === "Backspace" && !event.ctrlKey && !event.metaKey && headingToText(view)) {
        return true;
      }
      // Hangul keyboards report a letter of their own in event.key, so the key code decides.
      return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.keyCode === 75 && bar.editLink();
    },
    handlePaste(_, event) {
      const data = event.clipboardData;
      if (data && importImages([...data.files])) {
        return true;
      }
      const text = data?.getData("text/plain").trim() ?? "";
      const { selection, schema } = view.state;
      if (selection instanceof TextSelection && !selection.empty && /^https?:\/\/\S+$/.test(text) &&
        selection.$from.sameParent(selection.$to) && !selection.$from.parent.type.spec.code) {
        view.dispatch(view.state.tr.addMark(selection.from, selection.to, schema.marks.link.create({ href: completeUrl(text) })));
        return true;
      }
      return false;
    },
    handleDrop(_, event) {
      const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
      return Boolean(event.dataTransfer?.files.length) && importImages([...(event.dataTransfer?.files ?? [])], at?.pos);
    },
    handleDOMEvents: {
      mousedown(_, event) {
        const item = event.target;
        if (!(item instanceof HTMLElement) || item.dataset.itemType !== "task" ||
          event.clientX > item.getBoundingClientRect().left + 26) {
          return false;
        }
        const at = view.posAtDOM(item, 0) - 1;
        const node = view.state.doc.nodeAt(at);
        if (node?.type.name !== "list_item") {
          return false;
        }
        event.preventDefault();
        view.dispatch(view.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, checked: !node.attrs.checked }));
        return true;
      },
      click(_, event) {
        const link = event.target instanceof Element ? event.target.closest("a") : null;
        if (link && (event.ctrlKey || event.metaKey)) {
          openLink(link.getAttribute("href") ?? "");
        }
        if (link) {
          event.preventDefault();
        }
        return false;
      }
    }
  }
});

function openLink(url: string): void {
  vscode.postMessage({ type: "openLink", url });
}

// These change blocks the user is not editing, which would then be written in another style.
const unasked = new Set<unknown>([
  codeLineEndPlugin, hardbreakClearMarkPlugin, headingBreakPlugin, syncHeadingIdPlugin, syncListOrderPlugin,
  remarkPreserveEmptyLinePlugin
].flat());

async function start(): Promise<void> {
  const editor = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, document.getElementById("editor"));
      ctx.set(defaultValueCtx, "");
      ctx.update(remarkStringifyOptionsCtx, (options) => ({
        ...options, bullet: "-" as const, bulletOther: "*" as const, rule: "-" as const, listItemIndent: "one" as const
      }));
      ctx.update(editorViewOptionsCtx, (options) => ({
        ...options,
        attributes: { spellcheck: "false", "aria-label": "README" },
        // Keeps the caret from hiding behind the toolbar.
        scrollThreshold: { top: 60, right: 0, bottom: 20, left: 0 },
        scrollMargin: { top: 70, right: 5, bottom: 40, left: 5 },
        dispatchTransaction(this: EditorView, tr) {
          this.updateState(this.state.apply(tr));
          if (tr.docChanged) {
            waitingImages.forEach((target) => { target.position = tr.mapping.map(target.position); });
            if (!tr.getMeta("remote")) {
              queueSync();
            }
          }
          slash?.update();
          bar?.update();
          toolbar?.update();
          handle?.rest(tr.docChanged);
        }
      }));
    })
    .use($prose(() => behaviour))
    .use(commonmark.filter((plugin) => !unasked.has(plugin)))
    .use(gfm)
    .use(plainCells.flat())
    .use(protectedSchema)
    .use(clipboard)
    .use($prose(() => placeholders))
    .use($prose(() => gapCursor()))
    .use($prose(() => dropCursor({ color: "var(--accent)", width: 2 })))
    .use($view(protectedSchema.node, () => (node, editorView, getPos) => new ProtectedView(node, editorView, getPos, tools)))
    .use($view(imageSchema.node, () => (node, editorView, getPos) => new ImageView(node, editorView, getPos, tools)))
    .use($view(codeBlockSchema.node, () => (node, editorView, getPos) => new CodeView(node, editorView, getPos)))
    .create();

  editor.action((ctx: Ctx) => {
    view = ctx.get(editorViewCtx);
    codec = new Codec(ctx);
    slash = new SlashMenu(view, ctx, () => pickImage());
    bar = new SelectionBar(view, ctx, { pickImage: () => pickImage(), openLink });
    handle = new BlockHandle(view, ctx, () => pickImage());
    toolbar = new Toolbar(document.getElementById("toolbar") as HTMLElement, view, ctx, {
      pickImage: () => pickImage(true), editLink: () => { bar.editLink(); }
    });
  });
  listen();
  vscode.postMessage({ type: "ready" });
}

function listen(): void {
  window.addEventListener("message", (event) => {
    const message = event.data as { type?: string } & Record<string, unknown>;
    switch (message?.type) {
      case "setDocument":
        setDocument(message as unknown as DocumentMessage);
        break;
      case "flush": {
        const blocks = takeEdit();
        vscode.postMessage({
          type: "flushResult", requestId: message.requestId, pending: Boolean(blocks), revision, blocks: blocks ?? []
        });
        break;
      }
      case "saveState":
        notice.textContent = message.blocked ? t.blocked : "";
        notice.hidden = !message.blocked;
        break;
      case "imageImported":
        placeImage(String(message.blockId), String(message.url));
        break;
      case "whereAmI":
        flush();
        vscode.postMessage({ type: "openSource", blockId: caretBlockId() });
        break;
    }
  });

  window.addEventListener("blur", () => { flush(); });
  window.addEventListener("focus", () => { bar.update(); });
  view.dom.addEventListener("focus", () => { handle.rest(false); });
  view.dom.addEventListener("blur", () => {
    slash.close();
    window.setTimeout(() => { bar.update(); handle.rest(); });
  });
  window.addEventListener("scroll", () => { bar.update(); slash.update(); }, { passive: true });

  // VS Code also receives every key pressed here and runs its own command for it a
  // moment later. That second run would arrive after newer input, so every key the
  // editor uses is kept from it.
  window.addEventListener("keydown", (event) => {
    if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || inField(event.target)) {
      return;
    }
    const isUndo = event.keyCode === 90 && !event.shiftKey;
    const isRedo = (event.keyCode === 90 && event.shiftKey) || (event.keyCode === 89 && !event.shiftKey);
    if (isUndo || isRedo) {
      event.preventDefault();
      event.stopImmediatePropagation();
      undo(isUndo ? "undo" : "redo");
    }
  }, true);
  document.addEventListener("keydown", (event) => {
    if (inField(event.target) ? isEditKey(event) : view.dom.contains(event.target as globalThis.Node) && isEditorKey(event)) {
      event.stopPropagation();
    }
    if (event.key === "Tab" && view.dom.contains(event.target as globalThis.Node)) {
      event.preventDefault();
    }
  });

  // Clicking below the text goes on writing there.
  document.addEventListener("mousedown", (event) => {
    const last = view.dom.lastElementChild;
    if (event.target !== document.body && event.target !== document.documentElement && event.target !== view.dom &&
      event.target !== view.dom.parentElement) {
      return;
    }
    if (!last || event.clientY <= last.getBoundingClientRect().bottom) {
      return;
    }
    event.preventDefault();
    const { doc, schema } = view.state;
    const tr = view.state.tr;
    if (doc.lastChild?.type !== schema.nodes.paragraph || doc.lastChild.content.size > 0) {
      tr.insert(doc.content.size, schema.nodes.paragraph.create());
    }
    view.dispatch(tr.setSelection(Selection.atEnd(tr.doc)));
    view.focus();
  });
}

function inField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

function isEditKey(event: KeyboardEvent): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && [65, 89, 90].includes(event.keyCode);
}

function isEditorKey(event: KeyboardEvent): boolean {
  if (event.altKey && !event.ctrlKey && !event.metaKey) {
    return event.key === "ArrowUp" || event.key === "ArrowDown";
  }
  if (!event.ctrlKey && !event.metaKey) {
    return false;
  }
  // Select all, bold, italic, code, link, and the block shortcuts (Ctrl+Alt+number).
  return event.altKey
    ? /^(?:Digit[0-8]|KeyC|KeyX)$/.test(event.code)
    : [65, 66, 73, 69, 75, 219, 221].includes(event.keyCode);
}

function caretBlockId(): string | undefined {
  const children = childrenOf(view.state.doc);
  const match = align(children, baseline.map((entry) => entry.node))[currentBlock(view)];
  return match && match.index >= 0 ? baseline[match.index].id : undefined;
}

void start();
