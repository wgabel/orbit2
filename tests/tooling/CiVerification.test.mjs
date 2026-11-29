import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { requireVerification, verifyManifest } from '../../scripts/ci-verification.mjs';

const full = { prepare: 'success', playback: 'success', editor: 'success', runtimeRequired: 'true', publicationRequired: 'true', editorRequired: 'true', benchmarkMode: 'full' };
const isolated = { ...full, editor: 'skipped', editorRequired: 'false', benchmarkMode: 'none' };
const docs = { ...full, playback: 'skipped', editor: 'skipped', runtimeRequired: 'false', publicationRequired: 'false' };

test('aggregate gate accepts full, audited omission and documentation-only success', () => {
  for (const result of [full, { ...full, benchmarkMode: 'regression' }, { ...full, benchmarkMode: 'both' }, isolated, { ...isolated, publicationRequired: 'false' }, docs]) assert.doesNotThrow(() => requireVerification(result));
});
test('aggregate gate rejects failed, skipped or cancelled required jobs and invalid outputs', () => {
  for (const key of ['prepare', 'playback', 'editor']) {
    for (const status of ['failure', 'cancelled', 'skipped', '']) {
      assert.throws(() => requireVerification({ ...full, [key]: status }));
    }
  }
  for (const key of ['runtimeRequired', 'publicationRequired', 'editorRequired', 'benchmarkMode']) {
    for (const value of ['', undefined, 'unknown']) assert.throws(() => requireVerification({ ...full, [key]: value }));
  }
  assert.throws(() => requireVerification({ ...isolated, editor: 'failure' }));
  assert.throws(() => requireVerification({ ...isolated, benchmarkMode: 'both' }));
  assert.throws(() => requireVerification({ ...full, benchmarkMode: 'none' }));
  assert.throws(() => requireVerification({ ...docs, prepare: 'failure' }));
  assert.throws(() => requireVerification({ ...docs, publicationRequired: 'true' }));
});
test('manifest binds published revision and CI build number', () => {
  const revision = 'a'.repeat(40);
  const manifest = { commit: revision, build: '123' };
  assert.doesNotThrow(() => verifyManifest(manifest, revision, '123'));
  assert.throws(() => verifyManifest(manifest, 'b'.repeat(40), '123'));
  assert.throws(() => verifyManifest(manifest, revision, '124'));
  assert.throws(() => verifyManifest(manifest, '', '123'));
});

// This guards the actual workflow wiring, not a second implementation of Actions semantics.
test('Pages deployment explicitly requires a successful aggregate even when an optional job skips', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/build-and-deploy.yml', import.meta.url), 'utf8');
  const deploy = workflow.split(/^  deploy:\s*$/m)[1];
  assert.ok(deploy, 'Missing Pages deployment job');
  const condition = deploy.match(/^    if: (.+)$/m)?.[1];
  assert.ok(condition?.includes('!cancelled()'), 'Explicit status function avoids implicit success propagation');
  for (const required of ["needs.build.result == 'success'", "needs.build.outputs.runtime == 'true'", "needs.build.outputs.publication == 'true'", "github.ref == 'refs/heads/main'", "github.event_name != 'pull_request'"])
    assert.ok(condition.includes(required), 'Missing deployment prerequisite: ' + required);
  assert.match(deploy, /^    needs: build$/m);
  assert.match(deploy, /node scripts\/ci-change-scope\.mjs deploy/);
});
