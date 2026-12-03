// Decision 0094 item 1: the destructive-command rule of AGENTS.md ("Do not run destructive Git or filesystem commands without
// explicit authorization") as a check. `bash-guard.mjs` runs this before every Bash tool call of Claude Code (PreToolUse hook in
// `.claude/settings.json`), for the main agent and every sub-agent, in every permission mode.
//
// The check reads a command the way a shell splits it: quoted text is one word, heredoc bodies and comments are not commands,
// and the commands inside `$(...)`, backticks, `bash -c '...'` and `eval` are checked too. A commit message that only mentions
// `git reset --hard` is therefore not refused, and `echo "$(git reset --hard)"` is.
//
// Decisions:
// - deny: the command is refused. The reason tells the agent to ask the user to run it.
// - ask: Claude Code asks the user to approve this one call (the approval is the explicit authorization).
// - allow: the guard has no objection; the normal permission rules still apply.
//
// A second set of rules (below `checkFind`) refuses shell commands that write repository files: redirection, `sed -i`, `perl -i`,
// `tee`, `cp` into the repository, and similar.
import { posix } from 'node:path';

/** Git branches no agent pushes to. */
export const PROTECTED_BRANCHES = ['main', 'master'];

/** Folders a recursive `rm` may remove without asking: build and test output, and temporary folders. */
const DISPOSABLE_PATHS = [/^(\.\/)?(dist|coverage|test-results|playwright-report|blob-report)(\/.*)?$/, /^(\.\/)?node_modules\/\.(vite|vitest|cache)(\/.*)?$/, /^\/tmp\/.+/];

/** Paths a recursive `rm` never removes. */
const PROTECTED_PATHS = /^(\/|~|\$HOME|\.|\.\.|\*|\.\/\*|(\.\/)?(\.git|\.claude)(\/.*)?|(\.\/)?(src|docs|tests|tools|public)|\/home(\/[^/]+)?|\/root)$/;

/**
 * Options for one check.
 * - projectDir: the repository folder; a recursive `rm` of it, or of a folder that holds it, is refused.
 * - currentBranch(): the checked-out branch, read only for a `git push` that names no target branch.
 * - cwd: the folder the command starts in (default: projectDir); relative write targets resolve against it.
 */
const DEFAULT_OPTIONS = { projectDir: undefined, cwd: undefined, currentBranch: () => undefined };

const WRAPPERS = new Set(['sudo', 'env', 'nohup', 'time', 'command', 'exec', 'nice', 'stdbuf']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);

/**
 * Splits shell text into simple commands, each a list of words with quotes removed. Operators (`;`, `&`, `|`, `(`, `)`, newline)
 * end a command. Heredoc bodies and comments are dropped. Commands inside `$(...)` and backticks are returned as commands of their own.
 */
export function splitCommands(text) {
  return parse(text, 0, false).commands;
}

/** The files a command's output redirections (`>`, `>>`, `>|`, `&>`) write to, kept apart from its words. */
const REDIRECTS = new WeakMap();
export const redirectTargets = (command) => REDIRECTS.get(command) ?? [];

