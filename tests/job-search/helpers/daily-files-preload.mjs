// Loaded in a child process with `--import`: the daily files come from the fixtures, and every other request finds nothing.
import { world } from './daily-files.mjs';

const files = world({ codec: 'zstd' });
globalThis.fetch = async (url, opts) => (String(url).startsWith('https://storage.stapply.ai/') ? files(url, opts) : { ok: false, status: 404, headers: { get: () => null }, text: async () => '', json: async () => ({}) });
