import type { Ctx } from "@milkdown/kit/ctx";
import { addColAfterCommand, addRowAfterCommand } from "@milkdown/kit/preset/gfm";
import { commandsCtx } from "@milkdown/kit/core";
import { toggleMark } from "@milkdown/kit/prose/commands";
import type { Mark } from "@milkdown/kit/prose/model";
import { NodeSelection, TextSelection } from "@milkdown/kit/prose/state";
import { isInTable } from "@milkdown/kit/prose/tables";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  addBelow, applyKind, BlockKind, blockPosition, moveBlock, removeBlock, removeTableColumn, removeTableRow, selectBlock
} from "./commands";
import { t } from "./text";
import { element } from "./views";

interface KindItem {
  kind: BlockKind;
  icon: string;
  label: string;
  words: string;
}

const KINDS: KindItem[] = [
  { kind: "text", icon: "T", label: t.text, words: "text paragraph 본문 문단 글" },
  { kind: "h1", icon: "H1", label: t.h1, words: "h1 heading title 제목 큰" },
  { kind: "h2", icon: "H2", label: t.h2, words: "h2 heading title 제목 중간" },
  { kind: "h3", icon: "H3", label: t.h3, words: "h3 heading title 제목 작은" },
  { kind: "bullets", icon: "•", label: t.bullets, words: "list bullet 목록 글머리 리스트" },
  { kind: "numbers", icon: "1.", label: t.numbers, words: "list number ordered 번호 목록 순서 리스트" },
  { kind: "tasks", icon: "☑", label: t.tasks, words: "todo task check 체크 할일 목록" },
  { kind: "image", icon: "▣", label: t.image, words: "image picture photo 이미지 사진 그림" },
  { kind: "table", icon: "▦", label: t.table, words: "table 표 테이블" },
  { kind: "code", icon: "</>", label: t.code, words: "code 코드 명령어" },
  { kind: "quote", icon: "❝", label: t.quote, words: "quote 인용" },
  { kind: "divider", icon: "―", label: t.divider, words: "divider line hr 구분선 줄" }
];

const SLASH = /(?:^|\s)\/([^\s/]{0,12})$/;

function button(label: string, title: string, run: () => void, className = "mini"): HTMLButtonElement {
  const node = element("button", className, label);
  node.type = "button";
  node.title = title;
  node.setAttribute("aria-label", title);
  // Keeps the caret and the selection in the text.
  node.addEventListener("mousedown", (event) => event.preventDefault());
  node.addEventListener("click", run);
  return node;
}

/** Keeps a floating element inside the window, below its anchor when there is no room above. */
function place(node: HTMLElement, left: number, top: number, bottom: number, above: boolean): void {
  node.hidden = false;
  const box = node.getBoundingClientRect();
  const fitsAbove = top - box.height - 6 > 0;
  const fitsBelow = bottom + box.height + 6 < window.innerHeight;
  const y = above ? (fitsAbove ? top - box.height - 6 : bottom + 6) : (fitsBelow || !fitsAbove ? bottom + 6 : top - box.height - 6);
  node.style.left = `${Math.max(8, Math.min(left, window.innerWidth - box.width - 8))}px`;
  node.style.top = `${Math.max(4, y)}px`;
}

/** The list that opens with "/" or the + button. */
export class SlashMenu {
  private readonly dom = element("div", "menu slash");
  private items: KindItem[] = [];
  private active = 0;
  private range: { from: number; to: number } | undefined;
  private dismissed = -1;

  public constructor(private readonly view: EditorView, private readonly ctx: Ctx, private readonly pickImage: () => void) {
    this.dom.hidden = true;
    this.dom.setAttribute("role", "listbox");
    document.body.append(this.dom);
  }

  public get open(): boolean {
    return !this.dom.hidden;
  }

  public update(): void {
    const { selection } = this.view.state;
    const { $from, empty } = selection;
    const text = $from.parent.type.name === "paragraph" && !isInTable(this.view.state)
      ? $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc")
      : "";
    const match = empty && this.view.hasFocus() ? SLASH.exec(text) : null;
    const from = match ? $from.pos - match[1].length - 1 : -1;
    if (!match || this.dismissed === from) {
      if (!match) {
        this.dismissed = -1;
      }
      this.close();
      return;
    }

    const query = match[1].toLowerCase();
    const items = KINDS.filter((item) => `${item.label} ${item.words}`.toLowerCase().includes(query));
    if (!items.length) {
      this.close();
      return;
    }
    if (!this.open || items.length !== this.items.length) {
      this.active = 0;
    }
    this.items = items;
    this.range = { from, to: $from.pos };
    this.render();
    const at = this.view.coordsAtPos(from);
    place(this.dom, at.left, at.top, at.bottom, false);
  }