function parse(text, start, nested) {
  const commands = [];
  let words = [];
  let word = null;
  let redirects = [];
  /** Set after `>` (the next word is a file) or `>&` (the next word is a file unless it is a descriptor such as `2` or `-`). */
  let pending = null;
  const heredocs = [];
  const endWord = () => {
    if (word === null) return;
    if (pending === null) words.push(word);
    else if (!(pending === 'dup' && /^(\d+|-)$/.test(word))) redirects.push(word);
    pending = null;
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length || redirects.length) { commands.push(words); if (redirects.length) REDIRECTS.set(words, redirects); }
    words = [];
    redirects = [];
    pending = null;
  };
  const append = (value) => { word = (word ?? '') + value; };
  const substitution = (from) => {
    const inner = parse(text, from, true);
    commands.push(...inner.commands);
    return inner.end;
  };
  const backticks = (from) => {
    let end = from;
    while (end < text.length && text[end] !== '`') end += text[end] === '\\' ? 2 : 1;
    commands.push(...parse(text.slice(from, end), 0, false).commands);
    return end + 1;
  };
  let i = start;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      if (text[i + 1] !== '\n') append(text[i + 1] ?? '');
      i += 2;
    } else if (c === "'") {
      const close = text.indexOf("'", i + 1);
      const end = close === -1 ? text.length : close;
      append(text.slice(i + 1, end));
      i = end + 1;
    } else if (c === '"') {
      append('');
      i += 1;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') { append(text[i + 1] ?? ''); i += 2; }
        else if (text[i] === '$' && text[i + 1] === '(') { append('$()'); i = substitution(i + 2); }
        else if (text[i] === '`') { append('``'); i = backticks(i + 1); }
        else { append(text[i]); i += 1; }
      }
      i += 1;
    } else if (c === '$' && text[i + 1] === '(') {
      append('$()');
      i = substitution(i + 2);
    } else if (c === '`') {
      append('``');
      i = backticks(i + 1);
    } else if (c === ')' && nested) {
      endCommand();
      return { commands, end: i + 1 };
    } else if (c === '#' && word === null) {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (c === '\n') {
      endCommand();
      i += 1;
      for (const heredoc of heredocs.splice(0)) i = skipHeredoc(text, i, heredoc);
    } else if (c === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
      endWord();
      i += 2;
      const strip = text[i] === '-';
      if (strip) i += 1;
      while (text[i] === ' ' || text[i] === '\t') i += 1;
      let delimiter = '';
      while (i < text.length && !/[\s;&|<>()]/.test(text[i])) {
        if (text[i] === "'" || text[i] === '"') { const quote = text[i]; const close = text.indexOf(quote, i + 1); delimiter += text.slice(i + 1, close === -1 ? text.length : close); i = close === -1 ? text.length : close + 1; }
        else { delimiter += text[i] === '\\' ? text[i + 1] ?? '' : text[i]; i += text[i] === '\\' ? 2 : 1; }
      }
      heredocs.push({ delimiter, strip });
    } else if (c === '>') {
      // A word of digits right before `>` is a file descriptor (`2>`), not an argument.
      if (word !== null && /^\d+$/.test(word)) word = null;
      else endWord();
      i += 1;
      if (text[i] === '>' || text[i] === '|') i += 1;
      if (text[i] === '&') { i += 1; pending = 'dup'; } else pending = 'file';
    } else if (';&|()'.includes(c)) {
      endCommand();
      i += 1;
    } else if (/\s/.test(c)) {
      endWord();
      i += 1;
    } else {
      append(c);
      i += 1;
    }
  }
  endCommand();
  return { commands, end: i };
}

function skipHeredoc(text, from, { delimiter, strip }) {
  let i = from;
  while (i < text.length) {
    const lineEnd = text.indexOf('\n', i);
    const end = lineEnd === -1 ? text.length : lineEnd;
    const line = text.slice(i, end);
    i = end + 1;
    if ((strip ? line.replace(/^\t+/, '') : line).trim() === delimiter) return i;
  }
  return text.length;
}

const verdict = (decision, reason) => ({ decision, reason });
const ALLOW = verdict('allow', '');
const RANK = { allow: 0, ask: 1, deny: 2 };
const stronger = (left, right) => (RANK[right.decision] > RANK[left.decision] ? right : left);

/** True when a word is a short-option cluster (`-fd`) that contains the letter. */
const shortFlag = (word, letter) => /^-[A-Za-z]+$/.test(word) && word.includes(letter);

