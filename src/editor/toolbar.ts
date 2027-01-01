import type { Ctx } from "@milkdown/kit/ctx";
import type { EditorView } from "@milkdown/kit/prose/view";
import { BlockKind, kindAtCaret, useKind } from "./commands";
import { icon, IconName } from "./icons";
import { button, markActive, PopupMenu, STYLES, toggle } from "./menus";
import { t } from "./text";
import { element } from "./views";

interface Tools {
  pickImage: () => void;
  editLink: () => void;
}

/** The bar that stays at the top, so that everything can be done without knowing a key or a command. */
export class Toolbar {
  private readonly style: HTMLButtonElement;
  private readonly styleLabel = element("span", "tool-label");
  private readonly menu: PopupMenu;
  private readonly kinds = new Map<BlockKind, HTMLButtonElement>();

  public constructor(private readonly dom: HTMLElement, private readonly view: EditorView, ctx: Ctx, tools: Tools) {
    this.menu = new PopupMenu(view);
    dom.setAttribute("role", "toolbar");
    dom.setAttribute("aria-label", t.toolbar);

    const use = (kind: BlockKind) => (): void => {
      if (kind === "image") {
        tools.pickImage();
        return;
      }
      useKind(view, ctx, kind);
    };
    const tool = (name: IconName, title: string, run: () => void, label = ""): HTMLButtonElement => {
      const node = button("", title, run, "tool");
      node.append(icon(name));
      if (label) {
        node.append(element("span", "tool-label", label));
      }
      return node;
    };
    const block = (kind: BlockKind & IconName, title: string, label = ""): HTMLButtonElement => {
      const node = tool(kind, title, use(kind), label);
      this.kinds.set(kind, node);
      return node;
    };
    const mark = (name: string, symbol: IconName, title: string): HTMLButtonElement => {
      const node = tool(symbol, title, () => toggle(view, name));
      node.dataset.mark = name;
      return node;
    };
    const group = (...nodes: HTMLElement[]): HTMLElement => {
      const node = element("div", "tools");
      node.append(...nodes);
      return node;
    };

    this.style = button("", t.style, () => {
      const now = kindAtCaret(view);
      this.menu.toggle(this.style, STYLES.map((item) => ({
        icon: item.icon, label: item.label, active: item.kind === now, run: use(item.kind)
      })));
    }, "tool style");
    this.style.setAttribute("aria-haspopup", "menu");
    this.style.append(this.styleLabel, icon("down"));

    dom.append(
      group(this.style),
      group(
        mark("strong", "bold", `${t.bold} (Ctrl+B)`),
        mark("emphasis", "italic", `${t.italic} (Ctrl+I)`),
        mark("strike_through", "strike", t.strike),
        mark("inlineCode", "inlineCode", `${t.inlineCode} (Ctrl+E)`),
        tool("link", `${t.link} (Ctrl+K)`, tools.editLink)
      ),
      group(block("bullets", t.bullets), block("numbers", t.numbers), block("tasks", t.tasks)),
      group(
        block("image", t.image, t.image), block("table", t.table, t.table), block("code", t.code, t.code),
        block("quote", t.quote, t.quote), block("divider", t.divider, t.divider)
      )
    );
    this.update();
  }

  /** Shows what the text at the caret is. */
  public update(): void {
    const now = kindAtCaret(this.view);
    const heading = /^h([1-6])$/.exec(now);
    this.styleLabel.textContent = heading ? t.heading(Number(heading[1])) : t.text;
    this.kinds.forEach((node, kind) => {
      const active = kind === now && ["bullets", "numbers", "tasks", "quote"].includes(kind);
      node.classList.toggle("active", active);
    });
    markActive(this.view, this.dom);
    this.dom.querySelectorAll<HTMLButtonElement>("[data-mark]").forEach((node) => { node.disabled = now === "code"; });
  }
}
