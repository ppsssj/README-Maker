import type { Ctx } from "@milkdown/kit/ctx";
import { createTable } from "@milkdown/kit/preset/gfm";
import { lift, setBlockType, wrapIn } from "@milkdown/kit/prose/commands";
import type { Node } from "@milkdown/kit/prose/model";
import { liftListItem, wrapInList } from "@milkdown/kit/prose/schema-list";
import { NodeSelection, Selection, TextSelection } from "@milkdown/kit/prose/state";
import { deleteColumn, deleteRow, isInTable } from "@milkdown/kit/prose/tables";
import type { EditorView } from "@milkdown/kit/prose/view";

export type BlockKind =
  | "text" | "h1" | "h2" | "h3" | "bullets" | "numbers" | "tasks" | "quote"
  | "code" | "table" | "image" | "divider";

const LISTS: Record<string, string> = { bullets: "bullet_list", tasks: "bullet_list", numbers: "ordered_list" };

/** Turns the block at the caret into another kind, or puts the new element in its place. */
export function applyKind(view: EditorView, ctx: Ctx, kind: BlockKind): void {
  const nodes = view.state.schema.nodes;

  if (kind === "divider" || kind === "table") {
    const element = kind === "divider" ? nodes.hr.create() : createTable(ctx, 3, 2);
    insertElement(view, element);
    return;
  }

  if (LISTS[kind] && convertList(view, kind)) {
    return;
  }

  leaveContainers(view);
  const heading = /^h([1-3])$/.exec(kind);
  if (heading) {
    run(view, setBlockType(nodes.heading, { level: Number(heading[1]) }));
  } else if (kind === "code") {
    run(view, setBlockType(nodes.code_block));
  } else {
    run(view, setBlockType(nodes.paragraph));
    if (kind === "quote") {
      run(view, wrapIn(nodes.blockquote));
    } else if (LISTS[kind]) {
      run(view, wrapInList(nodes[LISTS[kind]], { spread: false }));
      convertList(view, kind, true);
    }
  }
}

/** What the text at the caret is, as the toolbar names it. */
export function kindAtCaret(view: EditorView): BlockKind | `h${number}` {
  const { selection } = view.state;
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    switch (node.type.name) {
      case "list_item":
        return node.attrs.checked != null ? "tasks" : $from.node(depth - 1).type.name === "ordered_list" ? "numbers" : "bullets";
      case "blockquote": return "quote";
      case "heading": return `h${node.attrs.level as number}`;
      case "code_block": return "code";
      case "table": return "table";
    }
  }
  return "text";
}

/**
 * What a toolbar button does. Unlike a command typed on an empty line, it can be pressed
 * anywhere, so it never turns a title, code or a table into something else: those get the
 * new element below them.
 */
export function useKind(view: EditorView, ctx: Ctx, kind: BlockKind): void {
  const now = kindAtCaret(view);
  const wraps = kind in LISTS || kind === "quote";
  const index = Math.min(currentBlock(view), view.state.doc.childCount - 1);
  const block = view.state.doc.child(index);
  const empty = block.isTextblock && block.content.size === 0 && block.type.name !== "code_block";

  if (kind !== "table" && kind !== "divider") {
    const fixed = block.isAtom || block.type.name === "code_block" || block.type.name === "table";
    if (fixed || (kind === "code" && !(empty && block.type.name === "paragraph")) || (wraps && !empty && /^h\d$/.test(now))) {
      goBelow(view, index);
    }
  }
  applyKind(view, ctx, wraps && now === kind ? "text" : kind);
  view.focus();
}

/** Goes to the empty line below a block, adding one where there is none. */
export function goBelow(view: EditorView, index: number): void {
  const next = view.state.doc.maybeChild(index + 1);
  if (next?.type.name === "paragraph" && next.content.size === 0) {
    selectBlock(view, index + 1);
  } else {
    addBelow(view, index);
  }
}

/** Enter at the end of the title goes to the empty line that a new file already has. */
export function enterAfterTitle(view: EditorView): boolean {
  const { selection, doc } = view.state;
  const next = doc.maybeChild(1);
  if (!selection.empty || currentBlock(view) !== 0 || doc.childCount !== 2 || doc.child(0).type.name !== "heading" ||
    selection.$from.parentOffset < doc.child(0).content.size || next?.type.name !== "paragraph" || next.content.size > 0) {
    return false;
  }
  selectBlock(view, 1);
  return true;
}

type Command = (state: EditorView["state"], dispatch?: EditorView["dispatch"]) => boolean;

function run(view: EditorView, command: Command): boolean {
  return command(view.state, view.dispatch);
}

function leaveContainers(view: EditorView): void {
  const { list_item: item } = view.state.schema.nodes;
  for (let guard = 0; guard < 20 && view.state.selection.$from.depth > 1; guard += 1) {
    if (isInTable(view.state) || (!run(view, liftListItem(item)) && !run(view, lift))) {
      return;
    }
  }
}

