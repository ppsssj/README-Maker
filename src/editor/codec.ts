import type { Ctx } from "@milkdown/kit/ctx";
import { parserCtx, schemaCtx, serializerCtx } from "@milkdown/kit/core";
import { Fragment, type Node } from "@milkdown/kit/prose/model";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import type { Block } from "../markdown";

/** Inline HTML that reads fine as a small tag inside editable text. */
const QUIET_HTML = /^<\/?(?:br|kbd|sub|sup|b|i|em|strong|code|ins|del|mark)\b[^>]*>$/i;
/** GitHub gives these a meaning that Markdown itself does not know, so a rewrite could break them. */
const GITHUB_ONLY = /^\s*>\s*\[!\w+\]|\$\$|\$`|(?:^|[\s(])\$[^$\s](?:[^$\n]*[^$\s])?\$(?=$|[\s.,;:)!?])/m;

export function renderHtml(markdown: string): string {
  return micromark(markdown, {
    allowDangerousHtml: true,
    allowDangerousProtocol: true,
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()]
  });
}

/** Rendered result with the differences removed that no reader can see. */
function meaning(markdown: string): string {
  return renderHtml(markdown)
    .split(/(<pre>[\s\S]*?<\/pre>)/)
    .map((part, index) => index % 2 ? part : part.replace(/\s+/g, " ").replace(/> </g, "><"))
    .join("")
    .trim();
}

/**
 * Converts single blocks between Markdown and editor nodes.
 *
 * A block is only offered for editing if writing it back unchanged would still
 * render the same. Everything else is shown as a protected card, so text the
 * editor does not fully understand cannot be damaged by it.
 */
export class Codec {
  private cache = new Map<string, Node>();
  private definitions = new Map<string, string>();
  private definitionText = "";

  public constructor(private readonly ctx: Ctx) {}

  /** Link references and footnotes live in other blocks, but decide how this one reads. */
  public setDefinitions(blocks: Block[]): void {
    const text = blocks.filter((block) => DEFINITION.test(block.source)).map((block) => block.source).join("\n");
    if (text === this.definitionText) {
      return;
    }
    this.definitionText = text;
    this.cache.clear();
    this.definitions.clear();
    text.split(/\n(?= {0,3}\[[^\]]+\]:)/).forEach((definition) => {
      const label = DEFINITION.exec(definition)?.[1];
      if (label && !this.definitions.has(normalize(label))) {
        this.definitions.set(normalize(label), definition);
      }
    });
  }

  public toNode(block: Block): Node {
    const key = `${block.protected}:${block.pinned ?? false}:${block.label}:${block.source}`;
    let node = this.cache.get(key);
    if (!node) {
      node = (block.protected ? undefined : this.parse(block.source)) ?? this.protect(block);
      this.cache.set(key, node);
    }
    return node;
  }

  /** Markdown for one block, or "" when there is nothing to write yet. */
  public toMarkdown(node: Node, before?: { node: Node; source: string }): string {
    if (node.type.name === "protected") {
      return node.attrs.source as string;
    }
    if (node.isTextblock && node.type.name !== "code_block" && node.content.size === 0) {
      return "";
    }

    const written = this.write(node);
    if (!before || before.node.type !== node.type) {
      return written;
    }
    const merged = keepLines(before.source, this.serialize(before.node), written);
    return merged !== written && this.sameMeaning(merged, written) ? merged : written;
  }

  /**
   * Markdown cannot end bold text with punctuation when a letter follows, which
   * Korean does all the time: "중요(필수)는". The serializer then spells the letter as
   * "&#xB294;". Leaving the punctuation out of the bold text reads the same and keeps
   * the source readable.
   */
  private write(node: Node): string {
    const written = this.serialize(node);
    return ENCODED.test(written) && !ENCODED.test(node.textContent) ? this.serialize(trimMarks(node)) : written;
  }

  public sameMeaning(left: string, right: string): boolean {
    if (left === right) {
      return true;
    }
    const definitions = this.definitionsFor(`${left}\n${right}`);
    return meaning(left + definitions) === meaning(right + definitions);
  }

  public preview(source: string): string {
    return renderHtml(source + this.definitionsFor(source));
  }

  private parse(source: string): Node | undefined {
    try {
      const node = this.parseOne(source + this.definitionsFor(source));
      if (!node || hasLoudHtml(node)) {
        return undefined;
      }
      const written = this.serialize(node);
      if (!this.sameMeaning(source, written) || (GITHUB_ONLY.test(source) && written !== source)) {
        return undefined;
      }
      return node;
    } catch {
      return undefined;
    }
  }

  private parseOne(markdown: string): Node | undefined {
    const first = this.ctx.get(parserCtx)(markdown)?.firstChild;
    if (!first) {
      return undefined;
    }
    first.check();
    return first;
  }

  private serialize(node: Node): string {
    const doc = this.ctx.get(schemaCtx).topNodeType.create(null, node);
    return this.ctx.get(serializerCtx)(doc).replace(/^\n+|\s+$/g, "");
  }

  private protect(block: Block): Node {
    return this.ctx.get(schemaCtx).nodes.protected.create({
      source: block.source,
      label: block.label,
      pinned: block.pinned ?? false
    });
  }

  /** The definitions a text refers to, and those they refer to in turn. */
  private definitionsFor(source: string): string {
    const found = new Set<string>();
    const search = (text: string): void => {
      for (const match of text.matchAll(/\[((?:[^[\]\\]|\\.)+)\]/g)) {
        const label = normalize(match[1]);
        const definition = this.definitions.get(label);
        if (definition && !found.has(definition)) {
          found.add(definition);
          search(definition);
        }
      }
    };
    if (this.definitions.size) {
      search(source);
    }
    return found.size ? `\n\n${[...found].join("\n\n")}` : "";
  }
}

const DEFINITION = /^ {0,3}\[([^\]]+)\]:/;

function normalize(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

const ENCODED = /&#x[\dA-F]+;/i;
const EDGE_MARKS = new Set(["strong", "emphasis", "strike_through"]);

function trimMarks(node: Node): Node {
  if (!node.inlineContent) {
    const children: Node[] = [];
    node.forEach((child) => children.push(child.isText ? child : trimMarks(child)));
    return node.copy(Fragment.from(children));
  }

  const parts: Node[] = [];
  node.forEach((child) => parts.push(child));
  const result = parts.flatMap((part, index) => {
    const marks = part.marks.filter((mark) => EDGE_MARKS.has(mark.type.name));
    if (!part.isText || !marks.length) {
      return [part];
    }
    const text = part.text ?? "";
    const open = marks.filter((mark) => !mark.isInSet(parts[index - 1]?.marks ?? []));
    const close = marks.filter((mark) => !mark.isInSet(parts[index + 1]?.marks ?? []));
    const head = open.length && LETTER_END.test(parts[index - 1]?.text ?? "") ? PUNCTUATION_START.exec(text)?.[0].length ?? 0 : 0;
    const tail = close.length && LETTER_START.test(parts[index + 1]?.text ?? "")
      ? PUNCTUATION_END.exec(text.slice(head))?.[0].length ?? 0
      : 0;
    const without = (removed: typeof marks): typeof part.marks => part.marks.filter((mark) => !removed.includes(mark));
    return [
      ...(head ? [part.cut(0, head).mark(without(open))] : []),
      ...(head + tail < text.length ? [part.cut(head, text.length - tail)] : []),
      ...(tail ? [part.cut(text.length - tail).mark(without(close))] : [])
    ];
  });
  return node.copy(Fragment.fromArray(result));
}

const LETTER_START = /^[\p{L}\p{N}]/u;
const LETTER_END = /[\p{L}\p{N}]$/u;
const PUNCTUATION_START = /^[\p{P}\p{S}]+/u;
const PUNCTUATION_END = /[\p{P}\p{S}]+$/u;

function hasLoudHtml(node: Node): boolean {
  let loud = false;
  node.descendants((child) => {
    loud ||= child.type.name === "html" && !QUIET_HTML.test(String(child.attrs.value).trim());
    return !loud;
  });
  return loud;
}

/**
 * Carries the author's own spelling over to an edited block.
 *
 * The serializer writes a whole block in its own style. Lines that it would have
 * written the same before and after the edit were not edited, so they keep their
 * original text: changing one list item leaves the other items as they were.
 */
export function keepLines(source: string, before: string, after: string): string {
  const original = source.split("\n");
  const old = before.split("\n");
  const next = after.split("\n");
  if (original.length !== old.length) {
    return after;
  }

  let head = 0;
  while (head < old.length && head < next.length && old[head] === next[head]) {
    head += 1;
  }
  let tail = 0;
  while (tail < old.length - head && tail < next.length - head &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]) {
    tail += 1;
  }

  const middle = next.slice(head, next.length - tail);
  if (middle.length === old.length - head - tail) {
    middle.forEach((line, index) => {
      if (line === old[head + index]) {
        middle[index] = original[head + index];
      }
    });
  }
  return [...original.slice(0, head), ...middle, ...original.slice(original.length - tail)].join("\n");
}
