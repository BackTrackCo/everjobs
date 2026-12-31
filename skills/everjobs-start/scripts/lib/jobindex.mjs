import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { guardedFetch } from './net.mjs';
import { readRleBitPackedHybrid } from './vendor/hyparquet/encoding.js';
import { readOffsetIndex } from './vendor/hyparquet/indexes.js';
import { deserializeTCompactProtocol } from './vendor/hyparquet/thrift.js';
import { SYSTEM_NAMES } from './systems/index.mjs';

// The daily job files. This module is the only code that reads them, so a different reader can replace it. It asks for the columns it
// needs by HTTP range. For a system with a live reader (`INDEX_HOSTS`) the file is an index only (`readJobIndex`): the job comes from
// the board. For any other system, and for a row that names no board, the file is the source (filejobs.mjs): `openJobFile` reads the light columns of every row, then
// the link, the posting text and the salary columns of the selected rows only (the `description` column is most of the bytes).
export const INDEX_BASE = 'https://storage.stapply.ai/jobs/v1';
export const INDEX_HOSTS = ['greenhouse', 'ashby', 'lever', ...SYSTEM_NAMES];
export const MANIFEST_URL = `${INDEX_BASE}/manifest.json`;
export const LIGHT_COLUMNS = ['title', 'location', 'country_iso', 'is_remote', 'posted_at', 'is_stale'];
// A system's name is part of a URL and of a file name.
const SYSTEM = /^[a-z0-9_]+$/;
// The first read of the footer. A footer that is longer is read again, exactly.
export const FOOTER_FETCH = 65536;
export const INDEX_COLUMNS = ['url', 'title', 'company', 'location', 'country_iso', 'is_remote', 'posted_at', 'is_stale'];

// Node 20 has no ZSTD in node:zlib: the daily files are off there, and the caller says so in one line. Nothing fails at import time.
export const hasZstd = () => typeof zlib.zstdDecompressSync === 'function';
export const NO_ZSTD = 'this Node has no ZSTD (node:zlib), so the daily job file is not read';
// The `compressors` of hyparquet, for whole pages.
export const compressors = (zstd = hasZstd()) => ({ ZSTD: (input) => { if (!zstd) throw new Error(NO_ZSTD); return new Uint8Array(zlib.zstdDecompressSync(input)); } });

// One ZSTD stream that is taken in pieces: `push(piece)` returns the parts of the output that the piece completes.
export function zstdPieces() {
  if (!hasZstd()) throw new Error(NO_ZSTD);
  const out = [];
  const stream = zlib.createZstdDecompress();
  let failed = null;
  stream.on('data', (d) => out.push(d));
  stream.on('error', (e) => { failed = e; });
  return {
    async push(piece) {
      await new Promise((r) => stream.write(piece, () => r()));
      await new Promise((r) => stream.flush(() => r()));
      if (failed) throw failed;
      return out.splice(0);
    },
    close: () => stream.close(),
  };
}

// An AsyncBuffer for hyparquet over the range reads of guardedFetch. `stats.bytes` counts what came down. A range answered from another
// version of the file than the one the size was read from is refused: its row numbers would name other rows. A failed request is
// tried once more.
async function remoteFile(url, fetch, stats) {
  const head = await guardedFetch(url, { method: 'HEAD' }, fetch);
  if (!head.ok) throw new Error(`http ${head.status}`);
  const byteLength = Number(head.headers.get('content-length'));
  if (!Number.isFinite(byteLength) || byteLength <= 0) throw new Error('no size');
  const etag = head.headers.get('etag') || null;
  const range = async (start, end) => {
    const res = await guardedFetch(url, { headers: { range: `bytes=${start}-${end === undefined ? '' : end - 1}` } }, fetch);
    if (res.status !== 206) throw new Error(`the server did not answer a range read (http ${res.status})`);
    if (etag && res.headers.get('etag') && res.headers.get('etag') !== etag) throw new Error('the file changed during the read');
    const buf = await res.arrayBuffer();
    stats.bytes += buf.byteLength;
    return buf;
  };
  return {
    byteLength,
    etag,
    slice(start, end) {
      stats.requests++;
      return range(start, end).catch(() => range(start, end));
    },
  };
}

