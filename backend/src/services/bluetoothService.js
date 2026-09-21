/**
 * Bluetooth Service
 * Singleton EventEmitter wrapping bluetoothctl CLI for Bluetooth
 * speaker management. Supports scan, pair, connect, disconnect
 * with MAC validation and Audio Sink UUID filtering.
 *
 * Uses execFile (not exec) to prevent shell injection.
 * Phase 0: single speaker. Phase 4: multi-speaker via arrays.
 */

const EventEmitter = require('events');
const { spawn } = require('child_process');
const config = require('../config');
const logger = require('../utils/logger');
const { execFileAsync } = require('../utils/execHelper');
const registry = require('./serviceHealthRegistry');
const ProcessMonitor = require('../utils/processMonitor');
const DbusSignalParser = require('../utils/dbusSignalParser');

/** MAC address validation regex */
const MAC_REGEX = /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/;

/** Audio Sink UUID — used to filter audio devices from non-audio BT devices */
const AUDIO_SINK_UUID = '0000110b';

/** Regex for parsing device lines from bluetoothctl output */
const DEVICE_LINE_REGEX = /^Device ([0-9A-Fa-f:]{17}) (.+)$/;

/** Regex for parsing [NEW] and [CHG] Device lines from scan output.
 *  BlueZ emits [NEW] on first discovery but [CHG] for cached devices.
 *  The [\s\S]*? handles ANSI escapes and readline control chars (\x01\x02)
 *  that bluetoothctl embeds between brackets and text. */
const SCAN_DEVICE_REGEX = /\[[\s\S]*?(?:NEW|CHG)[\s\S]*?\] Device ([0-9A-Fa-f:]{17}) (.+)/;

/** Regex for extracting MAC from D-Bus BlueZ device path */
const DBUS_MAC_REGEX = /dev_([0-9A-F]{2}_[0-9A-F]{2}_[0-9A-F]{2}_[0-9A-F]{2}_[0-9A-F]{2}_[0-9A-F]{2})/i;

/** Debounce delay for D-Bus device property signals (ms) */
const DEVICE_DEBOUNCE_MS = 500;

class BluetoothService extends EventEmitter {
  constructor() {
    super();
    this._scanProc = null;
    this._pairProc = null;
    this._discoveredAddresses = new Set();

    // D-Bus device state monitor
    this._deviceMonitor = null;
    this._deviceSignalParser = null;
    this._cachedDeviceStates = new Map(); // address → { connected, paired, name }
    this._deviceDebounceTimers = new Map(); // address → timeoutId
    this._connectInFlight = new Set(); // addresses with an orchestrator-initiated connect running
  }

  /**
   * Initialize the Bluetooth service
   * @returns {Promise<void>}
   */
  async init() {
    const available = await this.checkHealth();
    if (available) {
      logger.info('Bluetooth service initialized — adapter available');
      this.startDeviceMonitor();
    } else {
      logger.warn('Bluetooth service initialized — no adapter or adapter powered off');
    }
  }

  /**
   * On-demand health check. Re-probes adapter availability and reports to registry.
   * If devices are connected, also verifies that PipeWire has BT audio sinks.
   * @returns {Promise<boolean>} true if adapter is powered on
   */
  async checkHealth() {
    const available = await this.isAvailable();
    if (!available) {
      registry.report('bluetooth', 'down', 'No adapter or adapter powered off');
      return false;
    }

    // Check if connected devices have PipeWire sinks
    const connectedDevices = [...this._cachedDeviceStates.entries()]
      .filter(([, state]) => state.connected);

    if (connectedDevices.length === 0) {
      registry.report('bluetooth', 'healthy', 'Adapter available (no devices connected)');
      return true;
    }

    // Verify PipeWire has BT sinks for connected devices
    try {
      const sinkList = await this._execFile('pactl', ['list', 'sinks', 'short']);
      const hasBtSink = sinkList.includes('bluez_output');

      if (hasBtSink) {
        registry.report('bluetooth', 'healthy', 'Adapter available, BT audio active');
      } else {
        registry.report('bluetooth', 'healthy',
          `Adapter available, ${connectedDevices.length} device(s) connected but no PipeWire sink`);
        logger.warn('BT device connected but no PipeWire audio sink', {
          devices: connectedDevices.map(([addr, s]) => ({ address: addr, name: s.name })),
        });
      }
    } catch {
      registry.report('bluetooth', 'healthy', 'Adapter available (PipeWire check failed)');
    }

    return true;
  }

