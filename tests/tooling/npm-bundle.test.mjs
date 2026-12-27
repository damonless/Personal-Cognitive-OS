import assert from 'node:assert/strict';
import test from 'node:test';
import { runIsolatedBundleSmokeTest } from '../../scripts/pack-npm-bundle.mjs';

test('palacekernel standalone npm bundle packs cleanly and passes isolated os.tmpdir() CLI + MCP stdio smoke test', async () => {
  const result = await runIsolatedBundleSmokeTest();
  assert.equal(result.ok, true);
  assert.equal(result.toolsCount, 5);
  assert.equal(result.sizeBytes > 10_000 && result.sizeBytes < 2_000_000, true, `Unexpected bundle size: ${result.sizeBytes}`);
});