function checkGit(args, options) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(args[i]) ? 2 : 1;
  const sub = args[i];
  const rest = args.slice(i + 1);
  const has = (...flags) => rest.some((word) => flags.includes(word));
  const deny = (what) => verdict('deny', `${what} can destroy work that is not committed or not pushed. AGENTS.md requires the user's explicit authorization: stop and ask the user to run it themselves.`);
  switch (sub) {
    case 'reset':
      return has('--hard', '--merge', '--keep') ? deny('`git reset --hard`') : ALLOW;
    case 'clean':
      return has('-n', '--dry-run') || rest.some((word) => shortFlag(word, 'n')) ? ALLOW : deny('`git clean`');
    case 'checkout': {
      if (has('-f', '--force')) return deny('`git checkout --force`');
      const separator = rest.indexOf('--');
      if (separator !== -1 && separator < rest.length - 1) return deny('`git checkout -- <path>`');
      if (rest.some((word) => word === '.' || word === '*' || word === ':/')) return deny('`git checkout .`');
      return ALLOW;
    }
    case 'restore': {
      const staged = rest.some((word) => word === '--staged' || shortFlag(word, 'S'));
      const worktree = rest.some((word) => word === '--worktree' || shortFlag(word, 'W'));
      return staged && !worktree ? ALLOW : deny('`git restore` of the working tree');
    }
    case 'switch':
      return has('-f', '--force', '--discard-changes') ? deny('`git switch --discard-changes`') : ALLOW;
    case 'stash':
      return rest[0] === 'drop' || rest[0] === 'clear' ? deny(`\`git stash ${rest[0]}\``) : ALLOW;
    case 'branch': {
      const forceDelete = has('-D') || rest.some((word) => shortFlag(word, 'D')) || ((has('-d', '--delete') || rest.some((word) => shortFlag(word, 'd'))) && (has('-f', '--force') || rest.some((word) => shortFlag(word, 'f'))));
      return forceDelete ? deny('`git branch -D`') : ALLOW;
    }
    case 'push': {
      if (has('--mirror', '--all', '--delete', '--prune') || rest.some((word) => shortFlag(word, 'd'))) return deny('A `git push` that deletes remote branches');
      if (has('--force') || rest.some((word) => shortFlag(word, 'f'))) return deny('`git push --force`');
      const refspecs = rest.filter((word) => !word.startsWith('-')).slice(1);
      if (refspecs.some((spec) => spec.startsWith('+'))) return deny('A forced refspec (`+branch`)');
      if (refspecs.some((spec) => spec.startsWith(':'))) return deny('A `git push` that deletes a remote branch');
      const target = (spec) => spec.split(':').pop().replace(/^refs\/heads\//, '');
      // `git push` and `git push origin HEAD` push the checked-out branch.
      const named = refspecs.filter((spec) => spec !== 'HEAD').map(target);
      const targets = named.length ? named : [options.currentBranch()];
      const protectedTarget = targets.find((name) => PROTECTED_BRANCHES.includes(name));
      if (protectedTarget) return verdict('deny', `Pushing to \`${protectedTarget}\` is refused. Push only to the session's working branch; the user merges into ${protectedTarget}.`);
      if (rest.some((word) => word.startsWith('--force-with-lease') || word === '--force-if-includes')) return verdict('ask', '`git push --force-with-lease` rewrites the remote branch. The user approves each one.');
      return ALLOW;
    }
    case 'reflog':
      return rest[0] === 'expire' || rest[0] === 'delete' ? deny(`\`git reflog ${rest[0]}\``) : ALLOW;
    case 'update-ref':
      return has('-d') ? deny('`git update-ref -d`') : ALLOW;
    case 'filter-branch':
    case 'filter-repo':
      return deny(`\`git ${sub}\``);
    default:
      return ALLOW;
  }
}

function checkRm(args, options) {
  const flags = args.filter((word) => word.startsWith('-') && word !== '-' && word !== '--');
  const recursive = flags.some((word) => word === '--recursive' || shortFlag(word, 'r') || shortFlag(word, 'R'));
  if (!recursive) return ALLOW;
  const targets = args.filter((word) => !word.startsWith('-'));
  const normalized = targets.map((target) => target.replace(/\/+$/, '') || '/');
  const project = options.projectDir?.replace(/\/+$/, '');
  const holdsProject = (target) => project !== undefined && target.startsWith('/') && (project === target || project.startsWith(`${target}/`));
  if (normalized.some((target) => PROTECTED_PATHS.test(target) || holdsProject(target))) return verdict('deny', `\`rm -r ${targets.join(' ')}\` would remove the repository, its history, or a top-level folder. Stop and ask the user.`);
  if (targets.length && normalized.every((target) => !target.includes('..') && !target.includes('$') && !target.includes('``') && DISPOSABLE_PATHS.some((pattern) => pattern.test(target)))) return ALLOW;
  return verdict('ask', `A recursive \`rm\` of ${targets.length ? targets.join(' ') : 'paths read from input'} is outside the build, test-output and temporary folders. The user approves it.`);
}

function checkFind(args) {
  return args.includes('-delete') || args.some((word, index) => word === '-exec' && /^(rm|unlink|shred)$/.test(args[index + 1] ?? ''))
    ? verdict('ask', '`find` that deletes files. The user approves it.')
    : ALLOW;
}

// Decision 0094 item 7: shell writes to repository files. AGENTS.md: "Use the agent's file-edit tool ... for source and documentation
// edits. Do not use shell redirection or bulk `sed` on source files." Every file inside the project counts, except build and test
// output, dependencies and Git's own folder. Files outside the project (the scratchpad, `/tmp`) are free.