  /**
   * Check if a Bluetooth adapter is available and powered on
   * @returns {Promise<boolean>}
   */
  async isAvailable() {
    try {
      const stdout = await this._execFile('bluetoothctl', ['show']);
      return /Powered:\s*yes/i.test(stdout);
    } catch {
      return false;
    }
  }

  /**
   * Get detailed adapter status
   * @returns {Promise<Object|null>} Adapter status or null if unavailable
   */
  async getAdapterStatus() {
    try {
      const stdout = await this._execFile('bluetoothctl', ['show']);

      const addressMatch = stdout.match(/Controller ([0-9A-Fa-f:]{17})/);
      const address = addressMatch ? addressMatch[1] : null;

      return {
        address,
        powered: /Powered:\s*yes/i.test(stdout),
        discoverable: /Discoverable:\s*yes/i.test(stdout),
        discovering: /Discovering:\s*yes/i.test(stdout),
      };
    } catch (err) {
      logger.error('Failed to get adapter status', { error: err.message });
      return null;
    }
  }

  /**
   * Start scanning for nearby Bluetooth devices.
   * Uses spawn to parse stdout line-by-line for discovered devices.
   * Guards against duplicate scans (Decision D8).
   *
   * @param {number} [timeout] - Scan timeout in seconds (default: config.bluetooth.scanTimeout)
   * @returns {{ alreadyScanning: true }|undefined}
   */
  startScan(timeout) {
    if (this._scanProc) {
      return { alreadyScanning: true };
    }

    const scanTimeout = timeout || config.bluetooth.scanTimeout;
    this._discoveredAddresses = new Set();
    // MACs seen via RSSI/property updates only — resolved after scan ends
    const pendingResolve = new Set();

    this._scanProc = spawn('bluetoothctl', [
      '--timeout',
      String(scanTimeout),
      'scan',
      'on',
    ]);

    logger.info('Bluetooth scan started', { timeout: scanTimeout, pid: this._scanProc.pid });
    this.emit('scan:started', { timeout: scanTimeout });

    // Parse stdout line-by-line for device lines.
    // BlueZ emits [NEW] on first discovery but [CHG] for cached devices.
    // Cached devices often appear ONLY as RSSI/property updates with no name,
    // so we track those MACs and resolve names after the scan completes.
    let buffer = '';
    this._scanProc.stdout.on('data', (data) => {
      buffer += data.toString();
      const lines = buffer.split('\n');
      // Keep the last incomplete line in buffer
      buffer = lines.pop();

      for (const line of lines) {
        const match = line.match(SCAN_DEVICE_REGEX);
        if (match) {
          const address = match[1];
          const name = match[2];

          // Skip CHG lines that are just property updates (RSSI, ManufacturerData, etc.)
          // but track the MAC for post-scan name resolution
          if (/^[0-9A-Fa-f]{2}[:-][0-9A-Fa-f]{2}[:-]/.test(name) ||
            name.startsWith('RSSI:') || name.startsWith('ManufacturerData')) {
            if (!this._discoveredAddresses.has(address)) {
              pendingResolve.add(address);
            }
            continue;
          }

          // Deduplicate within same scan
          if (!this._discoveredAddresses.has(address)) {
            this._discoveredAddresses.add(address);
            pendingResolve.delete(address);
            this.emit('device:discovered', { address, name });
            logger.debug('Device discovered', { address, name });
          }
        }
      }
    });

    this._scanProc.stderr.on('data', (data) => {
      logger.debug('bluetoothctl scan stderr', { data: data.toString() });
    });

    this._scanProc.on('close', (code) => {
      this._scanProc = null;

      // Resolve names for cached devices seen only via RSSI updates,
      // then emit scan:stopped so listeners see all devices before stop
      this._resolveUnnamedDevices(pendingResolve)
        .catch((err) => {
          logger.warn('Error resolving cached devices', { error: err.message });
        })
        .finally(() => {
          logger.info('Bluetooth scan stopped', { exitCode: code });
          this.emit('scan:stopped', { exitCode: code });
        });
    });
  }

