import { type BitReader } from './bits.ts';
import { AssetParseError } from './reader.ts';

/** One entry per byte value. */
const SYMBOLS = 256;

/** Bytes in the frequency table: 256 little-endian `u32`. */
const TABLE_BYTES = SYMBOLS * 4;

/**
 * The first words of the engine's `HuffmanProcessor::csm_charFreqs`: nine zeros, then 329 (TAB) and 21 (LF).
 * `botzin.patch.exe` holds the table at `0x71f5d8` (file offset 3271128); this signature finds it in any build.
 */
const SIGNATURE = Uint8Array.from(
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 329, 21].flatMap((word) => [
    word & 0xff,
    (word >> 8) & 0xff,
    0,
    0
  ])
);

/** Frequency table of a binary, or `undefined` when its signature is absent. */
export const findFrequencyTable = (binary: Uint8Array) => {
  const start = Buffer.from(
    binary.buffer,
    binary.byteOffset,
    binary.byteLength
  ).indexOf(SIGNATURE);

  if (start < 0 || start + TABLE_BYTES > binary.length) {
    return undefined;
  }

  const view = new DataView(binary.buffer, binary.byteOffset + start);

  return Array.from({ length: SYMBOLS }, (_, symbol) =>
    view.getUint32(symbol * 4, true)
  );
};

/** A child slot is a node index (>= 0) or a leaf, stored as `-(symbol + 1)`. */
type Child = number;

/** Encodes a symbol as a leaf child. */
const leaf = (symbol: number): Child => -(symbol + 1);

/**
 * Builds the engine's string tree from its frequency table: every leaf weighs `frequency + 1`, and the two lightest
 * remaining subtrees merge until one is left (ties go to the lower slot; the merged tree takes the lower slot and
 * the last slot refills the higher). Node 0 is the root. Returns each node's `[zero, one]` children.
 */
const buildTree = (frequencies: readonly number[]) => {
  const weights = frequencies.map((frequency) => frequency + 1);
  const nodes: [Child, Child][] = [[0, 0]];
  const nodeWeights: number[] = [0];
  const slots: Child[] = Array.from({ length: SYMBOLS }, (_, symbol) =>
    leaf(symbol)
  );
  /** Weight of a leaf or of a merged node. */
  const weightOf = (child: Child) =>
    child < 0 ? (weights[-(child + 1)] ?? 0) : (nodeWeights[child] ?? 0);

  while (slots.length > 1) {
    let lightest = -1;
    let second = -1;

    slots.forEach((child, index) => {
      const weight = weightOf(child);

      if (lightest < 0 || weight < weightOf(slots[lightest] ?? 0)) {
        second = lightest;
        lightest = index;
      } else if (second < 0 || weight < weightOf(slots[second] ?? 0)) {
        second = index;
      }
    });

    const zero = slots[lightest] ?? 0;
    const one = slots[second] ?? 0;

    nodes.push([zero, one]);
    nodeWeights.push(weightOf(zero) + weightOf(one));

    slots[Math.min(lightest, second)] = nodes.length - 1;

    const last = slots.pop() ?? 0;
    const higher = Math.max(lightest, second);

    if (higher < slots.length) {
      slots[higher] = last;
    }
  }

  // The last merge is the root; the engine copies it into slot 0.
  nodes[0] = nodes.at(-1) ?? [0, 0];

  return nodes;
};

/** Creates the reader for `BitStream::readString`: a flag, an 8-bit length, then Huffman or raw characters. */
export const createStringReader = (frequencies: readonly number[]) => {
  const tree = buildTree(frequencies);

  return {
    /** Reads one string, or returns the reader's failure. */
    read: (bits: BitReader) => {
      const compressed = bits.readFlag();
      const length = bits.readInt(8);
      let text = '';

      for (let index = 0; index < length && !bits.failed(); index++) {
        if (compressed) {
          let child: Child = 0;
          let steps = 0;

          while (child >= 0 && !bits.failed()) {
            const pair = tree[child];

            if (!pair || steps++ > SYMBOLS) {
              return new AssetParseError(
                'bad-structure',
                'Huffman walk left the tree',
                bits.bitPosition() >> 3
              );
            }

            child = bits.readFlag() ? pair[1] : pair[0];
          }

          text += String.fromCodePoint(-(child + 1));
        } else {
          text += String.fromCodePoint(bits.readInt(8));
        }
      }

      return bits.status() ?? text;
    }
  };
};
