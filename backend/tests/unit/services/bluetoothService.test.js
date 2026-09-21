/**
 * Unit tests for Bluetooth Service
 * Tests bluetoothctl CLI integration with child_process mocking
 */

const EventEmitter = require('events');

// Mock child_process before requiring the service
jest.mock('child_process');
const { execFile, spawn } = require('child_process');

// Mock logger to prevent actual logging
jest.mock('../../../src/utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const bluetoothService = require('../../../src/services/bluetoothService');
const registry = require('../../../src/services/serviceHealthRegistry');
const logger = require('../../../src/utils/logger');

/** Default mock spawn proc for device monitor (started by init when adapter available) */
function createDefaultMockSpawnProc() {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.kill = jest.fn();
  proc.pid = 88888;
  return proc;
}

describe('BluetoothService', () => {
  beforeEach(() => {
    bluetoothService.reset();
    jest.clearAllMocks();
    // Default mock for spawn — init() starts device monitor when adapter is available
    spawn.mockReturnValue(createDefaultMockSpawnProc());
  });

  // ── Parsing helpers (critical — exact output formats from Task 4) ──

  describe('device line parsing', () => {
    it('should parse device line: "Device AA:BB:CC:DD:EE:FF Speaker Name"', () => {
      const match = 'Device AA:BB:CC:DD:EE:FF My Speaker'.match(
        /^Device ([0-9A-Fa-f:]{17}) (.+)$/
      );
      expect(match[1]).toBe('AA:BB:CC:DD:EE:FF');
      expect(match[2]).toBe('My Speaker');
    });

    it('should parse device line with lowercase MAC', () => {
      const match = 'Device aa:bb:cc:dd:ee:ff My Speaker'.match(
        /^Device ([0-9A-Fa-f:]{17}) (.+)$/
      );
      expect(match[1]).toBe('aa:bb:cc:dd:ee:ff');
      expect(match[2]).toBe('My Speaker');
    });
  });

  describe('MAC address validation', () => {
    it('should reject invalid MAC addresses', async () => {
      await expect(bluetoothService.connectDevice('not-a-mac')).rejects.toThrow(
        'Invalid MAC address'
      );
      await expect(bluetoothService.connectDevice('AA:BB:CC:DD:EE')).rejects.toThrow(
        'Invalid MAC address'
      );
    });

    it('should reject MAC with wrong separators', async () => {
      await expect(
        bluetoothService.connectDevice('AA-BB-CC-DD-EE-FF')
      ).rejects.toThrow('Invalid MAC address');
    });

    it('should accept valid MAC addresses', async () => {
      // Mock execFile to succeed for a valid MAC
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Connecting...\nConnection successful\n', '');
      });

      await expect(
        bluetoothService.connectDevice('AA:BB:CC:DD:EE:FF')
      ).resolves.not.toThrow();
    });
  });

  // ── isAvailable() ──

  describe('isAvailable()', () => {
    it('should return true when adapter is powered on', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(
          null,
          [
            'Controller 2C:81:BF:0D:E4:C1 (public)',
            '\tName: raspberrypi',
            '\tPowered: yes',
            '\tDiscoverable: no',
          ].join('\n'),
          ''
        );
      });

      const result = await bluetoothService.isAvailable();
      expect(result).toBe(true);
      expect(execFile).toHaveBeenCalledWith(
        'bluetoothctl',
        ['show'],
        expect.any(Object),
        expect.any(Function)
      );
    });

    it('should return false when no adapter present', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(new Error('No default controller available'), '', '');
      });

      const result = await bluetoothService.isAvailable();
      expect(result).toBe(false);
    });

    it('should return false when adapter is powered off', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(
          null,
          [
            'Controller 2C:81:BF:0D:E4:C1 (public)',
            '\tName: raspberrypi',
            '\tPowered: no',
          ].join('\n'),
          ''
        );
      });

      const result = await bluetoothService.isAvailable();
      expect(result).toBe(false);
    });
  });

  // ── getAdapterStatus() ──

  describe('getAdapterStatus()', () => {
    it('should parse bluetoothctl show output', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(
          null,
          [
            'Controller 2C:81:BF:0D:E4:C1 (public)',
            '\tName: raspberrypi',
            '\tAlias: raspberrypi',
            '\tPowered: yes',
            '\tDiscoverable: no',
            '\tDiscovering: no',
          ].join('\n'),
          ''
        );
      });

      const status = await bluetoothService.getAdapterStatus();
      expect(status).toEqual(
        expect.objectContaining({
          address: '2C:81:BF:0D:E4:C1',
          powered: true,
          discoverable: false,
          discovering: false,
        })
      );
    });

    it('should return null when no adapter', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(new Error('No default controller available'), '', '');
      });

      const status = await bluetoothService.getAdapterStatus();
      expect(status).toBeNull();
    });
  });

  // ── startScan() ──

  describe('startScan()', () => {
    let mockProc;

    beforeEach(() => {
      mockProc = new EventEmitter();
      mockProc.stdout = new EventEmitter();
      mockProc.stderr = new EventEmitter();
      mockProc.kill = jest.fn();
      mockProc.pid = 12345;
      spawn.mockReturnValue(mockProc);
    });

    it('should spawn bluetoothctl with --timeout and scan on', () => {
      bluetoothService.startScan(20);

      expect(spawn).toHaveBeenCalledWith('bluetoothctl', [
        '--timeout',
        '20',
        'scan',
        'on',
      ]);
    });

    it('should use config default timeout when not specified', () => {
      bluetoothService.startScan();

      expect(spawn).toHaveBeenCalledWith('bluetoothctl', [
        '--timeout',
        expect.any(String),
        'scan',
        'on',
      ]);
    });

    it('should emit scan:started event', () => {
      const handler = jest.fn();
      bluetoothService.on('scan:started', handler);

      bluetoothService.startScan(10);

      expect(handler).toHaveBeenCalled();
    });

    it('should no-op if already scanning (Decision D8)', () => {
      const result1 = bluetoothService.startScan(10);
      const result2 = bluetoothService.startScan(10);

      expect(result2).toEqual({ alreadyScanning: true });
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it('should parse stdout for device:discovered events', () => {
      const handler = jest.fn();
      bluetoothService.on('device:discovered', handler);

      bluetoothService.startScan(10);

      // Simulate bluetoothctl stdout output
      mockProc.stdout.emit(
        'data',
        Buffer.from('[NEW] Device 2C:81:BF:0D:E4:C1 JBL Flip 6\n')
      );

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          address: '2C:81:BF:0D:E4:C1',
          name: 'JBL Flip 6',
        })
      );
    });

    it('should ignore non-device stdout lines', () => {
      const handler = jest.fn();
      bluetoothService.on('device:discovered', handler);

      bluetoothService.startScan(10);

      mockProc.stdout.emit(
        'data',
        Buffer.from('Discovery started\nSetDiscoveryFilter success\n')
      );

      expect(handler).not.toHaveBeenCalled();
    });

    it('should emit scan:stopped when process exits', async () => {
      const handler = jest.fn();
      bluetoothService.on('scan:stopped', handler);

      bluetoothService.startScan(10);
      mockProc.emit('close', 0);

      // scan:stopped is emitted after async post-scan resolution
      await new Promise(resolve => bluetoothService.once('scan:stopped', resolve));
      expect(handler).toHaveBeenCalled();
    });

    it('should deduplicate discovered devices within same scan', () => {
      const handler = jest.fn();
      bluetoothService.on('device:discovered', handler);

      bluetoothService.startScan(10);

      // Same device twice
      mockProc.stdout.emit(
        'data',
        Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF Speaker\n')
      );
      mockProc.stdout.emit(
        'data',
        Buffer.from('[CHG] Device AA:BB:CC:DD:EE:FF RSSI: -55\n')
      );
      // CHG RSSI line is filtered out (not a name), so only 1 event
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('should parse device lines with ANSI escape codes from bluetoothctl', () => {
      const handler = jest.fn();
      bluetoothService.on('device:discovered', handler);

      bluetoothService.startScan(10);

      // Real bluetoothctl output includes ANSI color codes and readline markers
      const ansiLine = '[\x01\x1b[0;92m\x02NEW\x01\x1b[0m\x02] Device F4:4E:FD:53:5D:F2 W-KING X10\n';
      mockProc.stdout.emit('data', Buffer.from(ansiLine));

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          address: 'F4:4E:FD:53:5D:F2',
          name: 'W-KING X10',
        })
      );
    });

    it('should discover cached devices from CHG lines with names', () => {
      const handler = jest.fn();
      bluetoothService.on('device:discovered', handler);

      bluetoothService.startScan(10);

      // Cached device appears as CHG with name (not NEW)
      mockProc.stdout.emit('data', Buffer.from('[CHG] Device AA:BB:CC:DD:EE:FF JBL Speaker\n'));

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          address: 'AA:BB:CC:DD:EE:FF',
          name: 'JBL Speaker',
        })
      );
    });

    it('should filter out RSSI-only and ManufacturerData CHG lines', () => {
      const handler = jest.fn();
      bluetoothService.on('device:discovered', handler);

      bluetoothService.startScan(10);

      mockProc.stdout.emit('data', Buffer.from('[CHG] Device AA:BB:CC:DD:EE:FF RSSI: -57\n'));
      mockProc.stdout.emit('data', Buffer.from('[CHG] Device AA:BB:CC:DD:EE:FF ManufacturerData Key: 0x0075\n'));

      expect(handler).not.toHaveBeenCalled();
    });

    it('should resolve cached devices via bluetoothctl info after scan ends', async () => {
      const discoveredHandler = jest.fn();
      const stoppedHandler = jest.fn();
      bluetoothService.on('device:discovered', discoveredHandler);
      bluetoothService.on('scan:stopped', stoppedHandler);

      // Mock bluetoothctl info response for the cached device
      execFile.mockImplementation((cmd, args, opts, cb) => {
        if (args[0] === 'info' && args[1] === 'F4:4E:FD:53:5D:F2') {
          cb(null, [
            'Device F4:4E:FD:53:5D:F2 (public)',
            '\tName: W-KING X10',
            '\tAlias: W-KING X10',
            '\tPaired: no',
            '\tUUID: Audio Sink                (0000110b-0000-1000-8000-00805f9b34fb)',
            '\tConnected: no',
          ].join('\n'), '');
        } else {
          cb(new Error('Unknown command'), '', '');
        }
      });

      bluetoothService.startScan(10);

      // Device appears only as RSSI updates during scan (cached by BlueZ)
      mockProc.stdout.emit('data', Buffer.from('[CHG] Device F4:4E:FD:53:5D:F2 RSSI: -56\n'));
      mockProc.stdout.emit('data', Buffer.from('[CHG] Device F4:4E:FD:53:5D:F2 RSSI: -58\n'));

      // No discovery during scan (RSSI lines filtered)
      expect(discoveredHandler).not.toHaveBeenCalled();

      // Scan ends — triggers post-scan resolution
      mockProc.emit('close', 0);

      // Wait for async resolution to complete
      await new Promise(resolve => bluetoothService.once('scan:stopped', resolve));

      expect(discoveredHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          address: 'F4:4E:FD:53:5D:F2',
          name: 'W-KING X10',
        })
      );
      expect(stoppedHandler).toHaveBeenCalled();
    });

    it('should not re-resolve devices already discovered during scan', async () => {
      const discoveredHandler = jest.fn();
      bluetoothService.on('device:discovered', discoveredHandler);

      bluetoothService.startScan(10);

      // Device appears with name first, then RSSI updates
      mockProc.stdout.emit('data', Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF JBL Speaker\n'));
      mockProc.stdout.emit('data', Buffer.from('[CHG] Device AA:BB:CC:DD:EE:FF RSSI: -50\n'));

      expect(discoveredHandler).toHaveBeenCalledTimes(1);

      mockProc.emit('close', 0);
      await new Promise(resolve => bluetoothService.once('scan:stopped', resolve));

      // Should still be only 1 discovery (no duplicate from resolution)
      expect(discoveredHandler).toHaveBeenCalledTimes(1);
      // execFile should NOT have been called for info resolution
      expect(execFile).not.toHaveBeenCalled();
    });

    it('should emit scan:stopped even if resolution fails', async () => {
      const stoppedHandler = jest.fn();
      bluetoothService.on('scan:stopped', stoppedHandler);

      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(new Error('bluetoothctl not found'), '', '');
      });

      bluetoothService.startScan(10);

      // RSSI-only device
      mockProc.stdout.emit('data', Buffer.from('[CHG] Device AA:BB:CC:DD:EE:FF RSSI: -70\n'));

      mockProc.emit('close', 0);
      await new Promise(resolve => bluetoothService.once('scan:stopped', resolve));

      // scan:stopped still emitted despite resolution error
      expect(stoppedHandler).toHaveBeenCalled();
    });
  });

  // ── stopScan() ──

  describe('stopScan()', () => {
    it('should kill active scan process', () => {
      const mockProc = new EventEmitter();
      mockProc.stdout = new EventEmitter();
      mockProc.stderr = new EventEmitter();
      mockProc.kill = jest.fn();
      mockProc.pid = 12345;
      spawn.mockReturnValue(mockProc);

      bluetoothService.startScan(10);
      bluetoothService.stopScan();

      expect(mockProc.kill).toHaveBeenCalled();
    });

    it('should be safe to call when no scan is active', () => {
      expect(() => bluetoothService.stopScan()).not.toThrow();
    });
  });

  // ── getPairedDevices() ──

  describe('getPairedDevices()', () => {
    it('should parse bluetoothctl devices Paired output and filter by Audio Sink UUID', async () => {
      // Step 1: list paired devices
      execFile.mockImplementationOnce((cmd, args, opts, cb) => {
        cb(
          null,
          'Device 2C:81:BF:0D:E4:C1 JBL Flip 6\nDevice AA:BB:CC:DD:EE:FF Keyboard\n',
          ''
        );
      });

      // Step 2: info for first device (has Audio Sink UUID)
      execFile.mockImplementationOnce((cmd, args, opts, cb) => {
        cb(
          null,
          [
            'Device 2C:81:BF:0D:E4:C1 (public)',
            '\tName: JBL Flip 6',
            '\tUUID: Audio Sink                (0000110b-0000-1000-8000-00805f9b34fb)',
            '\tUUID: A/V Remote Control         (0000110e-0000-1000-8000-00805f9b34fb)',
            '\tConnected: yes',
          ].join('\n'),
          ''
        );
      });

      // Step 3: info for second device (no Audio Sink UUID)
      execFile.mockImplementationOnce((cmd, args, opts, cb) => {
        cb(
          null,
          [
            'Device AA:BB:CC:DD:EE:FF (public)',
            '\tName: Keyboard',
            '\tUUID: Human Interface Device    (00001124-0000-1000-8000-00805f9b34fb)',
            '\tConnected: yes',
          ].join('\n'),
          ''
        );
      });

      const devices = await bluetoothService.getPairedDevices();

      expect(devices).toHaveLength(1);
      expect(devices[0]).toEqual(
        expect.objectContaining({
          address: '2C:81:BF:0D:E4:C1',
          name: 'JBL Flip 6',
          connected: true,
        })
      );
    });

    it('should return empty array when no paired devices', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, '', '');
      });

      const devices = await bluetoothService.getPairedDevices();
      expect(devices).toEqual([]);
    });
  });

  // ── getConnectedDevices() ──

  describe('getConnectedDevices()', () => {
    it('should parse bluetoothctl devices Connected and filter by Audio Sink UUID', async () => {
      // Step 1: list connected devices
      execFile.mockImplementationOnce((cmd, args, opts, cb) => {
        cb(null, 'Device 2C:81:BF:0D:E4:C1 JBL Flip 6\n', '');
      });

      // Step 2: info (has Audio Sink UUID)
      execFile.mockImplementationOnce((cmd, args, opts, cb) => {
        cb(
          null,
          [
            'Device 2C:81:BF:0D:E4:C1 (public)',
            '\tName: JBL Flip 6',
            '\tUUID: Audio Sink                (0000110b-0000-1000-8000-00805f9b34fb)',
            '\tConnected: yes',
          ].join('\n'),
          ''
        );
      });

      const devices = await bluetoothService.getConnectedDevices();

      expect(devices).toHaveLength(1);
      expect(devices[0]).toEqual(
        expect.objectContaining({
          address: '2C:81:BF:0D:E4:C1',
          name: 'JBL Flip 6',
          connected: true,
        })
      );
    });

    it('should return empty array when no connected devices', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, '', '');
      });

      const devices = await bluetoothService.getConnectedDevices();
      expect(devices).toEqual([]);
    });
  });

  // ── isAudioDevice() ──

  describe('isAudioDevice()', () => {
    it('should return true when device has Audio Sink UUID 0000110b', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(
          null,
          [
            'Device 2C:81:BF:0D:E4:C1 (public)',
            '\tUUID: Audio Sink                (0000110b-0000-1000-8000-00805f9b34fb)',
          ].join('\n'),
          ''
        );
      });

      const result = await bluetoothService.isAudioDevice('2C:81:BF:0D:E4:C1');
      expect(result).toBe(true);
    });

    it('should return false when device lacks Audio Sink UUID', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(
          null,
          [
            'Device AA:BB:CC:DD:EE:FF (public)',
            '\tUUID: Human Interface Device    (00001124-0000-1000-8000-00805f9b34fb)',
          ].join('\n'),
          ''
        );
      });

      const result = await bluetoothService.isAudioDevice('AA:BB:CC:DD:EE:FF');
      expect(result).toBe(false);
    });

    it('should return false (not throw) when bluetoothctl info fails', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(new Error('Device not available'), '', '');
      });

      const result = await bluetoothService.isAudioDevice('2C:81:BF:0D:E4:C1');
      expect(result).toBe(false);
    });

    it('should validate MAC address before checking', async () => {
      await expect(
        bluetoothService.isAudioDevice('invalid')
      ).rejects.toThrow('Invalid MAC address');
    });
  });

  // ── pairDevice() — interactive session (scan + pair + trust in one process) ──

  describe('pairDevice()', () => {
    let mockPairProc;
    let originalGetDeviceName;
    let originalExecFile;

    beforeEach(() => {
      jest.useFakeTimers();

      mockPairProc = new EventEmitter();
      mockPairProc.stdout = new EventEmitter();
      mockPairProc.stderr = new EventEmitter();
      mockPairProc.stdin = { write: jest.fn() };
      mockPairProc.kill = jest.fn();
      mockPairProc.pid = 54321;
      spawn.mockReturnValue(mockPairProc);

      // Save original methods and mock for pairDevice tests only
      originalGetDeviceName = bluetoothService._getDeviceName;
      originalExecFile = bluetoothService._execFile;
      bluetoothService._getDeviceName = jest.fn().mockResolvedValue('Mock Speaker');
      bluetoothService._execFile = jest.fn().mockResolvedValue('');
    });

    afterEach(() => {
      jest.useRealTimers();
      // Restore original methods
      bluetoothService._getDeviceName = originalGetDeviceName;
      bluetoothService._execFile = originalExecFile;
    });

    it('should spawn interactive bluetoothctl and run scan → pair → trust', async () => {
      const pairPromise = bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF');

      // Advance past the 500ms BlueZ settle delay
      await jest.advanceTimersByTimeAsync(500);

      expect(spawn).toHaveBeenCalledWith('bluetoothctl', ['--agent', 'NoInputNoOutput']);
      expect(mockPairProc.stdin.write).toHaveBeenCalledWith('scan on\n');

      // Simulate: scan starts → device discovered → pair success → trust success
      mockPairProc.stdout.emit('data', Buffer.from('Discovery started\n'));
      mockPairProc.stdout.emit('data', Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF Speaker\n'));

      expect(mockPairProc.stdin.write).toHaveBeenCalledWith('pair AA:BB:CC:DD:EE:FF\n');

      mockPairProc.stdout.emit('data', Buffer.from('Pairing successful\n'));

      expect(mockPairProc.stdin.write).toHaveBeenCalledWith('trust AA:BB:CC:DD:EE:FF\n');

      mockPairProc.stdout.emit('data', Buffer.from('Changing AA:BB:CC:DD:EE:FF trust succeeded\n'));

      await pairPromise;
    });

    it('should emit device:paired on successful pair', async () => {
      const handler = jest.fn();
      bluetoothService.on('device:paired', handler);

      const pairPromise = bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF');

      // Advance past the 500ms BlueZ settle delay
      await jest.advanceTimersByTimeAsync(500);

      mockPairProc.stdout.emit('data', Buffer.from('Discovery started\n'));
      mockPairProc.stdout.emit('data', Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF Speaker\n'));
      mockPairProc.stdout.emit('data', Buffer.from('Pairing successful\n'));
      mockPairProc.stdout.emit('data', Buffer.from('trust succeeded\n'));

      await pairPromise;

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ address: 'AA:BB:CC:DD:EE:FF' })
      );
    });

    it('should validate MAC address before pairing', async () => {
      await expect(
        bluetoothService.pairDevice('not-valid')
      ).rejects.toThrow('Invalid MAC address');
    });

    it('should reject when pair fails with error', async () => {
      const pairPromise = bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF');

      // Advance past the 500ms BlueZ settle delay
      await jest.advanceTimersByTimeAsync(500);

      mockPairProc.stdout.emit('data', Buffer.from('Discovery started\n'));
      mockPairProc.stdout.emit('data', Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF Speaker\n'));
      mockPairProc.stdout.emit('data', Buffer.from(
        'Failed to pair: org.bluez.Error.AuthenticationFailed\n'
      ));

      await expect(pairPromise).rejects.toThrow(/Failed to pair/);
    });

    it('should handle already-paired devices (AlreadyExists)', async () => {
      const pairPromise = bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF');

      // Advance past the 500ms BlueZ settle delay
      await jest.advanceTimersByTimeAsync(500);

      mockPairProc.stdout.emit('data', Buffer.from('Discovery started\n'));
      mockPairProc.stdout.emit('data', Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF Speaker\n'));
      mockPairProc.stdout.emit('data', Buffer.from('org.bluez.Error.AlreadyExists\n'));

      expect(mockPairProc.stdin.write).toHaveBeenCalledWith('trust AA:BB:CC:DD:EE:FF\n');

      mockPairProc.stdout.emit('data', Buffer.from('trust succeeded\n'));

      await pairPromise;
    });

    it('should stop active scan before pairing', async () => {
      // Start a scan first
      const scanProc = new EventEmitter();
      scanProc.stdout = new EventEmitter();
      scanProc.stderr = new EventEmitter();
      scanProc.kill = jest.fn();
      scanProc.pid = 99999;
      spawn.mockReturnValueOnce(scanProc);

      bluetoothService.startScan(10);

      // Now pair — should stop the scan first
      spawn.mockReturnValue(mockPairProc);
      const pairPromise = bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF');

      // The scan process should be killed synchronously
      expect(scanProc.kill).toHaveBeenCalled();

      // Emit scan:stopped to resolve stopScan() promise
      scanProc.emit('close', 0);

      // Wait for stopScan() to resolve + 500ms BlueZ settle delay
      await jest.advanceTimersByTimeAsync(500);

      // Complete the pair
      mockPairProc.stdout.emit('data', Buffer.from('Discovery started\n'));
      mockPairProc.stdout.emit('data', Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF Speaker\n'));
      mockPairProc.stdout.emit('data', Buffer.from('Pairing successful\n'));
      mockPairProc.stdout.emit('data', Buffer.from('trust succeeded\n'));

      await pairPromise;
    });

    it('should verify A2DP profile after auto-connect in pairDevice', async () => {
      const spy = jest.spyOn(bluetoothService, '_verifyA2DPProfile').mockResolvedValue();

      const pairPromise = bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF');
      await jest.advanceTimersByTimeAsync(500);

      mockPairProc.stdout.emit('data', Buffer.from('Discovery started\n'));
      mockPairProc.stdout.emit('data', Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF Speaker\n'));
      mockPairProc.stdout.emit('data', Buffer.from('Pairing successful\n'));
      mockPairProc.stdout.emit('data', Buffer.from('trust succeeded\n'));

      await pairPromise;

      expect(spy).toHaveBeenCalledWith('AA:BB:CC:DD:EE:FF');
      spy.mockRestore();
    });

    it('should reject when process exits before pair completes', async () => {
      const pairPromise = bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF');

      // Advance past the 500ms BlueZ settle delay
      await jest.advanceTimersByTimeAsync(500);

      mockPairProc.stdout.emit('data', Buffer.from('Discovery started\n'));
      mockPairProc.emit('close', 1);

      await expect(pairPromise).rejects.toThrow(/bluetoothctl exited/);
    });

    it('should reject immediately when a pair is already in progress', async () => {
      // Guard against concurrent pairing (a second pair while one is mid-flight).
      bluetoothService._pairProc = { kill: jest.fn() };
      try {
        await expect(
          bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF')
        ).rejects.toThrow('Pairing already in progress');
      } finally {
        bluetoothService._pairProc = null; // don't leak to other tests
      }
    });

    it('should still resolve (paired) but NOT emit device:connected when auto-connect fails', async () => {
      // Speakers are auto-connected after pair; if that connect fails the pair
      // itself still succeeded, so pairDevice resolves and only warns.
      bluetoothService._execFile = jest.fn().mockRejectedValue(new Error('connect failed'));
      const pairedHandler = jest.fn();
      const connectedHandler = jest.fn();
      bluetoothService.on('device:paired', pairedHandler);
      bluetoothService.on('device:connected', connectedHandler);

      const pairPromise = bluetoothService.pairDevice('AA:BB:CC:DD:EE:FF');
      await jest.advanceTimersByTimeAsync(500);

      mockPairProc.stdout.emit('data', Buffer.from('Discovery started\n'));
      mockPairProc.stdout.emit('data', Buffer.from('[NEW] Device AA:BB:CC:DD:EE:FF Speaker\n'));
      mockPairProc.stdout.emit('data', Buffer.from('Pairing successful\n'));
      mockPairProc.stdout.emit('data', Buffer.from('trust succeeded\n'));

      await pairPromise; // resolves despite auto-connect failure

      expect(pairedHandler).toHaveBeenCalledWith(
        expect.objectContaining({ address: 'AA:BB:CC:DD:EE:FF' })
      );
      expect(connectedHandler).not.toHaveBeenCalled();
    });
  });

  // ── connectDevice() ──

  describe('connectDevice()', () => {
    it('should call bluetoothctl connect with valid MAC', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Connection successful\n', '');
      });

      await bluetoothService.connectDevice('AA:BB:CC:DD:EE:FF');

      expect(execFile).toHaveBeenCalledWith(
        'bluetoothctl',
        ['connect', 'AA:BB:CC:DD:EE:FF'],
        expect.any(Object),
        expect.any(Function)
      );
    });

    it('should emit device:connected on successful connect', async () => {
      const handler = jest.fn();
      bluetoothService.on('device:connected', handler);

      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Connection successful\n', '');
      });

      await bluetoothService.connectDevice('AA:BB:CC:DD:EE:FF');

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          address: 'AA:BB:CC:DD:EE:FF',
        })
      );
    });

    it('should reject on connection failure', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(new Error('Connection failed'), '', 'Failed to connect');
      });

      await expect(
        bluetoothService.connectDevice('AA:BB:CC:DD:EE:FF')
      ).rejects.toThrow();
    });
  });

  // ── _verifyA2DPProfile() ──

  describe('_verifyA2DPProfile()', () => {
    let execFileSpy;

    afterEach(() => {
      if (execFileSpy) {
        execFileSpy.mockRestore();
        execFileSpy = null;
      }
    });

    it('should log warning when card has no A2DP profile active', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile').mockResolvedValue(
        'Card #0\n\tName: bluez_card.AA_BB_CC_DD_EE_FF\n\t\tActive Profile: headset-head-unit\n\t\tProfiles:\n\t\t\theadset-head-unit: Headset\n'
      );
      const warnSpy = jest.spyOn(logger, 'warn');

      await bluetoothService._verifyA2DPProfile('AA:BB:CC:DD:EE:FF');

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('not on A2DP'),
        expect.any(Object)
      );
    });

    it('should not warn when a2dp-sink profile is active', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile').mockResolvedValue(
        'Card #0\n\tName: bluez_card.AA_BB_CC_DD_EE_FF\n\t\tActive Profile: a2dp-sink\n'
      );
      const warnSpy = jest.spyOn(logger, 'warn');

      await bluetoothService._verifyA2DPProfile('AA:BB:CC:DD:EE:FF');

      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('should accept a2dp-sink-sbc_xq as valid A2DP', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile').mockResolvedValue(
        'Card #0\n\tName: bluez_card.AA_BB_CC_DD_EE_FF\n\t\tActive Profile: a2dp-sink-sbc_xq\n'
      );
      const warnSpy = jest.spyOn(logger, 'warn');

      await bluetoothService._verifyA2DPProfile('AA:BB:CC:DD:EE:FF');

      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('should not throw on pactl failure (best-effort)', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile').mockRejectedValue(new Error('pactl failed'));

      // Should not throw
      await bluetoothService._verifyA2DPProfile('AA:BB:CC:DD:EE:FF');
    });

    it('should not warn when card not yet in PipeWire', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile').mockResolvedValue(
        'Card #0\n\tName: bluez_card.11_22_33_44_55_66\n\t\tActive Profile: a2dp-sink\n'
      );
      const warnSpy = jest.spyOn(logger, 'warn');

      await bluetoothService._verifyA2DPProfile('AA:BB:CC:DD:EE:FF');

      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  describe('connectDevice with A2DP verification', () => {
    it('should verify A2DP profile after successful connect', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Connection successful\n', '');
      });
      const spy = jest.spyOn(bluetoothService, '_verifyA2DPProfile').mockResolvedValue();

      await bluetoothService.connectDevice('AA:BB:CC:DD:EE:FF');

      expect(spy).toHaveBeenCalledWith('AA:BB:CC:DD:EE:FF');
      spy.mockRestore();
    });
  });

  // ── disconnectDevice() ──

  describe('disconnectDevice()', () => {
    it('should call bluetoothctl disconnect', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Successful disconnected\n', '');
      });

      await bluetoothService.disconnectDevice('AA:BB:CC:DD:EE:FF');

      expect(execFile).toHaveBeenCalledWith(
        'bluetoothctl',
        ['disconnect', 'AA:BB:CC:DD:EE:FF'],
        expect.any(Object),
        expect.any(Function)
      );
    });

    it('should emit device:disconnected on disconnect', async () => {
      const handler = jest.fn();
      bluetoothService.on('device:disconnected', handler);

      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Successful disconnected\n', '');
      });

      await bluetoothService.disconnectDevice('AA:BB:CC:DD:EE:FF');

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          address: 'AA:BB:CC:DD:EE:FF',
        })
      );
    });

    it('should validate MAC address before disconnecting', async () => {
      await expect(
        bluetoothService.disconnectDevice('bad-mac')
      ).rejects.toThrow('Invalid MAC address');
    });
  });

  // ── unpairDevice() ──

  describe('unpairDevice()', () => {
    it('should call bluetoothctl remove', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Device has been removed\n', '');
      });

      await bluetoothService.unpairDevice('AA:BB:CC:DD:EE:FF');

      expect(execFile).toHaveBeenCalledWith(
        'bluetoothctl',
        ['remove', 'AA:BB:CC:DD:EE:FF'],
        expect.any(Object),
        expect.any(Function)
      );
    });

    it('should emit device:unpaired on successful remove', async () => {
      const handler = jest.fn();
      bluetoothService.on('device:unpaired', handler);

      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Device has been removed\n', '');
      });

      await bluetoothService.unpairDevice('AA:BB:CC:DD:EE:FF');

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ address: 'AA:BB:CC:DD:EE:FF' })
      );
    });

    it('should validate MAC address before removing', async () => {
      await expect(
        bluetoothService.unpairDevice('invalid')
      ).rejects.toThrow('Invalid MAC address');
    });
  });

  // ── cleanup() ──

  describe('cleanup()', () => {
    it('should kill active scan process', () => {
      const mockProc = new EventEmitter();
      mockProc.stdout = new EventEmitter();
      mockProc.stderr = new EventEmitter();
      mockProc.kill = jest.fn();
      mockProc.pid = 99999;
      spawn.mockReturnValue(mockProc);

      bluetoothService.startScan(10);
      bluetoothService.cleanup();

      expect(mockProc.kill).toHaveBeenCalled();
    });

    it('should be safe to call when no scan is active', () => {
      expect(() => bluetoothService.cleanup()).not.toThrow();
    });

    it('should kill a pending pair process so it is not orphaned', () => {
      const killSpy = jest.fn();
      bluetoothService._pairProc = { kill: killSpy };

      bluetoothService.cleanup();

      expect(killSpy).toHaveBeenCalled();
      expect(bluetoothService._pairProc).toBeNull();
    });
  });

  // ── reset() ──

  describe('reset()', () => {
    it('should kill processes, remove listeners, and reset state', () => {
      const mockProc = new EventEmitter();
      mockProc.stdout = new EventEmitter();
      mockProc.stderr = new EventEmitter();
      mockProc.kill = jest.fn();
      mockProc.pid = 11111;
      spawn.mockReturnValue(mockProc);

      // Start a scan and add a listener
      bluetoothService.startScan(10);
      bluetoothService.on('device:discovered', jest.fn());

      bluetoothService.reset();

      // Scan process should be killed
      expect(mockProc.kill).toHaveBeenCalled();

      // Listeners should be removed
      expect(bluetoothService.listenerCount('device:discovered')).toBe(0);

      // Should be able to start a new scan (not blocked by alreadyScanning)
      const newMockProc = new EventEmitter();
      newMockProc.stdout = new EventEmitter();
      newMockProc.stderr = new EventEmitter();
      newMockProc.kill = jest.fn();
      newMockProc.pid = 22222;
      spawn.mockReturnValue(newMockProc);

      const result = bluetoothService.startScan(10);
      expect(result).not.toEqual({ alreadyScanning: true });
    });
  });

  // ── Health registry reporting ──

  describe('health registry reporting', () => {
    it('should report healthy when adapter is available on init', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Controller XX:XX\n\tPowered: yes\n', '');
      });

      await bluetoothService.init();

      expect(registry.isHealthy('bluetooth')).toBe(true);
      expect(registry.getStatus('bluetooth').message).toBe('Adapter available (no devices connected)');
    });

    it('should report down when no adapter on init', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(new Error('No default controller available'), '', '');
      });

      await bluetoothService.init();

      expect(registry.isHealthy('bluetooth')).toBe(false);
    });

    it('checkHealth should report healthy when adapter available', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Controller XX:XX\n\tPowered: yes\n', '');
      });

      const result = await bluetoothService.checkHealth();

      expect(result).toBe(true);
      expect(registry.isHealthy('bluetooth')).toBe(true);
    });

    it('checkHealth should report down when adapter unavailable', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(new Error('No default controller'), '', '');
      });

      const result = await bluetoothService.checkHealth();

      expect(result).toBe(false);
      expect(registry.isHealthy('bluetooth')).toBe(false);
    });

    it('checkHealth should return boolean (not throw)', async () => {
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(new Error('timeout'), '', '');
      });

      const result = await bluetoothService.checkHealth();
      expect(typeof result).toBe('boolean');
    });

    it('should report down on reset', async () => {
      // First make it healthy
      execFile.mockImplementation((cmd, args, opts, cb) => {
        cb(null, 'Controller XX:XX\n\tPowered: yes\n', '');
      });
      await bluetoothService.init();
      expect(registry.isHealthy('bluetooth')).toBe(true);

      bluetoothService.reset();

      expect(registry.isHealthy('bluetooth')).toBe(false);
    });
  });

  // ── checkHealth — A2DP transport verification ──

  describe('checkHealth — A2DP transport verification', () => {
    let execFileSpy;

    afterEach(() => {
      if (execFileSpy) {
        execFileSpy.mockRestore();
        execFileSpy = null;
      }
    });

    it('should report healthy when adapter on and connected device has BT sink', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile')
        .mockResolvedValueOnce('Powered: yes')  // bluetoothctl show
        .mockResolvedValueOnce('65\talsa_output.hdmi\tPipeWire\n72\tbluez_output.AA_BB.1\tPipeWire\ts16le 2ch 48000Hz\tSUSPENDED');  // pactl list sinks short
      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: true, paired: true, name: 'Speaker' }],
      ]);

      const result = await bluetoothService.checkHealth();

      expect(result).toBe(true);
      expect(registry.isHealthy('bluetooth')).toBe(true);
      expect(registry.getStatus('bluetooth').message).toContain('BT audio active');
    });

    it('should report healthy with warning message when connected device has no PipeWire sink', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile')
        .mockResolvedValueOnce('Powered: yes')  // bluetoothctl show
        .mockResolvedValueOnce('65\talsa_output.hdmi\tPipeWire');  // no BT sink
      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: true, paired: true, name: 'Speaker' }],
      ]);

      const result = await bluetoothService.checkHealth();

      expect(result).toBe(true); // adapter is on, so true
      expect(registry.isHealthy('bluetooth')).toBe(true);
      expect(registry.getStatus('bluetooth').message).toContain('no PipeWire sink');
    });

    it('should not check sinks when no devices connected', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile')
        .mockResolvedValueOnce('Powered: yes');
      bluetoothService._cachedDeviceStates = new Map();

      await bluetoothService.checkHealth();

      // Only one call (bluetoothctl show via isAvailable), no pactl call
      expect(execFileSpy).toHaveBeenCalledTimes(1);
      expect(registry.getStatus('bluetooth').message).toBe('Adapter available (no devices connected)');
    });

    it('should report adapter down when not available', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile')
        .mockRejectedValueOnce(new Error('No adapter'));
      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: true, paired: true, name: 'Speaker' }],
      ]);

      const result = await bluetoothService.checkHealth();

      expect(result).toBe(false);
      expect(registry.isHealthy('bluetooth')).toBe(false);
    });

    it('should report healthy when pactl check throws (non-fatal)', async () => {
      execFileSpy = jest.spyOn(bluetoothService, '_execFile')
        .mockResolvedValueOnce('Powered: yes')  // bluetoothctl show
        .mockRejectedValueOnce(new Error('pactl failed'));  // pactl list sinks short
      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: true, paired: true, name: 'Speaker' }],
      ]);

      const result = await bluetoothService.checkHealth();

      expect(result).toBe(true);
      expect(registry.isHealthy('bluetooth')).toBe(true);
      expect(registry.getStatus('bluetooth').message).toContain('PipeWire check failed');
    });
  });

  // ── D-Bus Device State Monitor ──

  describe('D-Bus device monitor', () => {
    function createMockSpawnProc() {
      const proc = new EventEmitter();
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.kill = jest.fn();
      proc.pid = 99999;
      return proc;
    }

    /** Feed a multi-line D-Bus signal for a BlueZ device property change */
    function feedDevicePropertyChange(mockProc, mac, propName, propType, propValue) {
      const devPath = mac.replace(/:/g, '_');
      const lines = [
        `signal time=1234567890.123 sender=:1.5 -> destination=(null destination) serial=42 path=/org/bluez/hci0/dev_${devPath}; interface=org.freedesktop.DBus.Properties; member=PropertiesChanged`,
        `   string "org.bluez.Device1"`,
        `   array [`,
        `      dict entry(`,
        `         string "${propName}"`,
        `         variant             ${propType} ${propValue}`,
        `      )`,
        `   ]`,
        `   array [`,
        `   ]`,
        // Next signal boundary to flush the previous
        `signal time=1234567891.000 sender=:1.5 -> destination=(null destination) serial=43 path=/other; interface=org.freedesktop.DBus.Properties; member=PropertiesChanged`,
      ];
      for (const line of lines) {
        mockProc.stdout.emit('data', Buffer.from(line + '\n'));
      }
    }

    it('should start dbus-monitor with correct match rule', () => {
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      bluetoothService.startDeviceMonitor();

      expect(spawn).toHaveBeenCalledWith(
        'dbus-monitor',
        expect.arrayContaining(['--system', '--monitor']),
        expect.any(Object)
      );
    });

    it('should emit device:connected when Connected changes to true', (done) => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      // Pre-seed cache with device in disconnected state
      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: false, paired: true, name: 'Test Speaker' }],
      ]);

      bluetoothService.on('device:connected', (data) => {
        expect(data.address).toBe('AA:BB:CC:DD:EE:FF');
        expect(data.name).toBe('Test Speaker');
        jest.useRealTimers();
        done();
      });

      bluetoothService.startDeviceMonitor();
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Connected', 'boolean', 'true');

      // Advance past debounce
      jest.advanceTimersByTime(1000);
    });

    it('should emit device:disconnected when Connected changes to false', (done) => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: true, paired: true, name: 'Test Speaker' }],
      ]);

      bluetoothService.on('device:disconnected', (data) => {
        expect(data.address).toBe('AA:BB:CC:DD:EE:FF');
        jest.useRealTimers();
        done();
      });

      bluetoothService.startDeviceMonitor();
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Connected', 'boolean', 'false');

      jest.advanceTimersByTime(1000);
    });

    it('should emit device:paired when Paired changes to true', (done) => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: false, paired: false, name: 'Test Speaker' }],
      ]);

      bluetoothService.on('device:paired', (data) => {
        expect(data.address).toBe('AA:BB:CC:DD:EE:FF');
        jest.useRealTimers();
        done();
      });

      bluetoothService.startDeviceMonitor();
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Paired', 'boolean', 'true');

      jest.advanceTimersByTime(1000);
    });

    it('should emit device:unpaired when Paired changes to false', (done) => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: false, paired: true, name: 'Test Speaker' }],
      ]);

      bluetoothService.on('device:unpaired', (data) => {
        expect(data.address).toBe('AA:BB:CC:DD:EE:FF');
        jest.useRealTimers();
        done();
      });

      bluetoothService.startDeviceMonitor();
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Paired', 'boolean', 'false');

      jest.advanceTimersByTime(1000);
    });

    it('should NOT emit when Connected unchanged', () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      // Already connected — no delta
      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: true, paired: true, name: 'Test Speaker' }],
      ]);

      const handler = jest.fn();
      bluetoothService.on('device:connected', handler);
      bluetoothService.on('device:disconnected', handler);

      bluetoothService.startDeviceMonitor();
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Connected', 'boolean', 'true');

      jest.advanceTimersByTime(1000);
      expect(handler).not.toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('should ignore signals for non-Device1 interfaces', () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      const handler = jest.fn();
      bluetoothService.on('device:connected', handler);

      bluetoothService.startDeviceMonitor();

      // Adapter1 signal should be ignored
      const lines = [
        'signal time=1234567890.123 sender=:1.5 -> destination=(null destination) serial=42 path=/org/bluez/hci0; interface=org.freedesktop.DBus.Properties; member=PropertiesChanged',
        '   string "org.bluez.Adapter1"',
        '   array [',
        '      dict entry(',
        '         string "Powered"',
        '         variant             boolean true',
        '      )',
        '   ]',
        '   array [',
        '   ]',
        'signal time=1234567891.000 sender=:1.5 -> destination=(null destination) serial=43 path=/other; interface=org.test; member=Foo',
      ];
      for (const line of lines) {
        mockProc.stdout.emit('data', Buffer.from(line + '\n'));
      }

      jest.advanceTimersByTime(1000);
      expect(handler).not.toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('should extract MAC address from D-Bus path', () => {
      const mac = bluetoothService._extractMacFromPath('/org/bluez/hci0/dev_AA_BB_CC_DD_EE_FF');
      expect(mac).toBe('AA:BB:CC:DD:EE:FF');
    });

    it('should return null for path without MAC', () => {
      const mac = bluetoothService._extractMacFromPath('/org/bluez/hci0');
      expect(mac).toBeNull();
    });

    it('should stop monitor on stopDeviceMonitor()', () => {
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      bluetoothService.startDeviceMonitor();
      bluetoothService.stopDeviceMonitor();

      expect(mockProc.kill).toHaveBeenCalled();
    });

    it('should stop monitor on cleanup()', () => {
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      bluetoothService.startDeviceMonitor();
      bluetoothService.cleanup();

      expect(mockProc.kill).toHaveBeenCalled();
    });

    it('should stop monitor and clear cache on reset()', () => {
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: true, paired: true, name: 'Test' }],
      ]);

      bluetoothService.startDeviceMonitor();
      bluetoothService.reset();

      expect(mockProc.kill).toHaveBeenCalled();
      expect(bluetoothService._cachedDeviceStates.size).toBe(0);
    });

    it('should debounce rapid signals for same device', () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      bluetoothService._cachedDeviceStates = new Map([
        ['AA:BB:CC:DD:EE:FF', { connected: false, paired: true, name: 'Test Speaker' }],
      ]);

      const handler = jest.fn();
      bluetoothService.on('device:connected', handler);

      bluetoothService.startDeviceMonitor();

      // Send same signal 3 times rapidly
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Connected', 'boolean', 'true');
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Connected', 'boolean', 'true');
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Connected', 'boolean', 'true');

      jest.advanceTimersByTime(1000);
      // Should only fire once due to debouncing
      expect(handler).toHaveBeenCalledTimes(1);
      jest.useRealTimers();
    });

    it('should look up device name via _getDeviceName when not in cache', (done) => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);

      // Device NOT in cache — will need name lookup
      bluetoothService._cachedDeviceStates = new Map();

      // Mock _getDeviceName
      jest.spyOn(bluetoothService, '_getDeviceName').mockResolvedValue('Looked Up Speaker');

      bluetoothService.on('device:connected', (data) => {
        expect(data.name).toBe('Looked Up Speaker');
        jest.useRealTimers();
        done();
      });

      bluetoothService.startDeviceMonitor();
      feedDevicePropertyChange(mockProc, 'AA:BB:CC:DD:EE:FF', 'Connected', 'boolean', 'true');

      jest.advanceTimersByTime(1000);
    });
  });

  // ── Inbound link completion (speaker self-reconnect) ──
  //
  // 2026-09-20 incident: a paired speaker (W-KING X10) that reconnects on its
  // own only SDP-searches the Pi for HFP AG and then waits for the A2DP SOURCE
  // to open the stream. BlueZ never initiates profiles on inbound BR/EDR links
  // and PipeWire's bluez5.auto-connect runs only at WirePlumber start-up, so the
  // bare link idled and the kernel dropped it after ~9 s. The orchestrator is
  // the A2DP source here: it must complete the profiles itself.
  describe('inbound link completion', () => {
    const MAC = 'AA:BB:CC:DD:EE:FF';

    function createMockSpawnProc() {
      const proc = new EventEmitter();
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.kill = jest.fn();
      proc.pid = 99999;
      return proc;
    }

    function feedConnected(mockProc, mac, value) {
      const devPath = mac.replace(/:/g, '_');
      const lines = [
        `signal time=1234567890.123 sender=:1.5 -> destination=(null destination) serial=42 path=/org/bluez/hci0/dev_${devPath}; interface=org.freedesktop.DBus.Properties; member=PropertiesChanged`,
        `   string "org.bluez.Device1"`,
        `   array [`,
        `      dict entry(`,
        `         string "Connected"`,
        `         variant             boolean ${value}`,
        `      )`,
        `   ]`,
        `   array [`,
        `   ]`,
        `signal time=1234567891.000 sender=:1.5 -> destination=(null destination) serial=43 path=/other; interface=org.freedesktop.DBus.Properties; member=PropertiesChanged`,
      ];
      for (const line of lines) mockProc.stdout.emit('data', Buffer.from(line + '\n'));
    }

    function connectCalls() {
      return execFile.mock.calls.filter(c => c[0] === 'bluetoothctl' && c[1][0] === 'connect');
    }

    afterEach(() => { jest.useRealTimers(); });

    it('runs bluetoothctl connect when a PAIRED device connects on its own and has no sink yet', async () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);
      execFile.mockImplementation((cmd, args, opts, cb) => {
        if (cmd === 'pactl') return cb(null, '64\talsa_output.hdmi\tPipeWire\n', '');
        cb(null, 'Connection successful\n', '');
      });
      bluetoothService._cachedDeviceStates = new Map([[MAC, { connected: false, paired: true, name: 'W-KING X10' }]]);

      bluetoothService.startDeviceMonitor();
      feedConnected(mockProc, MAC, 'true');
      jest.advanceTimersByTime(1000);
      await Promise.resolve(); await Promise.resolve();

      expect(connectCalls()).toHaveLength(1);
      expect(connectCalls()[0][1]).toEqual(['connect', MAC]);
    });

    it('does NOT run bluetoothctl connect when the device already has a PipeWire sink', async () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);
      execFile.mockImplementation((cmd, args, opts, cb) => {
        if (cmd === 'pactl') return cb(null, '68\tbluez_output.AA_BB_CC_DD_EE_FF.1\tPipeWire\n', '');
        cb(null, 'Connection successful\n', '');
      });
      bluetoothService._cachedDeviceStates = new Map([[MAC, { connected: false, paired: true, name: 'W-KING X10' }]]);

      bluetoothService.startDeviceMonitor();
      feedConnected(mockProc, MAC, 'true');
      jest.advanceTimersByTime(1000);
      await Promise.resolve(); await Promise.resolve();

      expect(connectCalls()).toHaveLength(0);
    });

    it('treats a refused connect as success when the sink appeared meanwhile (AlreadyConnected)', async () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);
      let pactlCalls = 0;
      execFile.mockImplementation((cmd, args, opts, cb) => {
        if (cmd === 'pactl') { pactlCalls++; return cb(null, pactlCalls === 1 ? '' : '68\tbluez_output.AA_BB_CC_DD_EE_FF.1\tPipeWire\n', ''); }
        cb(new Error('Command failed: bluetoothctl connect AA:BB:CC:DD:EE:FF'), '', '');
      });
      bluetoothService._cachedDeviceStates = new Map([[MAC, { connected: false, paired: true, name: 'W-KING X10' }]]);

      bluetoothService.startDeviceMonitor();
      feedConnected(mockProc, MAC, 'true');
      jest.advanceTimersByTime(1000);
      for (let i = 0; i < 6; i++) await Promise.resolve();

      expect(connectCalls()).toHaveLength(1);
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringMatching(/inbound/i), expect.anything());
    });

    it('does NOT run bluetoothctl connect for an inbound link from an UNPAIRED device', () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);
      execFile.mockImplementation((cmd, args, opts, cb) => cb(null, '', ''));
      bluetoothService._cachedDeviceStates = new Map([[MAC, { connected: false, paired: false, name: 'Stranger' }]]);

      bluetoothService.startDeviceMonitor();
      feedConnected(mockProc, MAC, 'true');
      jest.advanceTimersByTime(1000);

      expect(connectCalls()).toHaveLength(0);
    });

    it('does NOT run a second bluetoothctl connect while the orchestrator\'s own connect is in flight', async () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);
      let finishConnect;
      execFile.mockImplementation((cmd, args, opts, cb) => {
        if (args[0] === 'connect') { finishConnect = () => cb(null, 'Connection successful\n', ''); return; }
        if (cmd === 'pactl') return cb(null, '', '');
        cb(null, 'Device AA:BB:CC:DD:EE:FF (public)\n\tName: W-KING X10\n', '');
      });
      bluetoothService._cachedDeviceStates = new Map([[MAC, { connected: false, paired: true, name: 'W-KING X10' }]]);
      bluetoothService.startDeviceMonitor();

      const p = bluetoothService.connectDevice(MAC);   // orchestrator-initiated
      feedConnected(mockProc, MAC, 'true');            // BlueZ reports the link WE created
      jest.advanceTimersByTime(1000);

      expect(connectCalls()).toHaveLength(1);
      finishConnect();
      await p;
    });

    it('does NOT run bluetoothctl connect on a disconnect signal', () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);
      execFile.mockImplementation((cmd, args, opts, cb) => cb(null, '', ''));
      bluetoothService._cachedDeviceStates = new Map([[MAC, { connected: true, paired: true, name: 'W-KING X10' }]]);

      bluetoothService.startDeviceMonitor();
      feedConnected(mockProc, MAC, 'false');
      jest.advanceTimersByTime(1000);

      expect(connectCalls()).toHaveLength(0);
    });

    it('logs a warning and does not throw when the completion connect fails', async () => {
      jest.useFakeTimers();
      const mockProc = createMockSpawnProc();
      spawn.mockReturnValue(mockProc);
      execFile.mockImplementation((cmd, args, opts, cb) => {
        if (cmd === 'pactl') return cb(null, '', '');
        cb(new Error('Command failed: bluetoothctl connect'), '', '');
      });
      bluetoothService._cachedDeviceStates = new Map([[MAC, { connected: false, paired: true, name: 'W-KING X10' }]]);

      bluetoothService.startDeviceMonitor();
      feedConnected(mockProc, MAC, 'true');
      jest.advanceTimersByTime(1000);
      for (let i = 0; i < 6; i++) await Promise.resolve();

      expect(connectCalls()).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(/inbound/i),
        expect.objectContaining({ address: MAC })
      );
    });
  });
});