/** Project folders a shell command may write: build and test output, dependencies, Git's own folder. */
const WRITABLE_IN_PROJECT = /^(dist|coverage|test-results|playwright-report|blob-report|node_modules|\.pnpm-store|\.git)(\/|$)/;

/** Where a write lands: `repository` (refused), `unknown` (asked: a variable, a glob, or no project folder known), or `free`. */
export function writeTarget(target, options) {
  if (/[$`*?]/.test(target)) return 'unknown';
  if (target.startsWith('/dev/')) return 'free';
  const project = options.projectDir?.replace(/\/+$/, '');
  if (!project) return 'unknown';
  const absolute = posix.resolve(options.cwd ?? project, target.replace(/^~(?=\/|$)/, process.env.HOME ?? '/root'));
  const relative = posix.relative(project, absolute);
  if (relative === '..' || relative.startsWith('../') || posix.isAbsolute(relative)) return 'free';
  return WRITABLE_IN_PROJECT.test(relative) ? 'free' : 'repository';
}

function checkWriteTargets(targets, how, options) {
  const placed = targets.map((target) => [target, writeTarget(target, options)]);
  const repository = placed.find(([, place]) => place === 'repository');
  if (repository) return verdict('deny', `${how} writes \`${repository[0]}\`, a repository file. AGENTS.md: change source and documentation files with the Edit or Write tool, so every change is a reviewable edit. Use Edit or Write; if they cannot make the change, stop and ask the user.`);
  const unknown = placed.find(([, place]) => place === 'unknown');
  if (unknown) return verdict('ask', `${how} writes \`${unknown[0]}\`, which the guard cannot place. The user approves it when it is not a repository file.`);
  return ALLOW;
}

/**
 * The file arguments of a command whose first positional argument is a program text (sed, perl, awk), unless the program
 * came with an option (`-e`, `-f`). `valued` lists the options that take the next word as their value.
 */
function fileOperands(args, programOptions, valued) {
  const files = [];
  let programGiven = false;
  for (let j = 0; j < args.length; j += 1) {
    const word = args[j];
    if (programOptions.includes(word)) { programGiven = true; j += 1; }
    else if (programOptions.some((option) => option.startsWith('--') && word.startsWith(`${option}=`))) programGiven = true;
    else if (/^-[A-Za-z]*e$/.test(word) && programOptions.includes('-e')) { programGiven = true; j += 1; }
    else if (valued.includes(word)) j += 1;
    else if (!word.startsWith('-') || word === '-') files.push(word);
  }
  return programGiven ? files : files.slice(1);
}

const inPlaceCluster = (word) => /^-(?!-)[A-Za-z]*i/.test(word);
const INTERPRETERS = new Set(['python', 'python3', 'node', 'perl', 'ruby', 'deno', 'bun']);
const WRITE_CALL = /\bopen\s*\([^)]*,\s*['"][^'"]*[wax+]|\.write_(text|bytes)\s*\(|\b(writeFile|appendFile|copyFile|rename|unlink|rm)(Sync)?\s*\(|\bcreateWriteStream\s*\(|\bshutil\.(copy\w*|move)\s*\(|\bos\.(replace|rename|remove|unlink)\s*\(|\bFile\.write\s*\(|\bopen\s*\(\s*my\s+\$\w+\s*,\s*['"][>+]/;
const REPOSITORY_MENTION = /(^|[\s'"(=,:])(\.\/)?(src|tests|docs|tools|public|\.claude|\.github)\/|['"](\.\/)?([\w-]+\.md|package\.json|tsconfig[\w.]*\.json|[\w]+\.config\.ts|pnpm-lock\.yaml)['"]/m;

function checkFileWrites(name, args, options) {
  switch (name) {
    case 'sed':
      return args.some((word) => word === '--in-place' || word.startsWith('--in-place=') || inPlaceCluster(word))
        ? checkWriteTargets(fileOperands(args, ['-e', '-f', '--expression', '--file'], ['-l', '--line-length']), '`sed -i`', options)
        : ALLOW;
    case 'perl':
      if (args.some(inPlaceCluster)) return checkWriteTargets(fileOperands(args, ['-e', '-E'], ['-I', '-M', '-m']), '`perl -i`', options);
      break;
    case 'awk':
    case 'gawk':
      return args.some((word, index) => (word === '-i' && args[index + 1] === 'inplace') || word === '--include=inplace')
        ? checkWriteTargets(fileOperands(args.filter((word, index) => !(word === 'inplace' && args[index - 1] === '-i') && word !== '-i'), ['-f', '--file'], ['-v', '-F']), '`awk -i inplace`', options)
        : ALLOW;
    case 'tee':
      return checkWriteTargets(args.filter((word) => !word.startsWith('-')), '`tee`', options);
    case 'dd':
      return checkWriteTargets(args.filter((word) => word.startsWith('of=')).map((word) => word.slice(3)), '`dd`', options);
    case 'truncate':
      return checkWriteTargets(args.filter((word, index) => !word.startsWith('-') && !['-s', '--size', '-r', '--reference'].includes(args[index - 1])), '`truncate`', options);
    case 'patch':
      return checkWriteTargets(['.'], '`patch`', options);
    case 'cp':
    case 'install':
    case 'mv': {
      const valued = ['-t', '--target-directory', '-S', '--suffix', '-m', '--mode', '-o', '--owner', '-g', '--group'];
      const operands = args.filter((word, index) => !word.startsWith('-') && !valued.includes(args[index - 1]));
      const targetIndex = args.findIndex((word) => word === '-t' || word === '--target-directory');
      const inline = args.find((word) => word.startsWith('--target-directory='));
      const destination = targetIndex !== -1 ? args[targetIndex + 1] : inline ? inline.split('=')[1] : operands.pop();
      if (destination === undefined) return ALLOW;
      // A move inside the repository is a rename and changes no content; a move from outside brings content in.
      if (name === 'mv' && operands.length && operands.every((source) => writeTarget(source, options) === 'repository')) return ALLOW;
      return checkWriteTargets([destination], `\`${name}\``, options);
    }
    default:
      break;
  }
  if (INTERPRETERS.has(name) && WRITE_CALL.test(options.raw ?? '') && (REPOSITORY_MENTION.test(options.raw ?? '') || (options.projectDir && (options.raw ?? '').includes(options.projectDir)))) {
    return verdict('ask', `A \`${name}\` script that writes files and names repository paths. AGENTS.md: change repository files with the Edit or Write tool. The user approves the script only if it writes outside the repository.`);
  }
  return ALLOW;
}

function checkWords(words, depth, options) {
  let i = 0;
  while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || WRAPPERS.has(words[i]) || (i > 0 && WRAPPERS.has(words[i - 1]) && words[i].startsWith('-')))) i += 1;
  let name = (words[i] ?? '').split('/').pop();
  if (name === 'xargs' || name === 'timeout') {
    i += 1;
    while (i < words.length && (words[i].startsWith('-') || /^\d+[smhd]?$/.test(words[i]))) i += 1;
    name = (words[i] ?? '').split('/').pop();
  }
  const args = words.slice(i + 1);
  if (SHELLS.has(name)) {
    const flag = args.findIndex((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word));
    return flag !== -1 && args[flag + 1] !== undefined ? nestedCheck(args[flag + 1], depth + 1, options) : ALLOW;
  }
  if (name === 'eval') return nestedCheck(args.join(' '), depth + 1, options);
  if (name === 'git') return checkGit(args, options);
  if (name === 'rm') return checkRm(args, options);
  if (name === 'find') return checkFind(args);
  return checkFileWrites(name, args, options);
}

function nestedCheck(command, depth, options) {
  if (depth > 4) return verdict('ask', 'The command nests shells too deeply for the guard to read. The user approves it.');
  let cwd = options.cwd ?? options.projectDir;
  let result = ALLOW;
  for (const words of splitCommands(command)) {
    const local = { ...options, cwd, raw: command };
    result = stronger(result, checkWords(words, depth, local));
    result = stronger(result, checkWriteTargets(redirectTargets(words), 'Output redirection (`>`)', local));
    // Later relative paths resolve against the folder a `cd` moved to.
    if (words[0] === 'cd') cwd = words[1] === undefined ? process.env.HOME : /[$`]/.test(words[1]) ? undefined : posix.resolve(cwd ?? '/', words[1].replace(/^~(?=\/|$)/, process.env.HOME ?? '/root'));
  }
  return result;
}

/** The guard's verdict on one Bash tool command: `{ decision: 'allow' | 'ask' | 'deny', reason }`. */
export function checkCommand(command, options = {}) {
  return nestedCheck(command, 0, { ...DEFAULT_OPTIONS, ...options });
}