  /**
   * Check if a scan is currently active
   * @returns {boolean}
   */
  isScanning() {
    return !!this._scanProc;
  }

  /**
   * Stop an active scan
   * @returns {Promise<void>}
   */
  async stopScan() {
    if (this._scanProc) {
      return new Promise((resolve) => {
        this.once('scan:stopped', () => resolve());
        if (this._scanProc) {
          this._scanProc.kill();
        } else {
          resolve();
        }
      });
    }
    return Promise.resolve();
  }

  /**
   * Get paired devices, filtered by Audio Sink UUID
   * @returns {Promise<Array<{address: string, name: string, connected: boolean}>>}
   */
  async getPairedDevices() {
    return this._getFilteredDevices('Paired');
  }

  /**
   * Get connected devices, filtered by Audio Sink UUID
   * @returns {Promise<Array<{address: string, name: string, connected: boolean}>>}
   */
  async getConnectedDevices() {
    return this._getFilteredDevices('Connected');
  }

  /**
   * Check if a device is an audio device (has Audio Sink UUID 0000110b)
   * @param {string} address - MAC address
   * @returns {Promise<boolean>}
   */
  async isAudioDevice(address) {
    this._validateMAC(address);

    try {
      const stdout = await this._execFile('bluetoothctl', ['info', address]);
      return stdout.includes(AUDIO_SINK_UUID);
    } catch {
      return false;
    }
  }

  /**
   * Pair a device using NoInputNoOutput agent, then trust it.
   * Uses a single interactive bluetoothctl session to avoid BlueZ cache
   * eviction — discovered devices are flushed when scan exits, so scan +
   * pair + trust must happen within the same process.
   *
   * @param {string} address - Bluetooth MAC address
   * @returns {Promise<void>}
   */
  async pairDevice(address) {
    this._validateMAC(address);

    if (this._pairProc) {
      throw new Error('Pairing already in progress');
    }

    // Stop scan and WAIT for it to fully exit/resolve cached devices
    // This prevents "org.bluez.Error.InProgress"
    await this.stopScan();

    // Small buffer to let BlueZ settle
    await new Promise(resolve => setTimeout(resolve, 500));

    logger.info('Pairing device', { address });

    try {
      await this._pairInteractive(address);

      // Resolve device name now that it's permanently in BlueZ cache
      const name = await this._getDeviceName(address);
      logger.info('Device paired and trusted', { address, name });
      this.emit('device:paired', { address, name });

      // Auto-connect — for speakers, pair without connect is useless
      try {
        this._connectInFlight.add(address);
        try {
          await this._execFile('bluetoothctl', ['connect', address]);
        } finally {
          this._connectInFlight.delete(address);
        }
        // Best-effort: verify A2DP profile was selected
        await this._verifyA2DPProfile(address);
        logger.info('Device auto-connected after pair', { address, name });
        this.emit('device:connected', { address, name });
      } catch (err) {
        logger.warn('Auto-connect after pair failed (connect manually)', {
          address, error: err.message,
        });
      }
    } finally {
      // Ensure _pairProc is cleared even if something throws unexpectedly
      // (Though _pairInteractive should handle its own cleanup)
      if (this._pairProc) {
        this._pairProc.kill();
        this._pairProc = null;
      }
    }
  }