  public handleKey(event: KeyboardEvent): boolean {
    if (!this.open || event.isComposing) {
      return false;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      this.active = (this.active + (event.key === "ArrowDown" ? 1 : -1) + this.items.length) % this.items.length;
      this.render();
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      this.choose(this.items[this.active]);
      return true;
    }
    if (event.key === "Escape") {
      this.dismissed = this.range?.from ?? -1;
      this.close();
      return true;
    }
    return false;
  }

  public close(): void {
    this.dom.hidden = true;
  }

  private choose(item: KindItem): void {
    const range = this.range;
    this.close();
    if (!range) {
      return;
    }
    this.view.dispatch(this.view.state.tr.delete(range.from, range.to));
    this.view.focus();
    if (item.kind === "image") {
      this.pickImage();
    } else {
      applyKind(this.view, this.ctx, item.kind);
    }
  }

  private render(): void {
    this.dom.replaceChildren(...this.items.map((item, index) => {
      const row = button("", item.label, () => this.choose(item), "menu-item");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === this.active));
      row.append(element("span", "menu-icon", item.icon), element("span", "", item.label));
      return row;
    }));
    this.dom.children[this.active]?.scrollIntoView({ block: "nearest" });
  }
}

/** The bar for the current selection: text formatting, links, images and tables. */
export class SelectionBar {
  private readonly dom = element("div", "menu bar");
  private editingLink = false;
  private shown = "";

  public constructor(private readonly view: EditorView, private readonly ctx: Ctx,
    private readonly tools: { pickImage: () => void; openLink: (url: string) => void }) {
    this.dom.hidden = true;
    document.body.append(this.dom);
    this.dom.addEventListener("focusout", (event) => {
      if (this.editingLink && !this.dom.contains(event.relatedTarget as Node | null)) {
        this.editingLink = false;
        this.update();
      }
    });
  }

  public update(): void {
    if (this.editingLink || this.dom.contains(document.activeElement)) {
      return;
    }
    const { selection, schema } = this.view.state;
    if (!this.view.hasFocus() || this.view.composing) {
      this.hide();
      return;
    }

    if (selection instanceof NodeSelection && selection.node.type === schema.nodes.image) {
      this.show("image", () => this.imageControls());
      return this.at(selection.from, selection.to);
    }
    if (selection instanceof TextSelection && !selection.empty && !selection.$from.parent.type.spec.code) {
      this.show("format", () => this.formatControls());
      this.markActive();
      return this.at(selection.from, selection.to);
    }
    const link = this.linkAtCaret();
    if (selection.empty && link) {
      this.show(`link:${link.mark.attrs.href}`, () => this.linkControls(link.mark));
      return this.at(link.from, link.to);
    }
    if (isInTable(this.view.state)) {
      this.show("table", () => this.tableControls());
      const table = this.view.domAtPos(selection.from).node.parentElement?.closest("table") ??
        (this.view.domAtPos(selection.from).node as HTMLElement).closest?.("table");
      const box = table?.getBoundingClientRect();
      if (box) {
        place(this.dom, box.left, box.top, box.bottom, false);
        return;
      }
    }
    this.hide();
  }

