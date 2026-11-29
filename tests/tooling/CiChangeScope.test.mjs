import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDocumentationPath, needsRuntimeBuild, canDeploy, benchmarkMode, editorSuiteDecision, instrumentMatrixMode, needsPublication, isNonPublishingPath } from '../../scripts/ci-change-scope.mjs';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'orbit-ci-scope-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'CI fixture');
  function put(path, value) {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, value);
  }
  function commit() {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  put('src/editor.cs', 'initial');
  put('docs/guide.md', 'initial');
  const base = commit();
  return { cwd, git, put, commit, base };
}
const push = (before, after, forced = false) => ({ before, after, forced });
const pr = (base, head) => ({ pull_request: { base: { sha: base }, head: { sha: head } } });

test('only known non-runtime documentation is excluded', () => {
  for (const path of ['AGENTS.md', 'docs/guide.md', 'docs/nested/a.md', '.github/copilot-instructions.md',
    '.github/pull_request_template.md', 'docs/agents/task-routing.json']) assert.equal(isDocumentationPath(path), true, path);
  for (const path of ['src/guide.md', 'docs/example.orbit2.json', 'docs/unknown.json', 'tests/audio/test.mjs',
    '.github/workflows/build-and-deploy.yml', 'scripts/build.mjs', 'Orbit.slnx', 'unknown.file'])
    assert.equal(isDocumentationPath(path), false, path);
});
test('documentation-only PR and push skip runtime; mixed and code changes build', t => {
  const { cwd, put, commit, base } = fixture(t);
  put('docs/guide.md', 'updated');
  put('AGENTS.md', 'instructions');
  const docs = commit();
  assert.equal(needsRuntimeBuild('pull_request', pr(base, docs), cwd), false);
  assert.equal(needsRuntimeBuild('push', push(base, docs), cwd), false);
  put('src/editor.cs', 'changed');
  const code = commit();
  assert.equal(needsRuntimeBuild('pull_request', pr(base, code), cwd), true);
  assert.equal(needsRuntimeBuild('push', push(docs, code), cwd), true);
  put('docs/guide.md', 'closeout');
  const closeout = commit();
  assert.equal(needsRuntimeBuild('pull_request', pr(base, closeout), cwd), true);
  assert.equal(needsRuntimeBuild('push', push(code, closeout), cwd), false);
});
test('PR uses merge base; base branch runtime edits are not PR changes', t => {
  const { cwd, git, put, commit, base } = fixture(t);
  git('checkout', '-qb', 'docs-branch');
  put('docs/guide.md', 'docs branch');
  const head = commit();
  git('checkout', '-q', 'main');
  put('src/editor.cs', 'new main');
  const main = commit();
  assert.equal(needsRuntimeBuild('pull_request', pr(main, head), cwd), false);
});
test('rename across runtime boundary, deletions and non-Markdown fixtures build', t => {
  const { cwd, put, commit, base } = fixture(t);
  renameSync(join(cwd, 'src/editor.cs'), join(cwd, 'docs/editor.md'));
  const renamed = commit();
  assert.equal(needsRuntimeBuild('push', push(base, renamed), cwd), true);
  put('docs/reference.orbit2.json', '{}');
  const fixtureSha = commit();
  assert.equal(needsRuntimeBuild('push', push(renamed, fixtureSha), cwd), true);
  rmSync(join(cwd, 'docs/reference.orbit2.json'));
  const deleted = commit();
  assert.equal(needsRuntimeBuild('push', push(fixtureSha, deleted), cwd), true);
});
test('manual, invalid or missing history, force push and empty changes build', t => {
  const { cwd, base } = fixture(t);
  assert.equal(needsRuntimeBuild('workflow_dispatch', {}, cwd), true);
  assert.equal(needsRuntimeBuild('push', push(base, base), cwd), true);
  assert.equal(needsRuntimeBuild('push', push(base, base, true), cwd), true);
  assert.equal(needsRuntimeBuild('push', push('0'.repeat(40), base), cwd), true);
  assert.equal(needsRuntimeBuild('pull_request', pr('1'.repeat(40), base), cwd), true);
  assert.equal(needsRuntimeBuild('pull_request', {}, cwd), true);
});
test('deployment permits intervening docs but rejects new runtime inputs and divergent main', t => {
  const { cwd, git, put, commit, base } = fixture(t);
  put('src/editor.cs', 'built');
  const built = commit();
  put('docs/guide.md', 'later docs');
  const docs = commit();
  assert.equal(canDeploy(built, built, cwd), true);
  assert.equal(canDeploy(built, docs, cwd), true);
  put('src/editor.cs', 'newer runtime');
  const code = commit();
  assert.equal(canDeploy(built, code, cwd), false);
  assert.equal(canDeploy(code, built, cwd), false);
  git('checkout', '-qb', 'diverged', base);
  put('docs/guide.md', 'other history');
  const divergent = commit();
  assert.equal(canDeploy(built, divergent, cwd), false);
  assert.throws(() => canDeploy(built, '0'.repeat(40), cwd));
});

