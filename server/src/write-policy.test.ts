import assert from 'node:assert/strict'
import test from 'node:test'
import { BULK_ACTIONS, DESTRUCTIVE_TOOL_RULES, permissionArgs, requiresConfirm } from './write-policy'

// --- permissionArgs: routine edits auto-accepted, destructive Bash hard-blocked ---

test('permissionArgs auto-accepts routine edits', () => {
  const args = permissionArgs()
  const i = args.indexOf('--permission-mode')
  assert.ok(i >= 0, 'sets a permission mode')
  assert.equal(args[i + 1], 'acceptEdits')
})

test('permissionArgs never bypasses permissions', () => {
  const args = permissionArgs().join(' ')
  assert.doesNotMatch(args, /bypassPermissions|dangerously-skip-permissions/)
})

test('permissionArgs denies every destructive tool rule', () => {
  const args = permissionArgs()
  const i = args.indexOf('--disallowedTools')
  assert.ok(i >= 0, 'passes a deny list')
  assert.deepEqual(args.slice(i + 1, i + 1 + DESTRUCTIVE_TOOL_RULES.length), [...DESTRUCTIVE_TOOL_RULES])
})

test('destructive rules cover mass delete, hard resets, force push, and commits', () => {
  const rules = DESTRUCTIVE_TOOL_RULES.join('\n')
  for (const needle of [
    'Bash(rm -rf:*)',
    'Bash(git reset --hard:*)',
    'Bash(git clean:*)',
    'Bash(git push --force:*)',
    'Bash(git push -f:*)',
    'Bash(git checkout .:*)',
    'Bash(git restore .:*)',
    'Bash(git branch -D:*)',
    'Bash(git commit:*)',
  ]) {
    assert.ok(rules.includes(needle), `missing ${needle}`)
  }
})

// --- requiresConfirm: bulk skills need a pre-run confirm ---

test('requiresConfirm flags every bulk slash invocation', () => {
  for (const name of BULK_ACTIONS.commands) {
    assert.equal(requiresConfirm(`/staksmith:${name}`), true, name)
    assert.equal(requiresConfirm(`  /staksmith:${name} 0. Inbox  `), true, `${name} with args`)
  }
})

test('requiresConfirm flags bulk subagent invocations', () => {
  for (const name of BULK_ACTIONS.agents) {
    assert.equal(requiresConfirm(`Use the staksmith:${name} subagent to: tidy src/`), true, name)
  }
})

test('requiresConfirm does not flag routine or look-alike prompts', () => {
  for (const prompt of [
    '/staksmith:inbox-scan',
    '/staksmith:inbox-classify',
    '/staksmith:status',
    '/staksmith:what-next stakdash',
    'explain what /staksmith:inbox-organize does',
    'Use the staksmith:code-reviewer subagent to: review',
  ]) {
    assert.equal(requiresConfirm(prompt), false, prompt)
  }
})
