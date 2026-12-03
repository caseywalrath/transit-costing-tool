#!/usr/bin/env node
// Decision 0094 item 2. Checks that a work package changed only the files its work card lists.
//
//   node tools/check-changed-files.mjs [--base <commit>] [--list <file>] [<pattern> ...]
//
// Changed files are the uncommitted changes (staged, unstaged and untracked) plus, with --base, every file changed in commits
// since <commit>. Patterns are repository paths; `*` matches inside one folder and `**` across folders. --list reads patterns
// from a file, one per line. The command prints every changed file outside the list and exits with 1 when there is one,
// 0 when there is none, and 2 when it was called wrongly.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { filesOutsideList, parseListFile, parsePorcelain } from './changedFiles.mjs';

const usage = 'Usage: node tools/check-changed-files.mjs [--base <commit>] [--list <file>] [<pattern> ...]';
const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function fail(message) {
  process.stderr.write(`${message}\n${usage}\n`);
  process.exit(2);
}

const args = process.argv.slice(2);
const patterns = [];
let base;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--base') base = args[++i] ?? fail('--base needs a commit.');
  else if (args[i] === '--list') patterns.push(...parseListFile(readFileSync(args[++i] ?? fail('--list needs a file.'), 'utf8')));
  else if (args[i] === '--help' || args[i] === '-h') { process.stdout.write(`${usage}\n`); process.exit(0); }
  else if (args[i].startsWith('--')) fail(`Unknown option ${args[i]}.`);
  else patterns.push(args[i]);
}
if (!patterns.length) fail('No file list given.');

const root = git(['rev-parse', '--show-toplevel']).trim();
process.chdir(root);
const changed = parsePorcelain(git(['status', '--porcelain=v1', '-z', '--untracked-files=all']));
if (base) changed.push(...git(['diff', '--name-only', '-z', `${base}...HEAD`]).split('\0').filter(Boolean));

const outside = filesOutsideList(changed, patterns);
const total = new Set(changed).size;
if (outside.length) {
  process.stdout.write(`${outside.length} of ${total} changed files are outside the file list:\n${outside.map((path) => `  ${path}`).join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`All ${total} changed files are in the file list.\n`);
