// Loaded in a child process with `--import`: the daily files come from the fixtures, and every other request finds nothing.
import { world } from './daily-files.mjs';

const files = world({ codec: 'zstd', ...(process.env.DAILY_FILES ? { versions: JSON.parse(process.env.DAILY_FILES) } : {}) }); // DAILY_FILES: the systems of the list, each with its version
globalThis.fetch = async (url, opts) => (String(url).startsWith('https://storage.stapply.ai/') ? files(url, opts) : { ok: false, status: 404, headers: { get: () => null }, text: async () => '', json: async () => ({}) });
