import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { editorSuiteDecision, needsRuntimeBuild, benchmarkMode } from '../../scripts/ci-change-scope.mjs';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'orbit-ci-impact-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'CI fixture');
  function put(path) {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, 'fixture');
  }
  function commit() {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  put('README.md');
  const base = commit();
  return { cwd, git, put, commit, base };
}
const pr = (base, head, labels = []) => ({ pull_request: { base: { sha: base }, head: { sha: head },
  labels: labels.map(name => ({ name })) } });

test('test-only, compiler, editor and shared changes all retain the functional build without default benchmarks', t => {
  const { cwd, git, put, commit, base } = fixture(t);
  for (const paths of [
    ['tools/agent-kit/exporter/Program.cs'],
    ['tests/browser/PublishedPlaybackSmoke.mjs', 'tests/benchmarks/PublishedScenarioTiming.test.mjs'],
    ['scripts/ci-change-scope.mjs', '.github/workflows/build-and-deploy.yml'],
    ['src/Orbit.Audio/Compilation/FaustGraphCompiler.cs', 'src/Orbit.UI/Components/Canvas/Editor.razor'],
    ['tests/Orbit.Audio.Probe/EditorBenchmarkFixtures.cs'],
    ['unknown.file']
  ]) {
    git('checkout', '-qB', 'case', base);
    for (const path of paths) put(path);
    const head = commit(), event = pr(base, head);
    assert.equal(needsRuntimeBuild('pull_request', event, cwd), true);
    assert.equal(benchmarkMode('pull_request', event, cwd), 'none');
    assert.equal(editorSuiteDecision('pull_request', event, cwd).required, false);
    assert.equal(editorSuiteDecision('pull_request', pr(base, head, ['full-verification']), cwd).required, true);
  }
});
