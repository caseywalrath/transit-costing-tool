import { describe, expect, it } from 'vitest';
import { checkCommand, splitCommands } from './bashGuard.mjs';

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
