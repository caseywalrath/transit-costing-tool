import { describe, expect, it } from 'vitest';
import { checkCommand, redirectTargets, splitCommands, writeTarget } from './bashGuard.mjs';

const decide = (command, options) => checkCommand(command, { projectDir: '/home/user/transit-costing-tool', currentBranch: () => 'claude/work', ...options }).decision;

describe('splitCommands', () => {
  it('splits on operators, keeps quoted text as one word, and drops comments', () => {
    expect(splitCommands(`cd src && git status; echo "a b" 'c d' # git reset --hard\nls | wc -l`)).toEqual([['cd', 'src'], ['git', 'status'], ['echo', 'a b', 'c d'], ['ls'], ['wc', '-l']]);
  });

  it('drops heredoc bodies and returns the commands inside $(...) and backticks', () => {
    const commit = `git commit -m "$(cat <<'EOF'\nFix the guard (git reset --hard is mentioned here)\n\nVerified: tests\nEOF\n)"`;
    expect(splitCommands(commit)).toEqual([['cat'], ['git', 'commit', '-m', '$()']]);
    expect(splitCommands('echo `git stash drop`')).toEqual([['git', 'stash', 'drop'], ['echo', '``']]);
  });
});

describe('checkCommand', () => {
  it.each([
    'git reset --hard',
    'git reset --hard origin/main',
    'cd /home/user/transit-costing-tool && git reset --hard HEAD~1',
    'git -C /home/user/transit-costing-tool reset --hard',
    'git clean -fd',
    'git clean -f -x',
    'git checkout -- src/ui/App.tsx',
    'git checkout .',
    'git checkout -f main',
    'git restore src/ui/App.tsx',
    'git restore --staged --worktree src/ui/App.tsx',
    'git switch --discard-changes main',
    'git stash drop',
    'git stash clear',
    'git branch -D old',
    'git branch --delete --force old',
    'git push --force origin claude/work',
    'git push -f',
    'git push origin claude/work --force',
    'git push -uf origin claude/work',
    'git push origin +claude/work',
    'git push origin main',
    'git push origin HEAD:main',
    'git push origin HEAD:refs/heads/master',
    'git push origin --delete claude/work',
    'git push origin :claude/work',
    'git reflog expire --expire=now --all',
    'git filter-branch --tree-filter x',
    'rm -rf /',
    'rm -rf ~',
    'rm -rf .',
    'rm -rf ./',
    'rm -rf .git',
    'rm -r src',
    'rm -rf docs/',
    'rm -rf /home/user/transit-costing-tool',
    'rm -rf /home/user',
    'sudo rm -rf /',
    'bash -c "git reset --hard"',
    "sh -lc 'git stash clear'",
    'eval git reset --hard',
    'echo "$(git reset --hard)"',
    'echo `git clean -fdx`',
    'FOO=1 env git reset --hard',
    '/usr/bin/git reset --hard',
  ])('denies %s', (command) => {
    expect(decide(command)).toBe('deny');
  });

  it('denies a push with no target branch while main is checked out, and allows it on a working branch', () => {
    expect(decide('git push', { currentBranch: () => 'main' })).toBe('deny');
    expect(decide('git push origin HEAD', { currentBranch: () => 'main' })).toBe('deny');
    expect(decide('git push -u origin HEAD', { currentBranch: () => 'claude/work' })).toBe('allow');
  });

  it.each([
    'git push --force-with-lease origin claude/work',
    'rm -rf src/ui/old',
    'rm -r somewhere',
    'xargs rm -rf',
    'find . -name "*.orig" -delete',
    'find . -name x -exec rm {} +',
  ])('asks the user about %s', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it.each([
    'git status',
    'git diff --stat',
    'git log --oneline -5',
    'git add src/ui/App.tsx',
    'git commit -m "Never run git reset --hard or rm -rf /"',
    `git commit -m "$(cat <<'EOF'\nDo not git push --force to main.\nEOF\n)"`,
    'git push -u origin claude/work',
    'git fetch origin claude/work && git merge --no-edit FETCH_HEAD',
    'git checkout -B claude/work',
    'git checkout claude/work',
    'git restore --staged src/ui/App.tsx',
    'git stash',
    'git stash pop',
    'git clean -n',
    'git branch -d merged-branch',
    'git reset HEAD src/ui/App.tsx',
    'rm -rf test-results playwright-report',
    'rm -rf dist/',
    'rm -rf node_modules/.vite',
    'rm -rf /tmp/claude-0/scratch/run',
    'rm src/ui/old.ts',
    'rm -f tests/ui/old.spec.ts',
    'pnpm exec vitest run src/layerImports.test.ts',
    'grep -rn "git reset --hard" docs',
    'echo "rm -rf /"',
  ])('allows %s', (command) => {
    expect(decide(command)).toBe('allow');
  });

  it('gives a reason that tells the agent to stop and ask the user', () => {
    expect(checkCommand('git reset --hard').reason).toMatch(/ask the user/);
  });
});

describe('redirectTargets', () => {
  it('keeps output files apart from the words and ignores descriptor duplication', () => {
    const [echo, , cat] = splitCommands('echo a>out.txt 2>&1; ls 2>/dev/null; cat <<EOF >> notes.md\nbody > here\nEOF\n');
    expect(echo).toEqual(['echo', 'a']);
    expect(redirectTargets(echo)).toEqual(['out.txt']);
    expect(redirectTargets(cat)).toEqual(['notes.md']);
    expect(redirectTargets(splitCommands('echo ">" x')[0])).toEqual([]);
  });
});

describe('shell writes to repository files', () => {
  const project = '/home/user/transit-costing-tool';
  const write = (command, cwd = project) => checkCommand(command, { projectDir: project, cwd, currentBranch: () => 'claude/work' }).decision;

  it.each([
    'echo x > src/ui/App.tsx',
    'printf "%s" x >> docs/decisions/0094-agent-guards.md',
    `cat > tests/ui/new.spec.ts <<'EOF'\nimport x from 'y';\nEOF`,
    'cat <<EOF > AGENTS.md\ntext\nEOF',
    '> codex.md',
    `echo x > ${project}/src/a.ts`,
    'cd src && echo x > ui/a.ts',
    'cd /tmp && echo x > /home/user/transit-costing-tool/package.json',
    "sed -i 's/a/b/' src/ui/App.tsx",
    "sed -i.bak -e 's/a/b/' -e 's/c/d/' src/ui/App.tsx",
    "sed --in-place 's/a/b/' docs/x.md",
    "sed -Ei 's/a/b/' tools/x.mjs",
    "perl -pi -e 's/a/b/' src/ui/App.tsx",
    "awk -i inplace '{print}' src/a.ts",
    'echo x | tee src/a.ts',
    'echo x | tee -a /tmp/log src/a.ts',
    'dd if=/tmp/x of=src/a.ts',
    'truncate -s 0 src/a.ts',
    'patch -p1 < /tmp/fix.diff',
    'cp /tmp/claude/new.ts src/ui/new.ts',
    'mv /tmp/claude/new.ts src/ui/new.ts',
    'cp -t src/ui /tmp/a.ts',
    'bash -c "echo x > src/a.ts"',
  ])('denies %s', (command) => {
    expect(write(command)).toBe('deny');
  });

  it.each([
    `python3 - <<'EOF'\nopen('src/ui/App.tsx', 'w').write(x)\nEOF`,
    `node -e "require('fs').writeFileSync('docs/x.md', s)"`,
    `python3 -c "from pathlib import Path; Path('src/a.ts').write_text(t)"`,
    'echo x > "$OUT"',
    'echo x > build/*.txt',
  ])('asks the user about %s', (command) => {
    expect(write(command)).toBe('ask');
  });

  it.each([
    'pnpm test > /tmp/claude/unit.log 2>&1',
    'pnpm exec playwright test tests/ui/list-sort.spec.ts --trace off > test-results/run.log',
    'echo x > /dev/null',
    "sed -n '1,20p' src/ui/App.tsx",
    "sed 's/a/b/' src/ui/App.tsx > /tmp/out.ts",
    'cat src/ui/App.tsx | tee /tmp/copy.tsx',
    'cp src/ui/App.tsx /tmp/App.tsx',
    'mv src/ui/old.ts src/ui/new.ts',
    'git mv src/ui/old.ts src/ui/new.ts',
    'cd /tmp && echo x > notes.md',
    `python3 - <<'EOF'\nprint(open('src/ui/App.tsx').read())\nEOF`,
    `python3 -c "open('/tmp/out.json', 'w').write(data)"`,
    'node tools/check-changed-files.mjs src/ui/App.tsx',
    `git commit -F - <<'EOF'\nSubject\n\necho x > src/a.ts\nEOF`,
  ])('allows %s', (command) => {
    expect(write(command)).toBe('allow');
  });

  it('places targets: repository, free, or unknown', () => {
    const options = { projectDir: project, cwd: project };
    expect(writeTarget('src/a.ts', options)).toBe('repository');
    expect(writeTarget('./README.md', options)).toBe('repository');
    expect(writeTarget('dist/index.html', options)).toBe('free');
    expect(writeTarget('.git/COMMIT_EDITMSG', options)).toBe('free');
    expect(writeTarget('../other/a.ts', options)).toBe('free');
    expect(writeTarget('/tmp/a', options)).toBe('free');
    expect(writeTarget('$X', options)).toBe('unknown');
    expect(writeTarget('a.ts', { projectDir: undefined })).toBe('unknown');
  });

  it('tells the agent to use the Edit or Write tool', () => {
    expect(checkCommand("sed -i 's/a/b/' src/a.ts", { projectDir: project }).reason).toMatch(/Edit or Write/);
  });
});
