/**
 * Private temp folder for one E2E test slot, and the only code allowed to empty
 * a data folder during E2E runs.
 *
 * WHY: spawned orchestrators inherit DATA_DIR=./data from .env, and session
 * cleanup used to empty that same folder. On the show Pi it holds every saved
 * game. Test servers now get TEST_DATA_DIR, and clearTestDataDir() refuses any
 * other location instead of trusting its caller.
 *
 * SCOPE: per Playwright PARALLEL SLOT. TEST_PARALLEL_INDEX is stable across
 * retries within a slot (Playwright starts a new worker process per retry) and
 * distinct between slots. (`||`, not `??`: slot "0" is a non-empty string and
 * stays, while an empty value correctly falls back.) Outside Playwright the pid
 * keeps it unique.
 *
 * @module tests/e2e/setup/test-data-dir
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const SLOT_PREFIX = 'aln-e2e-';
const TEST_SLOT_DIR = path.join(
  os.tmpdir(), `${SLOT_PREFIX}${process.env.TEST_PARALLEL_INDEX || process.pid}`
);
const TEST_DATA_DIR = path.join(TEST_SLOT_DIR, 'data');

/** True only for a folder strictly INSIDE <tempRoot>/aln-e2e-<slot>/. */
function isInsideTestSlot(dir, tempRoot) {
  const [slot, ...rest] = path.relative(tempRoot, dir).split(path.sep);
  return slot.startsWith(SLOT_PREFIX) && rest.length > 0;
}

/**
 * Delete the saved files in a test slot's data folder. Subfolders are left alone.
 *
 * @param {string} [dir=TEST_DATA_DIR]
 * @throws {Error} If dir is not inside a test slot, by name or once links are followed
 */
async function clearTestDataDir(dir = TEST_DATA_DIR) {
  const refuse = (target) => {
    throw new Error(
      `Refusing to clear "${target}": E2E cleanup may only delete inside ${os.tmpdir()}/${SLOT_PREFIX}*/`
    );
  };

  const resolved = path.resolve(dir);
  if (!isInsideTestSlot(resolved, os.tmpdir())) refuse(resolved);
  if (!fs.existsSync(resolved)) return; // nothing saved yet

  const real = fs.realpathSync(resolved);
  if (!isInsideTestSlot(real, fs.realpathSync(os.tmpdir()))) refuse(real);

  // Direct deletion rather than node-persist's async API, which can race the
  // final write of an orchestrator that is still shutting down.
  const entries = await fs.promises.readdir(real, { withFileTypes: true });
  await Promise.all(entries.filter((entry) => entry.isFile()).map(async (entry) => {
    try {
      await fs.promises.unlink(path.join(real, entry.name));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error; // already gone is fine
    }
  }));
}

module.exports = { TEST_SLOT_DIR, TEST_DATA_DIR, clearTestDataDir };
