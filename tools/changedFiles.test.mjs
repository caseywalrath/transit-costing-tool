import { describe, expect, it } from 'vitest';
import { filesOutsideList, globToRegExp, parseListFile, parsePorcelain } from './changedFiles.mjs';

describe('globToRegExp', () => {
  it('keeps * and ? inside one folder and lets ** cross folders', () => {
    expect(globToRegExp('tests/ui/*.spec.ts').test('tests/ui/list-sort.spec.ts')).toBe(true);
    expect(globToRegExp('tests/ui/*.spec.ts').test('tests/ui/sub/list-sort.spec.ts')).toBe(false);
    expect(globToRegExp('src/**/*.test.ts').test('src/costing.test.ts')).toBe(true);
    expect(globToRegExp('src/**/*.test.ts').test('src/domain/gtfs/feed.test.ts')).toBe(true);
    expect(globToRegExp('docs/**').test('docs/decisions/0094-agent-guards.md')).toBe(true);
    expect(globToRegExp('src/ui/App.tsx').test('src/ui/App.tsx')).toBe(true);
    expect(globToRegExp('src/ui/App.tsx').test('src/ui/AppXtsx')).toBe(false);
    expect(globToRegExp('src/ui/?.ts').test('src/ui/a.ts')).toBe(true);
  });
});

describe('parsePorcelain', () => {
  it('reads modified, added, untracked and both sides of renamed files', () => {
    const output = [' M src/ui/App.tsx', 'A  src/new.ts', '?? tools/x.mjs', 'R  src/renamed.ts', 'src/original.ts', ''].join('\0');
    expect(parsePorcelain(output)).toEqual(['src/ui/App.tsx', 'src/new.ts', 'tools/x.mjs', 'src/renamed.ts', 'src/original.ts']);
  });

  it('keeps paths with spaces whole', () => {
    expect(parsePorcelain(' M docs/a file.md\0')).toEqual(['docs/a file.md']);
  });
});

describe('parseListFile and filesOutsideList', () => {
  it('skips comments and blank lines, and lists each file outside the patterns once, sorted', () => {
    const patterns = parseListFile('# DR3 files\nsrc/ui/listSort.ts\n\n./tests/ui/*.spec.ts\n');
    expect(patterns).toEqual(['src/ui/listSort.ts', './tests/ui/*.spec.ts']);
    expect(filesOutsideList(['src/ui/listSort.ts', 'tests/ui/list-sort.spec.ts', 'src/ui/App.tsx', 'docs/x.md', 'src/ui/App.tsx'], patterns)).toEqual(['docs/x.md', 'src/ui/App.tsx']);
  });
});