  /**
   * Connect to a paired device. Verifies A2DP profile after connect.
   * @param {string} address - MAC address
   * @returns {Promise<void>}
   */
  async connectDevice(address) {
    this._validateMAC(address);

    logger.info('Connecting to device', { address });
    this._connectInFlight.add(address);
    try {
      await this._execFile('bluetoothctl', ['connect', address]);
    } finally {
      this._connectInFlight.delete(address);
    }
    const name = await this._getDeviceName(address);

    // Best-effort: verify A2DP profile was selected by WirePlumber
    await this._verifyA2DPProfile(address);

    logger.info('Device connected', { address, name });

    this.emit('device:connected', { address, name });
  }

  /**
   * Verify that a connected device is using an A2DP profile (not HFP/HSP).
   * Logs a warning if the device ended up on a headset profile, which would
   * produce mono 16kHz audio. Does NOT force a profile change — WirePlumber
   * config should handle profile selection correctly.
   * @param {string} address - Bluetooth MAC address
   */
  async _verifyA2DPProfile(address) {
    const cardName = `bluez_card.${address.replace(/:/g, '_')}`;
    try {
      const stdout = await this._execFile('pactl', ['list', 'cards']);
      // Find the active profile for this card
      const cardIdx = stdout.indexOf(cardName);
      if (cardIdx === -1) return; // Card not in PipeWire yet (normal during connect)

      const afterCard = stdout.slice(cardIdx);
      const activeMatch = afterCard.match(/Active Profile:\s*(.+)/);
      if (!activeMatch) return;

      const activeProfile = activeMatch[1].trim();
      if (activeProfile.startsWith('a2dp-sink')) {
        logger.debug('BT device on A2DP profile', { address, profile: activeProfile });
      } else {
        logger.warn('BT device not on A2DP profile — audio may be mono/low quality', {
          address,
          activeProfile,
          expected: 'a2dp-sink*',
        });
      }
    } catch (err) {
      logger.debug('Could not verify A2DP profile (non-fatal)', {
        address, error: err.message,
      });
    }
  }

  /**
   * Disconnect from a device
   * @param {string} address - MAC address
   * @returns {Promise<void>}
   */
  async disconnectDevice(address) {
    this._validateMAC(address);

    logger.info('Disconnecting device', { address });
    await this._execFile('bluetoothctl', ['disconnect', address]);
    logger.info('Device disconnected', { address });

    this.emit('device:disconnected', { address });
  }

  /**
   * Remove (unpair) a device
   * @param {string} address - MAC address
   * @returns {Promise<void>}
   */
  async unpairDevice(address) {
    this._validateMAC(address);

    logger.info('Removing device', { address });
    await this._execFile('bluetoothctl', ['remove', address]);
    logger.info('Device removed', { address });

    this.emit('device:unpaired', { address });
  }

  /**
   * Get current bluetooth state snapshot.
   * Uses cached device state (sync) to avoid shelling out to bluetoothctl.
   * @returns {{scanning: boolean, pairedDevices: Array, connectedDevices: Array}}
   */
  getState() {
    const pairedDevices = [];
    const connectedDevices = [];
    for (const [address, state] of this._cachedDeviceStates) {
      const device = { address, name: state.name || address, connected: state.connected };
      if (state.paired) pairedDevices.push(device);
      if (state.connected) connectedDevices.push(device);
    }
    return {
      available: registry.isHealthy('bluetooth'),
      scanning: this.isScanning(),
      pairedDevices,
      connectedDevices,
    };
  }

  /**
   * Kill active scan process, prevent orphaned processes on shutdown
   */
  cleanup() {
    this.stopDeviceMonitor();
    if (this._scanProc) {
      this._scanProc.kill();
      this._scanProc = null;
      this.emit('scan:stopped', { exitCode: null });
    }
    if (this._pairProc) {
      this._pairProc.kill();
      this._pairProc = null;
    }
    logger.info('Bluetooth service cleaned up');
  }