const labeledPr = (base, head, labels = []) => ({ pull_request: { base: { sha: base }, head: { sha: head },
  labels: labels.map(name => ({ name })) } });
test('ordinary PRs and normal main pushes omit extended benchmarks, not functional builds', t => {
  const { cwd, put, commit, base } = fixture(t);
  put('src/Orbit.Audio/Engine.cs', 'changed');
  put('.github/workflows/build-and-deploy.yml', 'workflow');
  put('tests/benchmarks/EditorBenchmarkSuite.test.mjs', 'unit tests');
  const head = commit();
  for (const [eventName, event] of [['pull_request', labeledPr(base, head)], ['push', push(base, head)]]) {
    assert.equal(needsRuntimeBuild(eventName, event, cwd), true);
    assert.equal(benchmarkMode(eventName, event, cwd), 'none');
    assert.deepEqual(editorSuiteDecision(eventName, event, cwd), { required: false, reason: 'benchmarks-on-demand' });
  }
});
test('explicit benchmark requests run full, regression or parity as selected', t => {
  const { cwd, put, commit, base } = fixture(t);
  put('src/editor.cs', 'changed');
  const head = commit();
  for (const [label, mode] of [['full-verification', 'full'], ['performance-diagnostics', 'full'], ['benchmark-parity', 'both']]) {
    const event = labeledPr(base, head, [label]);
    assert.equal(benchmarkMode('pull_request', event, cwd), mode);
    assert.equal(editorSuiteDecision('pull_request', event, cwd).required, true);
  }
  for (const mode of ['full', 'regression', 'both']) {
    const event = { inputs: { benchmark: mode } };
    assert.equal(benchmarkMode('workflow_dispatch', event, cwd), mode);
    assert.equal(editorSuiteDecision('workflow_dispatch', event, cwd).required, true);
  }
  assert.equal(benchmarkMode('workflow_dispatch', {}, cwd), 'full');
  assert.equal(benchmarkMode('workflow_dispatch', { inputs: { benchmark: 'none' } }, cwd), 'full');
});
test('missing history, empty diff, malformed labels and unusual pushes retain full verification', t => {
  const { cwd, put, commit, base } = fixture(t);
  put('src/editor.cs', 'changed');
  const head = commit();
  for (const [eventName, event] of [
    ['pull_request', pr(base, head)],
    ['pull_request', labeledPr('1'.repeat(40), head)],
    ['pull_request', labeledPr(base, base)],
    ['push', push(base, head, true)],
    ['push', push('0'.repeat(40), head)],
    ['unknown', {}]
  ]) {
    assert.equal(benchmarkMode(eventName, event, cwd), 'full');
    assert.equal(editorSuiteDecision(eventName, event, cwd).required, true);
  }
});

