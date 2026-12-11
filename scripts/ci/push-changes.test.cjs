const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pushChanges } = require('./push-changes.cjs');

// Hooks export repository-local Git variables; fixtures must not inherit them.
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key];
process.env.GIT_CONFIG_GLOBAL = os.devnull;
process.env.GIT_CONFIG_NOSYSTEM = '1';

function repository(t, { originMain = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wfs-push-changes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = file => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), file);
    git('add', '--all');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', file);
  };
  git('init', '--initial-branch=main');
  commit('README.md');
  if (originMain) git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('switch', '-c', 'feature');
  return { root, git, commit };
}

test('a branch push covers every commit since the merge-base, not only the last push', t => {
  const { root, git, commit } = repository(t);
  commit('api/Program.cs');
  commit('docs/notes.md');
  assert.deepEqual(pushChanges('refs/heads/feature', root), ['api/Program.cs', 'docs/notes.md']);

  // origin/main moving on must not add its files to the branch's selection.
  git('switch', 'main');
  commit('pwa/main-only.ts');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('switch', 'feature');
  assert.deepEqual(pushChanges('refs/heads/feature', root), ['api/Program.cs', 'docs/notes.md']);
});

test('a main push validates everything', t => {
  const { root, commit } = repository(t);
  commit('docs/notes.md');
  assert.deepEqual(pushChanges('refs/heads/main', root), []);
});

test('an unknown base or an empty diff validates everything', t => {
  const unknown = repository(t, { originMain: false });
  unknown.commit('docs/notes.md');
  assert.deepEqual(pushChanges('refs/heads/feature', unknown.root), []);

  const unchanged = repository(t);
  assert.deepEqual(pushChanges('refs/heads/feature', unchanged.root), []);
});

test('the changes job sends push events through the helper and an empty list means full', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '../../.github/workflows/validate.yml'), 'utf8');
  assert.match(workflow, /files="\$\(node scripts\/ci\/push-changes\.cjs "\$REF"\)"/);
  assert.match(workflow, /if \[ -z "\$files" \]; then\s+files='all files selected'\s+export FULL_VALIDATION=true/);
  assert.doesNotMatch(workflow, /github\.event\.before/);
});