  /**
   * Full reset for tests: kill processes, remove listeners, reset state
   */
  reset() {
    this.cleanup();
    this.removeAllListeners();
    this._discoveredAddresses = new Set();
    this._cachedDeviceStates = new Map();
    this._connectInFlight = new Set();
    registry.report('bluetooth', 'down', 'Reset');
  }

  // ── D-Bus Device State Monitor ──

  /**
   * Start monitoring BlueZ device property changes via dbus-monitor.
   * Detects external connect/disconnect/pair events and emits domain events.
   */
  startDeviceMonitor() {
    if (this._deviceMonitor) return;

    // Pre-seed device state cache (non-blocking) so the first signal
    // per device doesn't require a bluetoothctl info shell-out for name resolution.
    // Fire-and-forget: monitor starts immediately, cache populates async (~10ms).
    this._preSeedDeviceCache();

    const matchRule = "type='signal',sender='org.bluez',interface='org.freedesktop.DBus.Properties',member='PropertiesChanged'";

    this._deviceMonitor = new ProcessMonitor({
      command: 'dbus-monitor',
      args: ['--system', '--monitor', matchRule],
      label: 'bluez-dbus-monitor',
      pidFile: '/tmp/aln-pm-bluez-dbus-monitor.pid',
    });

    this._deviceSignalParser = new DbusSignalParser();

    this._deviceMonitor.on('line', (line) => {
      this._deviceSignalParser.feedLine(line);
    });

    this._deviceSignalParser.on('signal', (signal) => {
      this._handleDeviceSignal(signal);
    });

    this._deviceMonitor.start();
    logger.info('BlueZ D-Bus device monitor started', {
      preSeedDevices: this._cachedDeviceStates.size,
    });
  }

  /**
   * Pre-seed device state cache from paired devices (async, non-blocking).
   * Called from startDeviceMonitor() as fire-and-forget.
   * @private
   */
  async _preSeedDeviceCache() {
    try {
      const paired = await this.getPairedDevices();
      for (const device of paired) {
        // Only seed if not already set (manual pre-seed in tests takes priority)
        if (!this._cachedDeviceStates.has(device.address)) {
          this._cachedDeviceStates.set(device.address, {
            connected: device.connected || false,
            paired: true,
            name: device.name || null,
          });
        }
      }
    } catch {
      // Non-fatal — cache starts empty, names resolved on first signal
    }
  }

  /** Stop the D-Bus device monitor. Pending incomplete signals are discarded. */
  stopDeviceMonitor() {
    // Clear debounce timers first to prevent flush-triggered timers outliving cleanup
    for (const timer of this._deviceDebounceTimers.values()) {
      clearTimeout(timer);
    }
    this._deviceDebounceTimers.clear();

    if (this._deviceMonitor) {
      this._deviceMonitor.stop();
      this._deviceMonitor = null;
    }
    if (this._deviceSignalParser) {
      // Cancel the parser's idle-flush timer and drop any partial message
      this._deviceSignalParser.dispose();
      this._deviceSignalParser = null;
    }
  }

  /**
   * Handle a parsed D-Bus signal from the BlueZ monitor.
   * Filters for org.bluez.Device1 PropertiesChanged, debounces, and emits events on delta.
   * @private
   */
  _handleDeviceSignal(signal) {
    if (signal.changedInterface !== 'org.bluez.Device1') return;

    const address = this._extractMacFromPath(signal.path);
    if (!address) return;

    // Debounce per-device (BlueZ is chatty — RSSI, name, etc.)
    if (this._deviceDebounceTimers.has(address)) {
      clearTimeout(this._deviceDebounceTimers.get(address));
    }

    const properties = signal.properties || {};
    this._deviceDebounceTimers.set(address, setTimeout(async () => {
      this._deviceDebounceTimers.delete(address);
      await this._processDevicePropertyChange(address, properties);
    }, DEVICE_DEBOUNCE_MS));
  }

