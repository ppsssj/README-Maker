import DOMPurify from "dompurify";
import type { Node } from "@milkdown/kit/prose/model";
import type { EditorView, NodeView } from "@milkdown/kit/prose/view";
import { t } from "./text";

const PLAIN_LABELS = new Set(["Front matter", "Link references", "Footnote"]);

export interface ViewTools {
  resolveUrl: (url: string) => string;
  preview: (source: string) => string;
}

type GetPos = () => number | undefined;

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = "", text = ""
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** Shows content the editor cannot edit the way GitHub would, and lets its source be edited. */
export class ProtectedView implements NodeView {
  public readonly dom = element("div", "protected");
  private readonly body = element("div", "protected-body");
  private readonly button = element("button", "mini", t.editSource);
  private input: HTMLTextAreaElement | undefined;

  public constructor(private node: Node, private readonly view: EditorView, private readonly getPos: GetPos,
    private readonly tools: ViewTools) {
    this.dom.contentEditable = "false";
    const head = element("div", "protected-head");
    const label = element("span", "protected-label", node.attrs.label as string);
    label.title = t.keptAsIs;
    this.button.type = "button";
    this.button.addEventListener("click", () => this.toggle());
    head.append(label, this.button);
    this.dom.append(head, this.body);
    this.render();
  }

  public update(node: Node): boolean {
    if (node.type !== this.node.type || node.attrs.label !== this.node.attrs.label) {
      return false;
    }
    const changed = node.attrs.source !== this.node.attrs.source;
    this.node = node;
    if (changed && !this.input) {
      this.render();
    } else if (this.input && this.input.value !== node.attrs.source) {
      this.input.value = node.attrs.source as string;
    }
    return true;
  }

  public selectNode(): void {
    this.dom.classList.add("selected");
  }

  public deselectNode(): void {
    this.dom.classList.remove("selected");
  }

  public stopEvent(event: Event): boolean {
    return event.target instanceof HTMLTextAreaElement || this.button.contains(event.target as globalThis.Node);
  }

  public ignoreMutation(): boolean {
    return true;
  }

  private toggle(): void {
    if (this.input) {
      this.input = undefined;
      this.button.textContent = t.editSource;
      this.dom.classList.remove("editing");
      this.render();
      return;
    }

    const input = element("textarea", "source-input");
    input.value = this.node.attrs.source as string;
    input.spellcheck = false;
    input.rows = Math.min(20, input.value.split("\n").length + 1);
    input.addEventListener("input", () => {
      const at = this.getPos();
      if (at !== undefined) {
        this.view.dispatch(this.view.state.tr.setNodeMarkup(at, undefined, { ...this.node.attrs, source: input.value }));
      }
    });
    this.input = input;
    this.button.textContent = t.done;
    this.dom.classList.add("editing");
    this.body.replaceChildren(input);
    input.focus();
  }

  private render(): void {
    const source = this.node.attrs.source as string;
    // Keeps two lists apart in the file. There is nothing in it to read or edit.
    this.dom.classList.toggle("separator", source === "<!-- -->");
    if (!PLAIN_LABELS.has(this.node.attrs.label as string)) {
      this.body.innerHTML = DOMPurify.sanitize(this.tools.preview(source), { FORBID_TAGS: ["style", "form", "input", "iframe"] });
      this.body.querySelectorAll("source").forEach((item) => item.remove());
      this.body.querySelectorAll("img").forEach((image) => {
        image.src = this.tools.resolveUrl(image.getAttribute("src") ?? "");
      });
      if (this.body.textContent?.trim() || this.body.querySelector("img, hr, table")) {
        this.dom.classList.add("rendered");
        return;
      }
    }
    this.dom.classList.remove("rendered");
    this.body.replaceChildren(element("pre", "protected-source", source));
  }
}

export class ImageView implements NodeView {
  public readonly dom = element("span", "image");
  private readonly image = element("img");
  private readonly missing = element("span", "image-missing");

  public constructor(private node: Node, _view: EditorView, _getPos: GetPos, private readonly tools: ViewTools) {
    this.dom.contentEditable = "false";
    this.image.addEventListener("error", () => this.dom.classList.add("broken"));
    this.image.addEventListener("load", () => this.dom.classList.remove("broken"));
    this.dom.append(this.image, this.missing);
    this.show();
  }

  public update(node: Node): boolean {
    if (node.type !== this.node.type) {
      return false;
    }
    this.node = node;
    this.show();
    return true;
  }

  public selectNode(): void {
    this.dom.classList.add("selected");
  }

  public deselectNode(): void {
    this.dom.classList.remove("selected");
  }

  public ignoreMutation(): boolean {
    return true;
  }

  private show(): void {
    const source = String(this.node.attrs.src ?? "");
    const url = this.tools.resolveUrl(source);
    this.image.alt = String(this.node.attrs.alt ?? "");
    this.missing.textContent = `${t.noImage}: ${this.image.alt || source}`;
    this.dom.classList.toggle("broken", !url);
    if (url && this.image.src !== url) {
      this.image.src = url;
    }
  }
}

export class CodeView implements NodeView {
  public readonly dom = element("div", "code-block");
  public readonly contentDOM = element("code");
  private readonly language = element("input", "code-language");

  public constructor(private node: Node, view: EditorView, getPos: GetPos) {
    this.language.placeholder = t.language;
    this.language.spellcheck = false;
    this.language.value = String(node.attrs.language ?? "");
    this.language.addEventListener("input", () => {
      const at = getPos();
      if (at !== undefined) {
        view.dispatch(view.state.tr.setNodeMarkup(at, undefined, { ...this.node.attrs, language: this.language.value.trim() }));
      }
    });
    this.language.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        view.focus();
      }
    });
    const pre = element("pre");
    pre.append(this.contentDOM);
    this.dom.append(this.language, pre);
  }

  public update(node: Node): boolean {
    if (node.type !== this.node.type) {
      return false;
    }
    this.node = node;
    if (document.activeElement !== this.language) {
      this.language.value = String(node.attrs.language ?? "");
    }
    return true;
  }

  public stopEvent(event: Event): boolean {
    return event.target === this.language;
  }

  public ignoreMutation(mutation: { target: globalThis.Node }): boolean {
    return !this.contentDOM.contains(mutation.target);
  }
}