test('representative instrument matrix is limited to isolated non-audio changes', t => {
  const { cwd, git, put, commit, base } = fixture(t);
  for (const [paths, expected] of [
    [['src/Orbit.UI/Components/Canvas/Editor.razor', 'docs/guide.md'], 'representative'],
    [['tools/agent-kit/tests/test_patch.py'], 'representative'],
    [['tests/browser/PublishedPlaybackSmoke.mjs'], 'representative'],
    [['src/Orbit.Audio/Compilation/FaustSustainedInstruments.cs'], 'full'],
    [['src/Orbit.Domain/Graph.cs'], 'full'],
    [['src/Orbit.Application/Graph.cs'], 'full'],
    [['src/Orbit.UI/Components/Canvas/Editor.razor', 'tests/compiler/PhysicalSustainedInstruments.test.mjs'], 'full'],
    [['tests/Orbit.Audio.Probe/Program.cs'], 'full'],
    [['.github/workflows/build-and-deploy.yml'], 'full'],
    [['unknown.file'], 'full']
  ]) {
    git('checkout', '-qB', 'matrix-case', base);
    for (const path of paths) put(path, 'changed');
    const head = commit();
    assert.equal(instrumentMatrixMode('pull_request', labeledPr(base, head), cwd), expected);
    assert.equal(instrumentMatrixMode('push', push(base, head), cwd), expected);
    assert.equal(instrumentMatrixMode('pull_request', labeledPr(base, head, ['full-verification']), cwd), 'full');
  }
  assert.equal(instrumentMatrixMode('workflow_dispatch', {}, cwd), 'full');
  assert.equal(instrumentMatrixMode('pull_request', {}, cwd), 'full');
  assert.equal(instrumentMatrixMode('push', push(base, base), cwd), 'full');
});

test('audited test-only changes still build but do not publish on main', t => {
  const { cwd, git, put, commit, base } = fixture(t);
  for (const [path, publish] of [
    ['tests/browser/PublishedQuickSmoke.mjs', false],
    ['tests/ui/Canvas.test.mjs', false],
    ['tests/tooling/CiChangeScope.test.mjs', false],
    ['tests/benchmarks/BenchmarkMetrics.test.mjs', false],
    ['tests/compiler/PhysicalInstruments.test.mjs', false],
    ['tests/audio/Voice.test.mjs', false],
    ['tools/agent-kit/tests/test_patch.py', false],
    ['tests/Orbit.Audio.Probe/Program.cs', true],
    ['tools/agent-kit/exporter/Program.cs', true],
    ['scripts/version-published-editor.mjs', true],
    ['.github/workflows/build-and-deploy.yml', true],
    ['src/Orbit.UI/Components/Canvas/Editor.razor', true],
    ['unknown.file', true]
  ]) {
    git('checkout', '-qB', 'publish-case', base);
    put(path, 'changed');
    put('docs/guide.md', 'updated');
    const head = commit();
    assert.equal(isNonPublishingPath(path), !publish, path);
    assert.equal(needsRuntimeBuild('push', push(base, head), cwd), true, path);
    assert.equal(needsPublication('push', push(base, head), cwd), publish, path);
    assert.equal(canDeploy(base, head, cwd), !publish, path);
    assert.equal(needsPublication('pull_request', labeledPr(base, head), cwd), false);
  }
  assert.equal(needsPublication('workflow_dispatch', {}, cwd), true);
  assert.equal(needsPublication('push', push(base, base), cwd), true);
  assert.equal(needsPublication('push', push('0'.repeat(40), base), cwd), true);
  assert.equal(needsPublication('push', push(base, base, true), cwd), true);
});
test('publication and freshness reject mixed runtime changes and cross-boundary renames', t => {
  const { cwd, put, commit, base } = fixture(t);
  put('tests/browser/check.mjs', 'test');
  const tests = commit();
  assert.equal(needsPublication('push', push(base, tests), cwd), false);
  assert.equal(canDeploy(base, tests, cwd), true);
  put('src/editor.cs', 'runtime changed');
  put('tests/browser/check.mjs', 'test changed');
  const mixed = commit();
  assert.equal(needsPublication('push', push(tests, mixed), cwd), true);
  assert.equal(canDeploy(base, mixed, cwd), false);
  renameSync(join(cwd, 'src/editor.cs'), join(cwd, 'tests/browser/editor.cs'));
  const renamed = commit();
  assert.equal(needsPublication('push', push(mixed, renamed), cwd), true);
  assert.equal(canDeploy(mixed, renamed, cwd), false);
});