  /**
   * Process debounced device property changes and emit events on delta.
   * @private
   */
  async _processDevicePropertyChange(address, properties) {
    const cached = this._cachedDeviceStates.get(address) || { connected: false, paired: false, name: null };

    // Resolve device name if not cached
    let name = cached.name;
    if (!name) {
      name = await this._getDeviceName(address);
    }

    let changed = false;

    if ('Connected' in properties && properties.Connected !== cached.connected) {
      cached.connected = properties.Connected;
      changed = true;

      const eventType = properties.Connected ? 'device:connected' : 'device:disconnected';
      this.emit(eventType, { address, name });
      logger.info(`BlueZ monitor: ${eventType}`, { address, name });

      if (properties.Connected && cached.paired && !this._connectInFlight.has(address)) {
        this._completeInboundLink(address, name);
      }
    }

    if ('Paired' in properties && properties.Paired !== cached.paired) {
      cached.paired = properties.Paired;
      changed = true;

      const eventType = properties.Paired ? 'device:paired' : 'device:unpaired';
      this.emit(eventType, { address, name });
      logger.info(`BlueZ monitor: ${eventType}`, { address, name });
    }

    if (changed) {
      cached.name = name;
      this._cachedDeviceStates.set(address, cached);
    }
  }

  /**
   * Complete the audio profiles on a link the DEVICE opened (speaker
   * self-reconnect after power-on / link loss).
   *
   * The orchestrator is the A2DP SOURCE, and the source is responsible for
   * opening the stream. Nothing else does it on an inbound BR/EDR link: BlueZ
   * never initiates profiles for incoming connections, and PipeWire's
   * bluez5.auto-connect only runs once at WirePlumber start-up. Left alone, the
   * W-KING X10 SDP-searches for HFP AG, gets nothing, and the idle link is
   * dropped by the kernel ~9 s later (2026-09-20 show). Device1.Connect on the
   * already-linked device connects the missing profiles in ~200 ms.
   *
   * Best effort: failures are logged, never thrown. Orchestrator-initiated
   * connects are excluded via _connectInFlight (their Connected=true signal is
   * the link we are already completing).
   * @private
   */
  async _completeInboundLink(address, name) {
    this._connectInFlight.add(address);
    try {
      if (await this._hasPipeWireSink(address)) {
        logger.info('Inbound link already carries audio profiles — nothing to do', { address, name });
        return;
      }
      logger.info('Inbound link from paired device — completing audio profiles', { address, name });
      try {
        await this._execFile('bluetoothctl', ['connect', address]);
      } catch (err) {
        // BlueZ refuses Connect on a device whose profiles are already up
        // (org.bluez.Error.AlreadyConnected). If the sink is there now, the
        // remote side finished on its own — that is success, not a failure.
        if (await this._hasPipeWireSink(address)) {
          logger.info('Inbound link completed by the remote side', { address, name });
          return;
        }
        logger.warn('Inbound link completion failed', { address, name, error: err.message });
        return;
      }
      await this._verifyA2DPProfile(address);
      logger.info('Inbound link completed — audio profiles connected', { address, name });
    } finally {
      this._connectInFlight.delete(address);
    }
  }

  /**
   * Does PipeWire currently expose a sink for this device (bluez_output.<MAC>.*)?
   * @private
   */
  async _hasPipeWireSink(address) {
    try {
      const sinks = await this._execFile('pactl', ['list', 'sinks', 'short']);
      return sinks.includes(`bluez_output.${address.replace(/:/g, '_')}`);
    } catch {
      return false;
    }
  }