// Returns {ok, rows, bytes, requests} or {ok:false, reason}. A row is {url, title, company, location, country, remote, posted, stale}.
// `remote` is true, false or null (a file may not know it). Never throws: a missing file, a changed shape or no ZSTD is a reason.
export async function readJobIndex(host, { fetch = globalThis.fetch, zstd = hasZstd(), footerFetch = FOOTER_FETCH } = {}) {
  if (!INDEX_HOSTS.includes(host)) return { ok: false, reason: `no index for ${host}` };
  const stats = { bytes: 0, requests: 0 };
  try {
    const { parquetMetadataAsync, parquetReadObjects } = await import('./vendor/hyparquet/index.js');
    const file = await remoteFile(`${INDEX_BASE}/${host}/jobs.parquet`, fetch, stats);
    const metadata = await parquetMetadataAsync(file, { initialFetchSize: footerFetch });
    const have = new Set((metadata.schema || []).map((s) => s.name));
    const missing = INDEX_COLUMNS.filter((c) => !have.has(c));
    if (missing.length) return { ok: false, reason: `the ${host} file has no column ${missing.join(', ')}` };
    // A file with ZSTD pages needs ZSTD from node:zlib. A file with no compression reads on any Node.
    if (!zstd && metadata.row_groups.some((g) => g.columns.some((c) => c.meta_data && c.meta_data.codec === 'ZSTD'))) return { ok: false, reason: NO_ZSTD };
    const raw = await parquetReadObjects({ file, metadata, columns: INDEX_COLUMNS, compressors: compressors(zstd) });
    const rows = raw.filter((r) => typeof r.url === 'string' && typeof r.title === 'string').map((r) => ({
      url: r.url, title: r.title, company: r.company || '', location: r.location || '', country: r.country_iso || '',
      remote: typeof r.is_remote === 'boolean' ? r.is_remote : null, posted: r.posted_at ? String(r.posted_at) : null, stale: r.is_stale === true,
    }));
    if (!rows.length) return { ok: false, reason: `the ${host} file has no rows` };
    return { ok: true, rows, bytes: stats.bytes, requests: stats.requests };
  } catch (e) {
    return { ok: false, reason: `the ${host} file could not be read: ${e.message}` };
  }
}

