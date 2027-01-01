import { composeDocument, mergeTexts, ParsedDocument, parseDocument, ReadmeBlock } from "./markdown";

/** What the editor needs to show a block: its exact text, and whether it may be edited visually. */
export interface SourceView {
  id: string;
  source: string;
  protected: boolean;
  label: string;
  pinned?: boolean;
}

const NEVER_EDITED = new Set(["HTML", "Link references", "Footnote", "Front matter", "Indented code"]);

export type ResolveResult =
  | { status: "ok"; text: string }
  /** The edit would damage blocks the user did not touch. */
  | { status: "unsafe" }
  /** The same place was changed outside the editor. */
  | { status: "conflict"; mine: string }
  | { status: "ignored" };

interface Revision {
  document: ParsedDocument;
  /** What the file looks like with everything this revision has written so far. */
  written: string;
}

const KEPT_REVISIONS = 20;

/**
 * Tracks which version of the file the webview is editing.
 *
 * Every time the file is sent to the webview it gets a revision number. Edits come
 * back with that number, so an edit made on an older version is merged with the
 * current file instead of overwriting it.
 */
export class DocumentSync {
  private revisions = new Map<number, Revision>();
  private current = 0;
  private expected: string;

  public constructor(text: string) {
    this.expected = text;
  }

  public open(text: string): { revision: number; blocks: SourceView[] } {
    this.current += 1;
    this.expected = text;
    const document = parseDocument(text, `r${this.current}`);
    this.revisions.set(this.current, { document, written: text });
    this.revisions.delete(this.current - KEPT_REVISIONS);
    return { revision: this.current, blocks: document.blocks.map(({ block, source }) => ({
      id: block.id,
      source,
      protected: NEVER_EDITED.has(block.label ?? ""),
      label: block.label ?? "Markdown",
      ...(block.pinned ? { pinned: true } : {})
    })) };
  }

  public resolve(revision: number | undefined, blocks: ReadmeBlock[], currentText: string): ResolveResult {
    const entry = this.revisions.get(revision ?? -1);
    if (!entry) {
      return { status: "ignored" };
    }

    const composed = composeDocument(entry.document, blocks);
    if (!composed.ok) {
      return { status: "unsafe" };
    }

    const merged = mergeTexts(entry.written, composed.text, currentText);
    if (merged === undefined) {
      return { status: "conflict", mine: composed.text };
    }

    entry.written = composed.text;
    return { status: "ok", text: merged };
  }

  /** Announces a change this editor is about to make, so its own event is not taken for an outside one. */
  public expect(text: string): void {
    this.expected = text;
  }

  public isOwnChange(text: string): boolean {
    return text === this.expected;
  }

  /** True when an edit was merged into a newer version than the one the webview was showing. */
  public needsReload(revision: number | undefined): boolean {
    return revision !== this.current;
  }

  /** Zero-based line where a block starts in the current revision. */
  public lineOf(blockId: string | undefined): number | undefined {
    const document = this.revisions.get(this.current)?.document;
    const entry = document?.blocks.find((item) => item.block.id === blockId);
    return document && entry ? document.text.slice(0, entry.start).split("\n").length - 1 : undefined;
  }
}