  /**
   * Extract MAC address from D-Bus BlueZ device path.
   * @param {string} path - D-Bus path (e.g., /org/bluez/hci0/dev_AA_BB_CC_DD_EE_FF)
   * @returns {string|null} MAC address (e.g., AA:BB:CC:DD:EE:FF) or null
   */
  _extractMacFromPath(path) {
    const match = path.match(DBUS_MAC_REGEX);
    if (!match) return null;
    return match[1].replace(/_/g, ':');
  }

  // ── Private helpers ──

  /**
   * Look up names for MAC addresses seen during scan only as RSSI/property updates.
   * BlueZ caches device names from prior scans but only emits RSSI updates for
   * them in subsequent scans — the name never appears in scan output.
   * @param {Set<string>} addresses - MAC addresses to resolve
   * @returns {Promise<void>}
   * @private
   */
  async _resolveUnnamedDevices(addresses) {
    if (addresses.size === 0) return;

    logger.debug('Resolving cached devices from scan', { count: addresses.size });

    for (const address of addresses) {
      if (this._discoveredAddresses.has(address)) continue;

      try {
        const info = await this._execFile('bluetoothctl', ['info', address]);
        const nameMatch = info.match(/^\s*Name:\s*(.+)$/m);
        if (nameMatch) {
          const name = nameMatch[1].trim();
          this._discoveredAddresses.add(address);
          this.emit('device:discovered', { address, name });
          logger.debug('Resolved cached device', { address, name });
        }
      } catch {
        logger.debug('Could not resolve device', { address });
      }
    }
  }

  /**
   * Get device name from BlueZ cache via bluetoothctl info
   * @param {string} address - MAC address
   * @returns {Promise<string|null>} Device name or null
   * @private
   */
  async _getDeviceName(address) {
    try {
      const info = await this._execFile('bluetoothctl', ['info', address]);
      const nameMatch = info.match(/^\s*Name:\s*(.+)$/m);
      return nameMatch ? nameMatch[1].trim() : null;
    } catch {
      return null;
    }
  }

  /**
   * Run scan + pair + trust in a single interactive bluetoothctl session.
   * BlueZ evicts unpaired devices from cache when StopDiscovery is sent
   * (i.e. when a scan process exits), so a separate-process pair always
   * gets "not available". Keeping one session avoids this.
   *
   * State machine: scan → discover → pair → trust → done
   *
   * @param {string} address - MAC address to pair
   * @returns {Promise<void>}
   * @private
   */
  _pairInteractive(address) {
    // connectTimeout for pair + 12s buffer for scan discovery
    const timeout = (config.bluetooth.connectTimeout + 12) * 1000;

    return new Promise((resolve, reject) => {
      const proc = spawn('bluetoothctl', ['--agent', 'NoInputNoOutput']);
      this._pairProc = proc;

      let buffer = '';
      let settled = false;
      let state = 'scan'; // scan → discover → pair → trust
      let stateOffset = 0;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this._pairProc = null;
          proc.kill();
          reject(new Error(`Pair timeout for ${address} (phase: ${state})`));
        }
      }, timeout);

      let discoverTimer = null;