// The dataset's list of systems: {ok, systems: {name: version}, stale: {name: date}} or {ok: false, reason}. `version` changes when
// the system's file does.
export async function readManifest({ fetch = globalThis.fetch } = {}) {
  try {
    const res = await guardedFetch(MANIFEST_URL, {}, fetch);
    if (!res.ok) return { ok: false, reason: `http ${res.status}` };
    const m = await res.json();
    const systems = Object.fromEntries(Object.entries((m && m.by_ats) || {}).filter(([name, v]) => SYSTEM.test(name) && v)
      .map(([name, v]) => [name, String(v.parquet_sha256 || `${v.parquet_size_bytes}:${v.rows}`)]));
    if (!Object.keys(systems).length) return { ok: false, reason: 'the list names no system' };
    return { ok: true, systems, stale: (m && m.stale_sources) || {} };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

// ---- the start of one page ---------------------------------------------------------------------------------------------------------
// The posting text is in ZSTD pages of about 1 MB, or in one dictionary page of several MB for a whole row group. A page is read from its
// start only as far as the last value that is wanted, so the rest of it is not downloaded.
const PIECES = [96 * 1024, 160 * 1024, 256 * 1024]; // the sizes of the first pieces, the last one repeats

// The bytes of one page as they are asked for: `header()` once, then `upTo(n)` returns at least the first n uncompressed bytes of its
// body. `keep` is a file that holds the start of the page from an earlier read, and grows with this one.
function pageStream(file, { offset, size, codec, keep }) {
  // both buffers are made once at their full size: growing them piece by piece held several times that in memory
  const whole = Buffer.allocUnsafe(size); // compressed, from the page's first byte
  let cached = 0;
  if (keep) { try { cached = fs.readFileSync(keep).copy(whole); } catch { /* none yet */ } }
  let have = whole.subarray(0, cached);
  let fed = 0;
  let pieces = 0;
  const more = async () => {
    if (have.length >= size) throw new Error('a page ended before its values');
    const length = Math.min(PIECES[Math.min(pieces++, PIECES.length - 1)], size - have.length);
    const got = Buffer.from(await file.slice(offset + have.length, offset + have.length + length));
    have = whole.subarray(0, have.length + got.copy(whole, have.length));
  };
  let body = Buffer.alloc(0);
  let full = null; // the body's buffer, its size from the page header
  const add = (part) => {
    const n = body.length + part.copy(full, body.length);
    body = full.subarray(0, n);
  };
  let inflate = null;
  let start = null;
  return {
    async header() {
      if (!have.length) await more();
      const reader = { view: new DataView(have.buffer, have.byteOffset, have.length), offset: 0 };
      const h = deserializeTCompactProtocol(reader);
      start = reader.offset;
      full = Buffer.allocUnsafe(h.field_2);
      fed = start;
      if (codec === 'ZSTD') inflate = zstdPieces();
      return h;
    },
    async upTo(n) {
      while (body.length < n) {
        if (fed >= have.length) await more();
        const next = have.subarray(fed);
        fed = have.length;
        if (!inflate) { add(next); continue; }
        for (const part of await inflate.push(next)) add(part);
      }
      return body;
    },
    close() {
      if (inflate) inflate.close();
      if (keep && have.length > cached) {
        fs.mkdirSync(path.dirname(keep), { recursive: true, mode: 0o700 });
        fs.writeFileSync(`${keep}.${process.pid}.tmp`, have, { mode: 0o600 });
        fs.renameSync(`${keep}.${process.pid}.tmp`, keep);
      }
    },
  };
}

// The strings at the wanted places of a run of PLAIN byte arrays that starts at `from`: Map of place to string.
async function plainValues(page, from, wanted) {
  const out = new Map();
  const want = new Set(wanted);
  const last = Math.max(...wanted);
  let at = from;
  for (let i = 0; i <= last; i++) {
    const length = (await page.upTo(at + 4)).readUInt32LE(at);
    at += 4;
    if (want.has(i)) out.set(i, (await page.upTo(at + length)).toString('utf8', at, at + length));
    at += length;
  }
  return out;
}

const hybrid = (buf, from, width, count, length) => {
  const out = new Array(count);
  if (width) readRleBitPackedHybrid({ view: new DataView(buf.buffer, buf.byteOffset, buf.length), offset: from }, width, out, length);
  else out.fill(0);
  return out;
};

// The values of some rows of one flat string column in one row group, by the page index: Map of row (from the group's start) to string
// or null. Returns null for a layout that this does not read (another page version or encoding), and hyparquet reads those rows.
async function readValues(file, group, chunk, optional, wanted, keepFile) {
  const md = chunk.meta_data;
  const codec = md.codec;
  if (md.type !== 'BYTE_ARRAY' || (codec !== 'ZSTD' && codec !== 'UNCOMPRESSED') || !chunk.offset_index_offset || !chunk.offset_index_length) return null;
  const index = Number(chunk.offset_index_offset);
  const pages = readOffsetIndex({ view: new DataView(await file.slice(index, index + chunk.offset_index_length)), offset: 0 }).page_locations
    .map((p) => ({ offset: Number(p.offset), size: p.compressed_page_size, first: Number(p.first_row_index) }));
  const out = new Map();
  const fromDictionary = []; // [row, place in the dictionary]
  let rows = [...wanted];
  for (let i = 0; i < pages.length && rows.length; i++) {
    const end = i + 1 < pages.length ? pages[i + 1].first : group.rows;
    const mine = rows.filter((r) => r < end);
    if (!mine.length) continue;
    rows = rows.slice(mine.length);
    const page = pageStream(file, { ...pages[i], codec });
    try {
      const h = await page.header();
      const data = h.field_1 === 0 && h.field_5; // a version 1 data page
      if (!data) return null;
      const count = data.field_1;
      const encoding = data.field_2;
      if (![0, 2, 8].includes(encoding)) return null;
      let at = 0;
      let levels = null;
      if (optional) {
        const length = (await page.upTo(4)).readUInt32LE(0);
        levels = hybrid(await page.upTo(4 + length), 4, 1, count, length);
        at = 4 + length;
      }
      // the place of each wanted row among the values that are not null
      const places = [];
      let values = 0;
      for (let row = pages[i].first, k = 0; k < mine.length; row++) {
        const present = !levels || levels[row - pages[i].first] === 1;
        if (row === mine[k]) { places.push([row, present ? values : null]); k++; }
        if (present) values++;
      }
      for (const [row, place] of places) if (place === null) out.set(row, null);
      const present = places.filter(([, place]) => place !== null);
      if (!present.length) continue;
      if (encoding === 0) {
        const found = await plainValues(page, at, present.map(([, place]) => place));
        for (const [row, place] of present) out.set(row, found.get(place));
      } else {
        const body = await page.upTo(h.field_2);
        const total = levels ? levels.filter((l) => l === 1).length : count;
        const places2 = hybrid(body, at + 1, body[at], total, body.length - at - 1);
        for (const [row, place] of present) fromDictionary.push([row, places2[place]]);
      }
    } finally {
      page.close();
    }
  }
  if (fromDictionary.length) {
    const offset = Number(md.dictionary_page_offset || md.data_page_offset);
    const page = pageStream(file, { offset, size: pages[0].offset - offset, codec, keep: keepFile(offset) });
    try {
      const h = await page.header();
      if (h.field_1 !== 2 || !h.field_7) return null;
      const found = await plainValues(page, 0, fromDictionary.map(([, place]) => place));
      for (const [row, place] of fromDictionary) out.set(row, found.get(place));
    } finally {
      page.close();
    }
  }
  return out;
}

// One system's file, open for reading. Row numbers count from the start of the file. Throws with a reason. With `keep`, a folder, the
// dictionary pages that were read are kept there, so that another search of the day does not download them again.
export async function openJobFile(host, { fetch = globalThis.fetch, footerFetch = FOOTER_FETCH, keep = null } = {}) {
  if (!SYSTEM.test(host)) throw new Error(`not a system name: ${host}`);
  const { parquetMetadataAsync, parquetReadObjects } = await import('./vendor/hyparquet/index.js');
  const stats = { bytes: 0, requests: 0 };
  const file = await remoteFile(`${INDEX_BASE}/${host}/jobs.parquet`, fetch, stats);
  const metadata = await parquetMetadataAsync(file, { initialFetchSize: footerFetch });
  const schema = new Map((metadata.schema || []).map((s) => [s.name, s]));
  let start = 0;
  const groups = metadata.row_groups.map((g) => { const rows = Number(g.num_rows); const out = { start, rows, chunks: g.columns }; start += rows; return out; });
  const whole = compressors();
  const read = (columns, rowStart, rowEnd) => parquetReadObjects({ file, metadata, columns, rowStart, rowEnd, useOffsetIndex: true, compressors: whole });
  // a file name that changes with the file, so a kept page is never read for another version of it
  const tag = createHash('sha256').update(String(file.etag || file.byteLength)).digest('hex').slice(0, 16);
  return {
    etag: file.etag,
    stats,
    groups: groups.map(({ start: s, rows }) => ({ start: s, rows })),
    missing: (columns) => columns.filter((c) => !schema.has(c)),
    // every row of one row group, the columns asked for
    readGroup: (i, columns) => read(columns, groups[i].start, groups[i].start + groups[i].rows),
    // Map of row number to {column: value} for the rows given (ascending).
    async readRows(numbers, columns) {
      const out = new Map(numbers.map((n) => [n, {}]));
      for (const column of columns.filter((c) => schema.has(c))) {
        for (const group of groups) {
          const mine = numbers.filter((n) => n >= group.start && n < group.start + group.rows);
          if (!mine.length) continue;
          const chunk = group.chunks.find((c) => c.meta_data.path_in_schema[0] === column);
          // a column that the file says is all empty here costs no request
          if (Number(chunk.meta_data.statistics?.null_count) === group.rows) { for (const n of mine) out.get(n)[column] = null; continue; }
          const keepFile = (offset) => (keep && file.etag ? path.join(keep, `${host}-${tag}-${offset}`) : null);
          const got = await readValues(file, group, chunk, schema.get(column).repetition_type === 'OPTIONAL', mine.map((n) => n - group.start), keepFile);
          const whole = got ? null : await read([column], mine[0], mine[mine.length - 1] + 1);
          for (const n of mine) out.get(n)[column] = got ? got.get(n - group.start) : whole[n - mine[0]][column];
        }
      }
      return out;
    },
  };
}
