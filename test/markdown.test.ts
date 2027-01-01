import { describe, expect, it } from "vitest";
import { composeDocument, type EditedBlock, mergeTexts, minimalEdit, parseDocument } from "../src/markdown";
import { CASES } from "./cases";

type Change = (blocks: EditedBlock[], write: (index: number, source: string) => void) => EditedBlock[] | void;

function edit(text: string, change: Change): string {
  const document = parseDocument(text);
  const blocks = document.blocks.map((block): EditedBlock => ({ id: block.id, type: "same" }));
  const result = composeDocument(document, change(blocks, (index, source) => {
    blocks[index] = { id: blocks[index].id, type: "markdown", source };
  }) ?? blocks);
  if (!result.ok) {
    throw new Error("refused");
  }
  return result.text;
}

const added = (source: string): EditedBlock => ({ id: "new", type: "markdown", source });
const sources = (text: string): string[] => parseDocument(text).blocks.map((block) => block.source);

describe("blocks the user did not touch", () => {
  for (const [name, source] of Object.entries(CASES)) {
    it(`keeps ${name}`, () => {
      const text = `Intro\n\n${source}\n\nOutro\n`;
      expect(edit(text, () => undefined)).toBe(text);
      expect(edit(text, (_, write) => write(0, "Changed"))).toBe(`Changed\n\n${source}\n\nOutro\n`);
      expect(edit(text, (blocks, write) => write(blocks.length - 1, "Changed"))).toBe(`Intro\n\n${source}\n\nChanged\n`);
    });
  }

  it("keeps front matter, leading and trailing whitespace", () => {
    const text = "---\ntitle: x\ndesc: |\n  a\n\n\n  b\n---\n\n\n# T\n\n\n\nText";
    expect(edit(text, (_, write) => write(1, "# New"))).toBe(text.replace("# T", "# New"));
    expect(parseDocument(text).blocks[0]).toMatchObject({ protected: true, label: "Front matter", pinned: true });
  });

  it("keeps an unclosed code fence at the end", () => {
    expect(edit("a\n\n```js\nb\n", (_, write) => write(0, "c"))).toBe("c\n\n```js\nb\n");
  });

  it("writes into an empty file", () => {
    expect(edit("", () => [added("# Hi")])).toBe("# Hi\n");
  });
});

describe("edits that would reach into other blocks", () => {
  it("keeps a new list apart from the list next to it", () => {
    const next = edit("- a\n- b\n", (blocks) => [...blocks, added("- c\n  - d")]);
    expect(next).toBe("- a\n- b\n\n* c\n  - d\n");
    expect(sources(next)).toEqual(["- a\n- b", "* c\n  - d"]);
  });

  it("keeps two lists apart when the text between them is deleted", () => {
    expect(edit("- a\n\nText\n\n- b\n", ([first, , last]) => [first, last])).toBe("- a\n\n<!-- -->\n\n- b\n");
  });

  it("adds a blank line when the new text would otherwise join its neighbour", () => {
    expect(edit("# A\nText\n", (_, write) => write(0, "A"))).toBe("A\n\nText\n");
  });

  it("refuses an edit that cannot be written safely", () => {
    expect(() => edit("<div>x</div>\n\nEnd\n", (_, write) => write(0, "<!-- open"))).toThrow("refused");
    expect(() => edit("One\n\nEnd\n", (_, write) => write(0, "```"))).toThrow("refused");
    expect(() => edit("---\na: 1\n---\n\nText\n", ([first, last]) => [last, first])).toThrow("refused");
  });
});

describe("text edits", () => {
  it("replaces only what changed", () => {
    expect(minimalEdit("one two three", "one 2 three")).toEqual({ start: 4, end: 7, text: "2" });
    expect(minimalEdit("same", "same")).toBeUndefined();
    expect(minimalEdit("a😀b", "a😁b")).toEqual({ start: 1, end: 3, text: "😁" });
  });

  it("merges changes in different places and reports overlapping ones", () => {
    expect(mergeTexts("a\n\nb\n", "A\n\nb\n", "a\n\nb\n\nc\n")).toBe("A\n\nb\n\nc\n");
    expect(mergeTexts("a\n\nb\n", "a\n\nB\n", "new\n\na\n\nb\n")).toBe("new\n\na\n\nB\n");
    expect(mergeTexts("a\n", "b\n", "c\n")).toBeUndefined();
  });
});
