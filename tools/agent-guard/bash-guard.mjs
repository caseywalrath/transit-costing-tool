#!/usr/bin/env node
// PreToolUse hook for the Bash tool (Decision 0094 items 1 and 7). Claude Code passes the tool call as JSON on standard input. The hook
// prints a deny or ask decision as JSON, or nothing when it has no objection; it never answers "allow", so the normal permission
// rules still apply to every command it passes. The rules are in `bashGuard.mjs`.
//
// Manual check: echo '{"tool_input":{"command":"git reset --hard"}}' | node tools/agent-guard/bash-guard.mjs
import { execFileSync } from 'node:child_process';
import { checkCommand } from './bashGuard.mjs';

function currentBranch(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

function respond(decision, reason) {
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: `Agent guard (tools/agent-guard): ${reason}` } })}\n`);
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  try {
    const event = JSON.parse(input);
    const command = event?.tool_input?.command;
    if (typeof command !== 'string') return;
    const cwd = typeof event.cwd === 'string' ? event.cwd : process.cwd();
    const result = checkCommand(command, { projectDir: process.env.CLAUDE_PROJECT_DIR ?? cwd, cwd, currentBranch: () => currentBranch(cwd) });
    if (result.decision !== 'allow') respond(result.decision, result.reason);
  } catch (error) {
    // A guard that cannot read the call asks the user instead of letting it through unchecked.
    respond('ask', `the guard could not read this command (${error instanceof Error ? error.message : String(error)}).`);
  }
});
