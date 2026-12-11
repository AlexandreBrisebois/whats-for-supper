// Files a branch push must validate. An empty list means "validate everything":
// main pushes, an unknown merge-base, a failed diff and an empty diff all qualify.
const { execFileSync } = require('node:child_process');

function pushChanges(ref, cwd = process.cwd()) {
  if (ref === 'refs/heads/main') return [];
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
  try {
    const base = git('merge-base', 'origin/main', 'HEAD');
    return git('diff', '--no-renames', '--name-only', base, 'HEAD').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

module.exports = { pushChanges };
if (require.main === module) process.stdout.write(pushChanges(process.argv[2]).join('\n'));
