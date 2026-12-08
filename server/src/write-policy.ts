/**
 * Write policy for dashboard-driven `claude -p` runs.
 *
 * - Routine repo/vault edits run without a prompt (`acceptEdits`).
 * - Destructive Bash is hard-blocked at the CLI (`--disallowedTools`). A run
 *   that needs one of these fails the tool call; do it from a terminal instead.
 *   A headless run has no TTY to answer a mid-run prompt, so block is the only
 *   safe default short of a permission-prompt bridge.
 * - Skills that act on many files at once need an explicit pre-run confirm,
 *   enforced here on the server so a typed prompt cannot skip it.
 */

export const DESTRUCTIVE_TOOL_RULES: readonly string[] = Object.freeze([
  'Bash(rm -rf:*)',
  'Bash(rm -fr:*)',
  'Bash(rm -r:*)',
  'Bash(git reset --hard:*)',
  'Bash(git clean:*)',
  'Bash(git push --force:*)',
  'Bash(git push -f:*)',
  'Bash(git checkout .:*)',
  'Bash(git checkout -- .:*)',
  'Bash(git restore .:*)',
  'Bash(git branch -D:*)',
  // Committing is the user's job, never an agent's.
  'Bash(git commit:*)',
])

/** Catalog items that move, delete, or rewrite many files in one run. */
export const BULK_ACTIONS = Object.freeze({
  commands: Object.freeze(['inbox', 'inbox-organize', 'digest', 'backlinks', 'refactor-clean']),
  agents: Object.freeze(['refactor-cleaner']),
})

export function permissionArgs(): string[] {
  return ['--permission-mode', 'acceptEdits', '--disallowedTools', ...DESTRUCTIVE_TOOL_RULES]
}

const SLASH = /^\/staksmith:([a-z0-9-]+)(?:\s|$)/
const AGENT = /^Use the staksmith:([a-z0-9-]+) subagent\b/

/** True when the prompt invokes a bulk action and must be confirmed first. */
export function requiresConfirm(prompt: string): boolean {
  const text = prompt.trim()
  const slash = SLASH.exec(text)
  if (slash) return BULK_ACTIONS.commands.includes(slash[1])
  const agent = AGENT.exec(text)
  if (agent) return BULK_ACTIONS.agents.includes(agent[1])
  return false
}
