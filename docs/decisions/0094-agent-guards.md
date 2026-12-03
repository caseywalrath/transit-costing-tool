# Decision 0094: Mechanical Guards for Agent Rules

- Status: Accepted and implemented (2026-12-03)
- Date: 2026-12-03
- Amends: `AGENTS.md` (Change Safety, Work Packages, Verification), `codex.md` (repository contract tests, browser worker count)
- Related: Decision 0093 (its closeout records the rule breaks that led to this decision)

## Context

During the December review fixes (Decision 0093), sub-agents broke rules that `AGENTS.md` states only as text: they wrote files through `sed`, heredocs and Python, one tried to message another session, and two packages needed files outside their work card. The user then asked for an audit of rules that are enforced only by instruction and could be enforced by a check, most dangerous first. The audit ranked nine items:

1. Require a pull request on `main` (GitHub setting; user action).
2. Refuse destructive local commands.
3. Restrict the tools of delegated agents.
4. Check that a package changed only its listed files.
5. Enforce the file-editing rule (no shell writes to source files).
6. Test the import rules of the domain and application layers.
7. Test that every repository method has a contract test.
8. Check commit messages for the `Verified:` lines (optional).
9. Limit the number of parallel browser workers.

The user asked to implement what the agent side can do now. Items 1 (GitHub account) and 8 (optional) are not part of this decision. For item 5 the user then chose a hook over a reworded rule (section 7).

## Decision

### 1. Bash guard (audit item 2)

1. `.claude/settings.json` runs `tools/agent-guard/bash-guard.mjs` before every Bash tool call (PreToolUse hook). Claude Code runs project hooks for the main agent and every sub-agent, in every permission mode.
2. The guard reads the command the way a shell splits it. Quoted text is one word; heredoc bodies and comments are not commands; commands inside `$(...)`, backticks, `bash -c` and `eval` are checked. A commit message that mentions `git reset --hard` passes; `echo "$(git reset --hard)"` does not.
3. **Refused** (the agent is told to ask the user to run the command):
   - `git reset --hard`, `--merge` or `--keep`;
   - `git clean`, except a dry run (`-n`);
   - `git checkout -- <path>`, `git checkout .`, `git checkout -f`;
   - `git restore` of the working tree (`git restore --staged` alone passes);
   - `git switch --discard-changes` or `-f`;
   - `git stash drop`, `git stash clear`;
   - `git branch -D` and `git branch --delete --force`;
   - `git push --force`, `-f`, a `+` refspec, `--delete`, `--mirror`, `--all`, `--prune`, and a `:branch` refspec;
   - a push to `main` or `master`, named or as the checked-out branch;
   - `git reflog expire` or `delete`, `git update-ref -d`, `git filter-branch`, `git filter-repo`;
   - recursive `rm` of `/`, `~`, `.`, `..`, `*`, `.git`, `.claude`, a top-level folder (`src`, `docs`, `tests`, `tools`, `public`), a home folder, or a folder that holds the project.
4. **Asked** (the user approves the single call; the approval is the explicit authorization `AGENTS.md` requires):
   - `git push --force-with-lease`;
   - recursive `rm` outside `dist`, `coverage`, `test-results`, `playwright-report`, `blob-report`, `node_modules/.vite` and `/tmp`;
   - `find` with `-delete` or `-exec rm`.
5. The guard never answers "allow". A command it passes still goes through the normal permission rules. A guard that cannot read its input asks.
6. `permissions.deny` in the same file repeats the simplest forms (`git reset --hard`, `git push --force`, `git push origin main`, and others) as prefix rules. They still apply if hooks are turned off.
7. Limits:
   - The guard is not a security boundary. A script that calls Git from another language passes it.
   - It covers the Bash tool of Claude Code only. Codex reads `AGENTS.md`, not `.claude/`; no Codex configuration is added, because none has been verified in this repository.

### 2. Changed-files check (audit item 4)

