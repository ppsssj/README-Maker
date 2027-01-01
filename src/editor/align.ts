export interface Match {
  /** Index of the original block this one came from, or -1. */
  index: number;
  same: boolean;
}

interface Comparable {
  eq(other: this): boolean;
}

/** Finds which original block each current block is, so that untouched ones can keep their source. */
export function align<T extends Comparable>(current: T[], original: T[]): Match[] {
  const result: Match[] = current.map(() => ({ index: -1, same: false }));
  const equal = (left: T, right: T): boolean => left === right || left.eq(right);

  let head = 0;
  while (head < current.length && head < original.length && equal(current[head], original[head])) {
    result[head] = { index: head, same: true };
    head += 1;
  }
  let tail = 0;
  while (tail < current.length - head && tail < original.length - head &&
    equal(current[current.length - 1 - tail], original[original.length - 1 - tail])) {
    result[current.length - 1 - tail] = { index: original.length - 1 - tail, same: true };
    tail += 1;
  }

  // Moved blocks, and those between several edits.
  const free = new Set<number>();
  for (let index = head; index < original.length - tail; index += 1) {
    free.add(index);
  }
  for (let at = head; at < current.length - tail; at += 1) {
    const expected = (result[at - 1]?.index ?? -1) + 1;
    const found = free.has(expected) && equal(current[at], original[expected])
      ? expected
      : [...free].find((index) => equal(current[at], original[index]));
    if (found !== undefined) {
      result[at] = { index: found, same: true };
      free.delete(found);
    }
  }

  // What is left was edited: it stands where its original stood, next to the same neighbours.
  for (let at = head; at < current.length - tail; at += 1) {
    if (result[at].index < 0) {
      const after = (result[at - 1]?.index ?? -1) + 1;
      const before = result[at + 1]?.index >= 0 ? result[at + 1].index - 1 : -1;
      const found = free.has(after) ? after : free.has(before) ? before : undefined;
      if (found !== undefined) {
        result[at] = { index: found, same: false };
        free.delete(found);
      }
    }
  }
  return result;
}