function convertList(view: EditorView, kind: BlockKind, made = false): boolean {
  const { $from } = view.state.selection;
  const nodes = view.state.schema.nodes;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const list = $from.node(depth);
    if (list.type !== nodes.bullet_list && list.type !== nodes.ordered_list) {
      continue;
    }
    const at = $from.before(depth);
    const tr = view.state.tr.setNodeMarkup(at, nodes[LISTS[kind]], { spread: !made && list.attrs.spread as boolean });
    list.forEach((item, offset) => {
      tr.setNodeMarkup(at + 1 + offset, undefined, {
        ...item.attrs,
        spread: !made && item.attrs.spread as boolean,
        label: kind === "numbers" ? "1." : "•",
        listType: kind === "numbers" ? "ordered" : "bullet",
        checked: kind === "tasks" ? item.attrs.checked ?? false : null
      });
    });
    view.dispatch(tr);
    return true;
  }
  return false;
}

/** Replaces an empty line with an element, or adds the element below, and keeps a line to go on writing. */
export function insertElement(view: EditorView, element: Node): void {
  const { $from } = view.state.selection;
  if ($from.depth === 0) {
    return;
  }
  const block = $from.node(1);
  const empty = block.type.name === "paragraph" && block.content.size === 0;
  const from = empty ? $from.before(1) : $from.after(1);
  const tr = view.state.tr.replaceWith(from, $from.after(1), element);
  const end = from + element.nodeSize;
  if (end >= tr.doc.content.size) {
    tr.insert(end, view.state.schema.nodes.paragraph.create());
  }
  const inside = element.type.name === "table" ? from : end;
  tr.setSelection(Selection.near(tr.doc.resolve(inside), 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

export function blockPosition(view: EditorView, index: number): number {
  let position = 0;
  for (let i = 0; i < index; i += 1) {
    position += view.state.doc.child(i).nodeSize;
  }
  return position;
}

export function addBelow(view: EditorView, index: number): void {
  const at = blockPosition(view, index + 1);
  const tr = view.state.tr.insert(at, view.state.schema.nodes.paragraph.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  view.focus();
}

export function selectBlock(view: EditorView, index: number): void {
  const at = blockPosition(view, index);
  const node = view.state.doc.child(index);
  const selection = node.isAtom ? NodeSelection.create(view.state.doc, at) : Selection.near(view.state.doc.resolve(at + 1), 1);
  view.dispatch(view.state.tr.setSelection(selection));
  view.focus();
}

export function removeBlock(view: EditorView, index: number): void {
  const at = blockPosition(view, index);
  const node = view.state.doc.child(index);
  const tr = view.state.doc.childCount === 1
    ? view.state.tr.replaceWith(at, at + node.nodeSize, view.state.schema.nodes.paragraph.create())
    : view.state.tr.delete(at, at + node.nodeSize);
  view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at, tr.doc.content.size)))));
  view.focus();
}

export function moveBlock(view: EditorView, index: number, step: -1 | 1): boolean {
  const { doc } = view.state;
  const target = index + step;
  if (target < 0 || target >= doc.childCount || doc.child(index).attrs.pinned || doc.child(target).attrs.pinned) {
    return false;
  }
  const at = blockPosition(view, index);
  const node = doc.child(index);
  const to = step < 0 ? at - doc.child(target).nodeSize : at + doc.child(target).nodeSize;
  const offset = view.state.selection.from - at;
  const tr = view.state.tr.delete(at, at + node.nodeSize).insert(to, node);
  tr.setSelection(node.isAtom
    ? NodeSelection.create(tr.doc, to)
    : Selection.near(tr.doc.resolve(Math.max(to + 1, Math.min(to + offset, to + node.nodeSize - 1)))));
  view.dispatch(tr.scrollIntoView());
  return true;
}

export function currentBlock(view: EditorView): number {
  return view.state.selection.$from.index(0);
}

/** A Markdown table always needs its header row, so that one is never deleted. */
export function removeTableRow(view: EditorView): void {
  const { $from } = view.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "table") {
      if ($from.index(depth) > 0 && $from.node(depth).childCount > 2) {
        run(view, deleteRow);
      }
      return;
    }
  }
}

export function removeTableColumn(view: EditorView): void {
  const { $from } = view.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if (/^table_(?:header_)?row$/.test($from.node(depth).type.name)) {
      if ($from.node(depth).childCount > 1) {
        run(view, deleteColumn);
      }
      return;
    }
  }
}

/**
 * Gives a way out of blocks that swallow Enter or end the document: down from the
 * last line of a code block or table, and Enter or down on a selected card or image.
 */
export function leaveBlock(view: EditorView, key: string): boolean {
  const { selection, doc, schema } = view.state;
  const index = selection.$from.index(0);
  const last = index === doc.childCount - 1;
  const onBlock = selection instanceof NodeSelection && selection.node.isBlock;
  const name = doc.child(index).type.name;

  if (key === "Enter" ? !onBlock : !last || !(onBlock || name === "code_block" || name === "table")) {
    return false;
  }
  if (!onBlock && (!selection.empty || !view.endOfTextblock("down") || !onLastRow(view))) {
    return false;
  }
  const at = blockPosition(view, index + 1);
  const tr = view.state.tr.insert(at, schema.nodes.paragraph.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
}

function onLastRow(view: EditorView): boolean {
  const { $from } = view.state.selection;
  const block = $from.node(1);
  return block.type.name !== "table" || $from.index(1) === block.childCount - 1;
}

/** Backspace at the start of a heading makes it plain text, before it joins the block above. */
export function headingToText(view: EditorView): boolean {
  const { selection, schema } = view.state;
  return selection.empty && selection.$from.parentOffset === 0 && selection.$from.parent.type === schema.nodes.heading &&
    run(view, setBlockType(schema.nodes.paragraph));
}
