/**
 * The E2E harness must never read, write or delete the checkout's real
 * backend/data — on the show Pi that folder holds every saved game, and
 * clearSessionData() used to empty it (found 2026-12-23).
 *
 * SAFETY: these tests run on the show Pi too. Every fs deletion is stubbed, so
 * a regression FAILS here instead of deleting real games. Never replace the
 * stubs with a real-deletion check against backend/data.
 */

const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), spawn: jest.fn() }));
const { spawn } = require('child_process');

const LIVE_DATA_DIR = path.resolve(__dirname, '../../../data');
const TMP = fs.realpathSync(os.tmpdir());
const isInTestSlot = (p) => path.resolve(p).startsWith(path.join(TMP, 'aln-e2e-'));

describe('E2E harness data isolation', () => {
  const deleted = []; // what WOULD have been deleted
  const made = [];
  const record = (target) => { deleted.push(target); };

  beforeEach(() => {
    deleted.length = 0;
    ['unlink', 'rm', 'rmdir'].forEach((method) =>
      jest.spyOn(fs.promises, method).mockImplementation(async (target) => record(target)));
    ['unlinkSync', 'rmSync', 'rmdirSync'].forEach((method) =>
      jest.spyOn(fs, method).mockImplementation(record));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    spawn.mockReset();
    made.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
  });

  const tempDir = (prefix) => {
    const dir = fs.mkdtempSync(path.join(TMP, prefix));
    made.push(dir);
    return dir;
  };

  describe('clearSessionData', () => {
    it('only ever deletes inside the test slot, whatever STORAGE_TYPE the runner has', async () => {
      const { clearSessionData } = require('../../e2e/setup/test-server');
      const { TEST_SLOT_DIR, TEST_DATA_DIR } = require('../../e2e/setup/test-data-dir');
      fs.mkdirSync(TEST_DATA_DIR, { recursive: true });
      made.push(TEST_SLOT_DIR);
      // Pretend every folder it might look at holds one saved game.
      jest.spyOn(fs.promises, 'access').mockResolvedValue();
      jest.spyOn(fs.promises, 'readdir').mockResolvedValue([{ name: 'saved-game', isFile: () => true }]);

      await clearSessionData();

      expect(deleted.length).toBeGreaterThan(0);
      expect(deleted.filter((target) => !isInTestSlot(target))).toEqual([]);
    });
  });

  describe('clearTestDataDir', () => {
    const { clearTestDataDir } = require('../../e2e/setup/test-data-dir');

    it('refuses the live data folder and deletes nothing', async () => {
      await expect(clearTestDataDir(LIVE_DATA_DIR)).rejects.toThrow(/refusing/i);
      expect(deleted).toEqual([]);
    });

    it.each([
      ['the temp root', () => TMP],
      ['another temp folder', () => tempDir('not-ours-')],
      ['a path that climbs out of the slot', () => `${tempDir('aln-e2e-unit-')}/../..`],
    ])('refuses %s', async (_label, dir) => {
      await expect(clearTestDataDir(dir())).rejects.toThrow(/refusing/i);
      expect(deleted).toEqual([]);
    });

    it('refuses a link inside the slot that leads somewhere else', async () => {
      const elsewhere = tempDir('not-ours-');
      const link = path.join(tempDir('aln-e2e-unit-'), 'data');
      fs.symlinkSync(elsewhere, link);
      await expect(clearTestDataDir(link)).rejects.toThrow(/refusing/i);
      expect(deleted).toEqual([]);
    });

    it('clears the saved files in a test slot', async () => {
      const dir = path.join(tempDir('aln-e2e-unit-'), 'data');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'saved-game'), '{}');
      await clearTestDataDir(dir);
      expect(deleted).toEqual([path.join(dir, 'saved-game')]);
    });

    it('is a no-op when the test slot has no data yet', async () => {
      await expect(clearTestDataDir(path.join(tempDir('aln-e2e-unit-'), 'data'))).resolves.toBeUndefined();
      expect(deleted).toEqual([]);
    });
  });

  it.each(['memory', 'file'])('spawned test servers (%s storage) get the test data folder', async (storageType) => {
    const { startOrchestrator, stopOrchestrator } = require('../../e2e/setup/test-server');
    made.push(require('../../e2e/setup/test-data-dir').TEST_SLOT_DIR);
    spawn.mockImplementation(() => {
      const proc = new EventEmitter();
      Object.assign(proc, { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 0, exitCode: null });
      proc.kill = () => { proc.exitCode = 0; setImmediate(() => proc.emit('exit', 0)); return true; };
      return proc;
    });

    await startOrchestrator({ storageType, timeout: 50 }).catch(() => {}); // never becomes healthy
    await stopOrchestrator().catch(() => {});

    const { env } = spawn.mock.calls[0][2];
    expect(isInTestSlot(env.DATA_DIR || LIVE_DATA_DIR)).toBe(true);
  });
});
