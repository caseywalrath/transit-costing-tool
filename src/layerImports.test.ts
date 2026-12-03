/// <reference types="vite/client" />
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';

// Decision 0094 item 3. `AGENTS.md` and `architecture_overview.md`: domain calculations stay independent of React and IndexedDB, and
// the layers are domain, application, persistence and UI. `src/ui/importGraph.test.ts` guards the UI. This file guards the other two:
// - `src/domain` imports no React, no Dexie, and nothing from `src/application`, `src/persistence`, `src/ui` or `src/main.tsx`;
// - `src/application` imports no React, no Dexie, and nothing from `src/ui` or `src/main.tsx` (it reaches storage through repository
//   interfaces and the persistence modules, never through Dexie itself).
// Test files are not checked: a test may read a backup through `src/persistence` or open a Dexie database.
const domainSources = import.meta.glob<string>('./domain/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
const applicationSources = import.meta.glob<string>('./application/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });

/** Every module specifier a source imports or re-exports, statically or dynamically. */
export function importSpecifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

/** The `src`-relative module a relative specifier in `file` (a glob key such as `./domain/gtfs/feed.ts`) points at. */
export function resolveInSrc(file: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  return posix.normalize(posix.join(posix.dirname(file), specifier));
}

const isPackage = (names: string[]) => (specifier: string) => names.some((name) => specifier === name || specifier.startsWith(`${name}/`));
const isReactOrDexie = isPackage(['react', 'react-dom', 'dexie']);

/** A check that refuses React, Dexie, and relative imports that resolve into one of the named `src` folders or `src/main.tsx`. */
export function refuses(folders: string[]) {
  return (file: string, specifier: string) => {
    if (isReactOrDexie(specifier)) return true;
    const target = resolveInSrc(file, specifier);
    return target !== undefined && (target === 'main' || target === 'main.tsx' || folders.some((folder) => target === folder || target.startsWith(`${folder}/`)));
  };
}

function offenders(sources: Record<string, string>, forbidden: (file: string, specifier: string) => boolean): string[] {
  return Object.entries(sources)
    .filter(([path]) => !/\.test\.tsx?$/.test(path))
    .flatMap(([path, source]) => importSpecifiers(source).filter((specifier) => forbidden(path, specifier)).map((specifier) => `${path} imports ${specifier}`));
}

describe('src/domain import graph', () => {
  it('imports no React, no Dexie, and nothing from the application, persistence or UI layers', () => {
    expect(Object.keys(domainSources)).toContain('./domain/types.ts');
    expect(offenders(domainSources, refuses(['application', 'persistence', 'ui']))).toEqual([]);
  });
});

describe('src/application import graph', () => {
  it('imports no React, no Dexie, and nothing from the UI', () => {
    expect(Object.keys(applicationSources)).toContain('./application/costingService.ts');
    expect(offenders(applicationSources, refuses(['ui']))).toEqual([]);
  });
});

describe('the import checks', () => {
  it('find static, re-export, side-effect and dynamic imports', () => {
    const source = `import { a } from '../persistence/csv';\nexport { b } from "../ui/App";\nimport '../application/x';\nconst m = await import('dexie');\nimport type { T } from 'react';`;
    expect(importSpecifiers(source)).toEqual(['../persistence/csv', '../ui/App', '../application/x', 'dexie', 'react']);
  });

  it('resolve relative paths and match package names exactly', () => {
    const domain = refuses(['application', 'persistence', 'ui']);
    expect(domain('./domain/gtfs/feed.ts', '../../persistence/backup')).toBe(true);
    expect(domain('./domain/costing.ts', '../ui/App')).toBe(true);
    expect(domain('./domain/costing.ts', '../main')).toBe(true);
    expect(domain('./domain/costing.ts', 'react-dom/client')).toBe(true);
    expect(domain('./domain/costing.ts', 'dexie')).toBe(true);
    expect(domain('./domain/costing.ts', './ui')).toBe(false);
    expect(domain('./domain/costing.ts', './types')).toBe(false);
    expect(domain('./domain/costing.ts', 'reactive')).toBe(false);
    expect(refuses(['ui'])('./application/costingService.ts', '../persistence/csv')).toBe(false);
  });
});