  public editLink(): boolean {
    const { selection, schema } = this.view.state;
    const link = this.linkAtCaret();
    if (selection.empty && !link) {
      return false;
    }
    const from = link && selection.empty ? link.from : selection.from;
    const to = link && selection.empty ? link.to : selection.to;
    const input = element("input", "link-input");
    input.placeholder = t.linkPlaceholder;
    input.value = String(link?.mark.attrs.href ?? "");
    const finish = (save: boolean): void => {
      const href = completeUrl(input.value);
      this.editingLink = false;
      this.shown = "";
      if (save) {
        const tr = this.view.state.tr.removeMark(from, to, schema.marks.link);
        this.view.dispatch(href ? tr.addMark(from, to, schema.marks.link.create({ href })) : tr);
      }
      this.view.focus();
      this.update();
    };
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") {
        finish(false);
      }
    });
    this.dom.replaceChildren(input, button(t.apply, t.apply, () => finish(true)));
    this.editingLink = true;
    this.at(from, to);
    input.focus();
    input.select();
    return true;
  }

  private show(key: string, build: () => HTMLElement[]): void {
    if (this.shown !== key) {
      this.dom.replaceChildren(...build());
      this.shown = key;
    }
  }

  private hide(): void {
    this.dom.hidden = true;
  }

  private at(from: number, to: number): void {
    const start = this.view.coordsAtPos(from);
    const end = this.view.coordsAtPos(to, -1);
    place(this.dom, start.left, start.top, end.bottom, true);
  }

  private formatControls(): HTMLElement[] {
    const mark = (name: string, label: string, title: string): HTMLElement => {
      const node = button(label, title, () => {
        toggleMark(this.view.state.schema.marks[name])(this.view.state, this.view.dispatch);
      }, `mini mark-${name}`);
      node.dataset.mark = name;
      return node;
    };
    return [
      mark("strong", "B", `${t.bold} (Ctrl+B)`),
      mark("emphasis", "I", `${t.italic} (Ctrl+I)`),
      mark("strike_through", "S", t.strike),
      mark("inlineCode", "</>", `${t.inlineCode} (Ctrl+E)`),
      button(t.link, `${t.link} (Ctrl+K)`, () => this.editLink())
    ];
  }

  private markActive(): void {
    const { from, to } = this.view.state.selection;
    this.dom.querySelectorAll<HTMLElement>("[data-mark]").forEach((node) => {
      const type = this.view.state.schema.marks[node.dataset.mark ?? ""];
      node.classList.toggle("active", this.view.state.doc.rangeHasMark(from, to, type));
    });
  }

  private linkControls(mark: Mark): HTMLElement[] {
    const href = String(mark.attrs.href);
    return [
      button(href.length > 40 ? `${href.slice(0, 38)}…` : href, t.openLink, () => this.tools.openLink(href), "mini link-target"),
      button(t.link, `${t.link} (Ctrl+K)`, () => this.editLink()),
      button(t.removeLink, t.removeLink, () => {
        const link = this.linkAtCaret();
        if (link) {
          this.view.dispatch(this.view.state.tr.removeMark(link.from, link.to, link.mark.type));
        }
      })
    ];
  }

  private imageControls(): HTMLElement[] {
    const input = element("input", "link-input");
    const { selection } = this.view.state;
    input.placeholder = t.alt;
    input.setAttribute("aria-label", t.alt);
    input.value = selection instanceof NodeSelection ? String(selection.node.attrs.alt) : "";
    const at = selection.from;
    input.addEventListener("input", () => {
      const node = this.view.state.doc.nodeAt(at);
      if (node?.type.name === "image") {
        const tr = this.view.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, alt: input.value });
        this.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)));
      }
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        this.shown = "";
        this.view.focus();
      }
    });
    this.shown = "";
    return [input, button(t.replaceImage, t.replaceImage, this.tools.pickImage), button(t.remove, t.remove, () => {
      this.view.dispatch(this.view.state.tr.deleteSelection());
    })];
  }

  private tableControls(): HTMLElement[] {
    const call = (command: typeof addRowAfterCommand) => (): void => {
      this.ctx.get(commandsCtx).call(command.key);
    };
    return [
      button(`+ ${t.rowAdd}`, t.rowAdd, call(addRowAfterCommand)),
      button(`+ ${t.colAdd}`, t.colAdd, call(addColAfterCommand)),
      button(t.rowRemove, t.rowRemove, () => removeTableRow(this.view)),
      button(t.colRemove, t.colRemove, () => removeTableColumn(this.view))
    ];
  }

  private linkAtCaret(): { mark: Mark; from: number; to: number } | undefined {
    const { $from } = this.view.state.selection;
    const type = this.view.state.schema.marks.link;
    const mark = type.isInSet($from.marks()) ?? type.isInSet($from.nodeAfter?.marks ?? []);
    if (!mark) {
      return undefined;
    }
    let from = $from.start();
    let to = from;
    let offset = from;
    let inside = false;
    $from.parent.forEach((child) => {
      const end = offset + child.nodeSize;
      if (mark.isInSet(child.marks)) {
        if (!inside) {
          if (to < $from.pos || to === from) {
            from = offset;
            to = end;
            inside = true;
          }
        } else {
          to = end;
        }
      } else {
        inside = false;
      }
      offset = end;
    });
    return { mark, from, to };
  }
}

/** The + and ⋮⋮ buttons next to the block under the mouse. */
export class BlockHandle {
  private readonly dom = element("div", "handle");
  private readonly menu = element("div", "menu");
  private index = -1;

