import { type Reader } from './reader.ts';

/** Reads a `TSIntegerSet` (stock `tsIntegerSet.cc`): legacy count, dword count, then the dwords. */
export const skipIntegerSet = (reader: Reader) => {
  reader.i32();

  const dwords = reader.i32();

  reader.skipArray(dwords, 4, 'TSIntegerSet bits');
};