1. `node tools/check-changed-files.mjs [--base <commit>] [--list <file>] <pattern> ...` lists every changed file that no pattern allows and exits with 1 when there is one.
2. Changed files are the uncommitted changes (staged, unstaged, untracked) and, with `--base`, the files changed in commits since that commit. In a pattern, `*` matches inside one folder and `**` across folders.
3. The orchestrator runs it with the card's file list before committing a delegated package. A file outside the list is either added to the plan, with the reason, or reverted.

### 3. Layer import tests (audit item 6)

`src/layerImports.test.ts` fails when a non-test module:

- in `src/domain` imports React, Dexie, or anything in `src/application`, `src/persistence`, `src/ui` or `src/main.tsx`;
- in `src/application` imports React, Dexie, or anything in `src/ui` or `src/main.tsx`.

Relative imports are resolved before the check, so a domain file named `ui.ts` is not mistaken for the UI layer. `src/ui/importGraph.test.ts` keeps guarding the UI.

### 4. Repository contract coverage (audit item 7)

1. `src/persistence/repositoryContractCoverage.test.ts` fails when a public method of `DexieRouteDefinitionRepository` is not called in `repositoryContract.test.ts`. This is the rule `codex.md` states as "Add each new repository method there."
2. Five methods had no contract test: `saveProject`, `saveScenario`, `commitRouteEdit`, `saveRuntimeProfile` and `replaceGenerationSet`. The contract file now tests each against both repositories.

### 5. Worker agent (audit item 3)

`.claude/agents/package-worker.md` defines the agent for delegated packages. Its tools are Read, Edit, Write, Glob, Grep and Bash. It cannot start agents, message sessions or use connectors. Its instructions repeat the card rules (file list, edit tools only, no Git writes, stop on undecided questions) and fix the form of its report. The orchestrator names it as the agent type and sets the model per package.

### 6. Browser worker count (audit item 9)

No configuration change. Playwright's default is half the CPUs (2 in a 4-CPU cloud session). The load failures of Decision 0093's closeout came from passing `--workers=4` on the command line, which overrides any configuration value. The rule becomes text in `codex.md`: run the full browser suite at the default worker count. The 8-worker repeat run stays for proving one new spec is not flaky.

### 7. Shell writes to repository files (audit item 5)

The user chose enforcement over a reworded rule. The Bash guard of section 1 also enforces the `AGENTS.md` editing rule: source and documentation files change through the Edit or Write tool only.

1. A **repository file** is any path inside the project folder except `dist`, `coverage`, `test-results`, `playwright-report`, `blob-report`, `node_modules`, `.pnpm-store` and `.git`. Relative paths resolve against the command's folder, following any `cd` earlier in the same command. Paths outside the project (the scratchpad, `/tmp`) are free.
2. **Refused** when the target is a repository file:
   - output redirection (`>`, `>>`, `>|`, `&>`), including `cat > file <<EOF`;
   - `sed -i`, `perl -i`, `awk -i inplace`;
   - `tee`, `dd of=`, `truncate`;
   - `patch` run inside the project;
   - `cp` and `install` into the repository;
   - `mv` from outside the repository into it. A `mv` from one repository path to another is a rename and changes no content, so it passes, as does `git mv`.
3. **Asked:**
   - a write target the guard cannot place (a variable such as `$OUT`, or a glob);
   - a `python`, `node`, `perl`, `ruby`, `deno` or `bun` command whose text, heredoc included, both calls a file-writing function and names a repository path. This rule is a heuristic, so it asks instead of refusing.
4. Reads pass: `sed -n`, `cat`, a script that only reads, and output redirected to `/tmp` or to a test-output folder. Text inside a commit message heredoc is not a command.
5. Not covered: `git apply` and other Git commands that change files (section 1 refuses `git checkout -- <path>`), downloads (`curl -o`), and a script that hides its target paths. Review of every diff before commit stays the backstop.

## Consequences

- The most damaging local commands now need the user, whatever the agent's instructions or permission mode.
- A test that fails for a domain import, or for a new repository method without a contract test, fails `pnpm test` and CI. The fix is in the code, not in the test's lists.
- The changed-files check and the worker agent depend on the orchestrator using them. `AGENTS.md` says so; nothing forces it.
- `vitest.config.ts` also runs `tools/**/*.test.mjs`.
