// The two ways to read ZSTD (node:zlib, and the copy of fzstd where node:zlib has none) give the same bytes. A Node without ZSTD can
// compress nothing, so the pages are saved: `fixtures/zstd/blocks.zst` is `postings()` below, made with zlib.zstdCompressSync.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { compressors, openJobFile, zstdIn, zstdPieces } from '../../skills/everjobs-start/scripts/lib/find/jobindex.mjs';
import { dailyFiles, FILES, network } from './helpers/find.mjs';

const WAYS = typeof zlib.zstdDecompressSync === 'function' ? [true, false] : [false];
async function each(run) {
  const was = zstdIn.zlib;
  try {
    for (const way of WAYS) { zstdIn.zlib = way; await run(way ? 'node:zlib' : 'fzstd'); }
  } finally {
    zstdIn.zlib = was;
  }
}

// Invented posting text, the same on every Node. It is more than two ZSTD blocks of 128 KB.
function postings() {
  const words = 'payments roadmap design team remote salary berlin austin engineer product data support café naïve'.split(' ');
  let seed = 7;
  const word = () => { seed = (seed * 48271) % 2147483647; return words[seed % words.length]; };
  return Buffer.from(Array.from({ length: 3000 }, (_, i) => `Posting ${i}: ${Array.from({ length: 14 }, word).join(' ')}.\n`).join(''));
}
const BLOCK = 128 * 1024;
const PAGE = fs.readFileSync(path.join(FILES, '../zstd/blocks.zst'));
// a frame that is shorter than the longest frame header
const TINY = Buffer.from('KLUv/SAKUQAAU2FsYXJ5OiAkMQ==', 'base64');

async function inPieces(page, size, end = page.length) {
  const stream = await zstdPieces();
  const parts = [];
  for (let at = 0; at < end; at += size) parts.push(...await stream.push(page.subarray(at, Math.min(at + size, end)), at + size >= page.length));
  stream.close();
  return Buffer.concat(parts);
}

test('a whole page, a page in pieces and a page read only from its start give the same bytes', async () => {
  const want = postings();
  assert.ok(want.length > 2 * BLOCK);
  await each(async (way) => {
    const { ZSTD } = await compressors();
    assert.ok(want.equals(ZSTD(PAGE)), `${way} whole`);
    // pieces far smaller than a block, so each block is split
    for (const size of [1000, 7001, PAGE.length]) assert.ok(want.equals(await inPieces(PAGE, size)), `${way} in pieces of ${size}`);
    const start = await inPieces(PAGE, 1000, Math.ceil(PAGE.length * 0.6));
    assert.ok(start.length >= BLOCK && start.length < want.length && want.subarray(0, start.length).equals(start), `${way} from the start: ${start.length}`);
    assert.equal(Buffer.from(ZSTD(TINY)).toString(), 'Salary: $1', `${way} tiny, whole`);
    assert.equal((await inPieces(TINY, TINY.length)).toString(), 'Salary: $1', `${way} tiny, in pieces`);
  });
});

test('the daily files give the same values with ZSTD pages as with none', async () => {
  const columns = ['url', 'title', 'company', 'description'];
  for (const host of ['workday', 'personio', 'pages_dict', 'pages_plain']) {
    const read = async (codec) => {
      network(dailyFiles({ codec, versions: { [host]: codec } }));
      const file = await openJobFile(host);
      const numbers = Array.from({ length: file.groups.reduce((n, g) => n + g.rows, 0) }, (_, i) => i);
      return { group: await file.readGroup(0, columns), rows: [...await file.readRows(numbers.filter((i) => i % 3 !== 1), columns)] };
    };
    const want = await read('uncompressed');
    assert.ok(want.rows.length, host);
    await each(async (way) => assert.deepEqual(await read('zstd'), want, `${host} ${way}`));
  }
});