      const transition = (newState) => {
        state = newState;
        stateOffset = buffer.length;
      };

      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (discoverTimer) clearTimeout(discoverTimer);
        this._pairProc = null;
        try {
          proc.stdin.write('scan off\n');
          proc.stdin.write('exit\n');
        } catch { /* stdin may be closed */ }
        setTimeout(() => { try { proc.kill(); } catch { /* already dead */ } }, 1000);
        if (err) reject(err);
        else resolve();
      };

      const addrPattern = address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      proc.stdout.on('data', (data) => {
        buffer += data.toString();
        // Strip ANSI escape codes for reliable pattern matching
        const recent = buffer.slice(stateOffset)
          .replace(/\x1b\[[0-9;]*[a-zA-Z]|\x01|\x02/g, '');

        switch (state) {
          case 'scan':
            if (/Discovery started/i.test(recent)) {
              transition('discover');
              // If device not discovered within 8s, attempt pair anyway
              // (it might already be in BlueZ cache from a prior scan)
              discoverTimer = setTimeout(() => {
                if (state === 'discover' && !settled) {
                  logger.debug('Discovery timeout, attempting pair anyway', { address });
                  transition('pair');
                  proc.stdin.write(`pair ${address}\n`);
                }
              }, 8000);
            }
            break;

          case 'discover':
            if (new RegExp(`Device ${addrPattern}`, 'i').test(recent)) {
              clearTimeout(discoverTimer);
              logger.debug('Device discovered in scan, pairing', { address });
              transition('pair');
              proc.stdin.write(`pair ${address}\n`);
            }
            break;

          case 'pair':
            if (/Pairing successful/i.test(recent)) {
              logger.debug('Pair successful, trusting device', { address });
              transition('trust');
              proc.stdin.write(`trust ${address}\n`);
            } else if (/AlreadyExists/i.test(recent)) {
              logger.debug('Already paired, trusting device', { address });
              transition('trust');
              proc.stdin.write(`trust ${address}\n`);
            } else if (/Failed to pair|org\.bluez\.Error/i.test(recent)) {
              const errMatch = recent.match(
                /(?:Failed to pair|org\.bluez\.Error\.\w+)[^\n]*/
              );
              finish(new Error(
                errMatch ? errMatch[0].trim() : `Failed to pair ${address}`
              ));
            } else if (/not available/i.test(recent)) {
              finish(new Error(`Device ${address} not available for pairing`));
            }
            break;

          case 'trust':
            if (/trust succeeded|Trusted: yes/i.test(recent)) {
              finish(null);
            }
            break;
        }
      });

      proc.stderr.on('data', (data) => {
        logger.debug('bluetoothctl pair stderr', { data: data.toString() });
      });

      proc.on('close', (code) => {
        finish(new Error(
          `bluetoothctl exited (code ${code}) before pair completed`
        ));
      });

      // Start scan to populate BlueZ device cache
      proc.stdin.write('scan on\n');
    });
  }

  /**
   * Validate MAC address format
   * @param {string} address
   * @throws {Error} If MAC address is invalid
   * @private
   */
  _validateMAC(address) {
    if (!MAC_REGEX.test(address)) {
      throw new Error(`Invalid MAC address: ${address}`);
    }
  }

  /**
   * Promise wrapper around child_process.execFile
   * @param {string} cmd
   * @param {string[]} args
   * @returns {Promise<string>} stdout
   * @private
   */
  _execFile(cmd, args) {
    return execFileAsync(cmd, args, config.bluetooth.connectTimeout * 1000);
  }

  /**
   * Get devices filtered by Audio Sink UUID
   * @param {string} filter - 'Paired' or 'Connected'
   * @returns {Promise<Array>}
   * @private
   */
  async _getFilteredDevices(filter) {
    try {
      const stdout = await this._execFile('bluetoothctl', ['devices', filter]);

      if (!stdout.trim()) {
        return [];
      }

      const lines = stdout.trim().split('\n');
      const devices = [];

      for (const line of lines) {
        const match = line.match(DEVICE_LINE_REGEX);
        if (match) {
          const address = match[1];
          const name = match[2];

          // Fetch device info once — check both Audio Sink UUID and connected status
          try {
            const info = await this._execFile('bluetoothctl', ['info', address]);
            const isAudio = info.includes(AUDIO_SINK_UUID);

            if (isAudio) {
              const connected = /Connected:\s*yes/i.test(info);
              devices.push({ address, name, connected });
            }
          } catch {
            // Device info unavailable, skip it
            logger.debug('Could not get info for device', { address });
          }
        }
      }

      return devices;
    } catch (err) {
      logger.error(`Failed to get ${filter} devices`, { error: err.message });
      return [];
    }
  }
}

// Export singleton instance
module.exports = new BluetoothService();
