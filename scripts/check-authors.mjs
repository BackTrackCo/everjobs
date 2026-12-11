#!/usr/bin/env node
// Fails when a commit carries a machine address (a session with no git identity).
// Reads one email per line on stdin, e.g. `git log --format='%ae%n%ce' base..head`.
import { pathToFileURL } from 'node:url';

// Returns the reason an address is a machine address, or null when it is fine.
export function badReason(email) {
  if (email === '') return 'empty address';
  const at = email.lastIndexOf('@');
  if (at < 0) return 'no domain';
  const domain = email.slice(at + 1).toLowerCase();
  if (domain === '') return 'no domain';
  if (domain === 'localhost' || domain.endsWith('.localhost')) return 'localhost';
  if (domain.endsWith('.local') || domain.endsWith('.localdomain')) return 'local domain';
  if (!domain.includes('.')) return 'domain has no dot';
  return null;
}

// Returns the addresses (trimmed) that are machine addresses, in input order.
export function badEmails(emails) {
  return emails.map((e) => e.trim()).filter((e) => badReason(e) !== null);
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  // only the final newline ends the input; an empty line in the middle is an empty address
  const body = text.endsWith('\n') ? text.slice(0, -1) : text;
  if (body === '') {
    console.log('check-authors: no commits in the range, nothing to check');
    return 0;
  }
  const emails = body.split('\n');
  const bad = badEmails(emails);
  if (bad.length === 0) {
    console.log(`check-authors: ${emails.length} addresses, none is a machine address`);
    return 0;
  }
  for (const e of bad) console.error(`check-authors: ${e || '(empty line)'} is a machine address (${badReason(e)})`);
  console.error('check-authors: set `git config user.email` to a GitHub noreply address (ID+USER@users.noreply.github.com), then rewrite the commits that carry the bad address');
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