  public constructor(private readonly view: EditorView, private readonly ctx: Ctx, private readonly pickImage: () => void) {
    this.dom.hidden = true;
    this.menu.hidden = true;
    const add = button("+", t.add, () => this.add(), "handle-button");
    const grip = element("button", "handle-button grip", "⋮⋮");
    grip.type = "button";
    grip.title = t.blockMenu;
    grip.setAttribute("aria-label", t.blockMenu);
    grip.draggable = true;
    grip.addEventListener("click", () => this.openMenu());
    grip.addEventListener("dragstart", (event) => this.drag(event));
    this.dom.append(add, grip);
    document.body.append(this.dom, this.menu);

    document.addEventListener("mousemove", (event) => this.follow(event));
    document.addEventListener("scroll", () => { this.hide(); }, true);
    document.addEventListener("mousedown", (event) => {
      if (!this.menu.contains(event.target as globalThis.Node)) {
        this.menu.hidden = true;
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        this.menu.hidden = true;
      }
    });
  }

  public hide(): void {
    if (this.menu.hidden) {
      this.dom.hidden = true;
    }
  }

  private follow(event: MouseEvent): void {
    if (!this.menu.hidden || this.dom.contains(event.target as globalThis.Node)) {
      return;
    }
    const blocks = [...this.view.dom.children].filter((node) => !node.classList.contains("ProseMirror-widget"));
    const index = blocks.findIndex((node) => {
      const box = node.getBoundingClientRect();
      return event.clientY >= box.top - 4 && event.clientY <= box.bottom + 4;
    });
    if (index < 0 || index >= this.view.state.doc.childCount) {
      this.dom.hidden = true;
      return;
    }
    this.index = index;
    const box = blocks[index].getBoundingClientRect();
    const line = Math.min(box.height, Number.parseFloat(getComputedStyle(blocks[index]).lineHeight) || 24);
    this.dom.hidden = false;
    this.dom.classList.toggle("pinned", Boolean(this.view.state.doc.child(index).attrs.pinned));
    this.dom.style.left = `${Math.max(2, this.view.dom.getBoundingClientRect().left - 52)}px`;
    this.dom.style.top = `${box.top + line / 2 - 12}px`;
  }

  private add(): void {
    const block = this.view.state.doc.child(this.index);
    if (block.type.name === "paragraph" && block.content.size === 0) {
      selectBlock(this.view, this.index);
    } else {
      addBelow(this.view, this.index);
    }
    this.view.dispatch(this.view.state.tr.insertText("/"));
  }

  private openMenu(): void {
    const index = this.index;
    const block = this.view.state.doc.child(index);
    const act = (run: () => void) => (): void => {
      this.menu.hidden = true;
      run();
    };
    const rows: HTMLElement[] = [];
    const row = (icon: string, label: string, run: () => void): void => {
      const node = button("", label, act(run), "menu-item");
      node.append(element("span", "menu-icon", icon), element("span", "", label));
      rows.push(node);
    };

    row("↑", t.moveUp, () => { moveBlock(this.view, index, -1); });
    row("↓", t.moveDown, () => { moveBlock(this.view, index, 1); });
    row("✕", t.remove, () => removeBlock(this.view, index));
    if (!block.isAtom && block.type.name !== "table") {
      rows.push(element("div", "menu-title", t.turnInto));
      KINDS.filter((item) => !["image", "table", "divider"].includes(item.kind)).forEach((item) => {
        row(item.icon, item.label, () => {
          selectBlock(this.view, index);
          applyKind(this.view, this.ctx, item.kind);
        });
      });
    }
    this.menu.replaceChildren(...rows);
    const box = this.dom.getBoundingClientRect();
    place(this.menu, box.left, box.top, box.bottom, false);
  }

  private drag(event: DragEvent): void {
    const block = this.view.state.doc.child(this.index);
    if (!event.dataTransfer || block.attrs.pinned) {
      event.preventDefault();
      return;
    }
    const selection = NodeSelection.create(this.view.state.doc, blockPosition(this.view, this.index));
    this.view.dispatch(this.view.state.tr.setSelection(selection));
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", block.textContent || " ");
    const source = this.view.nodeDOM(selection.from);
    if (source instanceof HTMLElement) {
      event.dataTransfer.setDragImage(source, 0, 0);
    }
    this.view.dragging = { slice: selection.content(), move: true };
  }
}

export function completeUrl(value: string): string {
  const url = value.trim();
  return /^[\w-]+(?:\.[\w-]+)+(?:[/?#:]|$)/.test(url) && !/\.(?:md|txt|png|jpe?g|gif|svg|html?)$/i.test(url)
    ? `https://${url}`
    : url;
}
