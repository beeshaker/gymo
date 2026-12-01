#!/usr/bin/env node
// Friend codes for the Gymo AI proxy, stored in the Worker's KV namespace.
//
//   npm run code:add -- Raj        new code for Raj, prints it and an invite link
//   npm run code:list              who has a code
//   npm run code:revoke -- <code>  switch a code off
//
// Set APP_URL to change the invite link's base (default: the GitHub Pages app).

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const APP_URL = (process.env.APP_URL ?? 'https://beeshaker.github.io/gymo/').replace(/\/?$/, '/');
const kv = (...args) => execFileSync('npx', ['wrangler', 'kv', 'key', ...args, '--binding', 'GYMO', '--remote'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

/** "raj-" + 10 random base-36 characters: easy to read out, impossible to guess. */
function newCode(name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'friend';
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789'; // no 0/o, 1/l
  const rand = [...randomBytes(10)].map((b) => alphabet[b % alphabet.length]).join('');
  return `${slug}-${rand}`;
}

const [cmd, arg] = process.argv.slice(2);

if (cmd === 'add' && arg) {
  const code = newCode(arg);
  kv('put', `code:${code}`, arg);
  console.log(`\nFriend code for ${arg}: ${code}`);
  console.log(`Invite link:  ${APP_URL}#ai=${code}`);
  console.log('\niPhone: they add Gymo to the Home Screen first, then type the code in Settings → AI food logging');
  console.log('(a Home Screen app doesn’t share storage with Safari, so the link alone won’t carry over).');
} else if (cmd === 'list') {
  const keys = JSON.parse(kv('list', '--prefix', 'code:'));
  if (!keys.length) console.log('No friend codes yet. Add one with: npm run code:add -- <name>');
  for (const { name } of keys) console.log(`${kv('get', name).trim().padEnd(16)} ${name.slice(5)}`);
} else if (cmd === 'revoke' && arg) {
  kv('delete', `code:${arg.trim().toLowerCase()}`);
  console.log(`Revoked ${arg}. It stops working straight away.`);
} else {
  console.log('Usage: npm run code:add -- <name> | npm run code:list | npm run code:revoke -- <code>');
  process.exit(1);
}
