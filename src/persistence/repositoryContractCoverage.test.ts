/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { DexieRouteDefinitionRepository } from './dexieRepository';

// Decision 0094 item 4. `codex.md` says: "Add each new repository method" to `repositoryContract.test.ts`, which runs every test
// against the in-memory and the Dexie repository. This test turns that sentence into a check: every public method of the Dexie
// repository must be called in the contract file. Private methods are internal and are not part of the contract.
const sources = import.meta.glob<string>(['./repositoryContract.test.ts', './dexieRepository.ts'], { query: '?raw', import: 'default', eager: true });
const contractSource = sources['./repositoryContract.test.ts'];
const repositorySource = sources['./dexieRepository.ts'];

/** The names a class source declares as `private` members. */
export function privateMemberNames(source: string): Set<string> {
  return new Set([...source.matchAll(/\bprivate\s+(?:async\s+)?(?:readonly\s+)?([A-Za-z_$][\w$]*)/g)].map((match) => match[1]));
}

/** True when the source calls the method as a member, for example `repository.saveProject(`. */
export function callsMethod(source: string, name: string): boolean {
  return new RegExp(`\\.${name}\\s*\\(`).test(source);
}

describe('repository contract coverage', () => {
  it('calls every public method of the Dexie repository in the contract file', () => {
    const hidden = privateMemberNames(repositorySource);
    const methods = Object.getOwnPropertyNames(DexieRouteDefinitionRepository.prototype).filter((name) => name !== 'constructor' && !hidden.has(name));
    expect(methods.length).toBeGreaterThan(40);
    expect(methods.filter((name) => !callsMethod(contractSource, name))).toEqual([]);
  });

  it('reads private members and method calls the way the check needs', () => {
    expect([...privateMemberNames('  private scenarioRecordTables() {}\n  private async load() {}\n  async save() {}')]).toEqual(['scenarioRecordTables', 'load']);
    expect(callsMethod('await repository.saveProject(project);', 'saveProject')).toBe(true);
    expect(callsMethod('await repository.saveProjectSnapshot(snapshot);', 'saveProject')).toBe(false);
    expect(callsMethod('// saveProject is covered', 'saveProject')).toBe(false);
  });
});
