import { Capacitor, registerPlugin } from '@capacitor/core';
import './style.css';

const GalaxyRadio = registerPlugin('GalaxyRadio');
const $ = (id) => document.getElementById(id);
const peers = new Map();
const connectedPeers = new Set();
const listeners = [];
const isNative = Capacitor.isNativePlatform();

function log(message, detail) {
  const item = document.createElement('li');
  const time = new Date().toLocaleTimeString();
  item.textContent = detail === undefined
    ? time + ' · ' + message
    : time + ' · ' + message + ' · ' + JSON.stringify(detail);
  $('log').prepend(item);
  while ($('log').children.length > 120) $('log').lastElementChild.remove();
}

function showCapabilities(value) {
  $('capabilities').textContent = JSON.stringify(value, null, 2);
}

function renderPeers() {
  const root = $('peers');
  root.replaceChildren();
  if (peers.size === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No peers discovered yet.';
    root.append(empty);
    return;
  }
  for (const peer of peers.values()) {
    const row = document.createElement('div');
    row.className = 'peer';
    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = peer.name || 'Unnamed BLE device';
    const meta = document.createElement('small');
    meta.textContent = peer.address + (Number.isFinite(peer.rssi) ? ' · RSSI ' + peer.rssi : '');
    info.append(name, meta);
    const connect = document.createElement('button');
    connect.className = 'secondary';
    const connected = connectedPeers.has(peer.address);
    connect.textContent = connected ? 'Disconnect' : 'Connect';
    connect.addEventListener('click', () => runAction(() =>
      connected ? disconnectPeer(peer.address) : connectPeer(peer.address)));
    row.append(info, connect);
    root.append(row);
  }
}

async function callRadio(method, args) {
  if (!isNative) throw new Error('Open this console in the Android application to access GalaxyRadio.');
  const fn = GalaxyRadio[method];
  if (typeof fn !== 'function') throw new Error('GalaxyRadio method is unavailable: ' + method);
  return fn.call(GalaxyRadio, args || {});
}

async function refreshCapabilities() {
  try {
    const value = await callRadio('capabilities');
    showCapabilities(value);
    log('Capabilities refreshed', {
      ble: value.bleDiscoveryAvailable,
      gatt: value.bleGattAvailable,
      secureTransport: value.bleDataTransportAvailable,
    });
  } catch (error) {
    showCapabilities({ nativePlatform: isNative, available: false, error: error.message });
  }
}

async function requestPermissions() {
  const result = await callRadio('requestRadioPermissions');
  log('Radio permission result', result);
  await refreshCapabilities();
  return result;
}

async function startScan() {
  const permission = await requestPermissions();
  if (permission && permission.granted === false) throw new Error('Bluetooth permissions were not granted.');
  const result = await callRadio('startBleDiscovery', { durationMs: 15000 });
  log('BLE discovery started', result);
}

async function startServer() {
  const permission = await requestPermissions();
  if (permission && permission.granted === false) throw new Error('Bluetooth permissions were not granted.');
  const result = await callRadio('startGattServer');
  log('GATT server start requested', result);
  await refreshCapabilities();
}

async function connectPeer(address) {
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(address)) {
    throw new Error('Enter a valid Bluetooth address.');
  }
  const permission = await requestPermissions();
  if (permission && permission.granted === false) throw new Error('Bluetooth permissions were not granted.');
  const result = await callRadio('connectGatt', { address });
  connectedPeers.add(address);
  if (!peers.has(address)) peers.set(address, { address, name: 'Manual connection' });
  renderPeers();
  log('GATT peer ready', result);
  await refreshCapabilities();
}

async function disconnectPeer(address) {
  const result = await callRadio('disconnectGatt', { address });
  connectedPeers.delete(address);
  renderPeers();
  log('GATT peer disconnected by operator', result);
  await refreshCapabilities();
}

async function runAction(action) {
  try {
    await action();
  } catch (error) {
    log('Action failed', { message: error.message, code: error.code || null });
  }
}

$('refresh').addEventListener('click', () => runAction(refreshCapabilities));
$('permissions').addEventListener('click', () => runAction(requestPermissions));
$('start-scan').addEventListener('click', () => runAction(startScan));
$('stop-scan').addEventListener('click', () => runAction(async () => {
  const result = await callRadio('stopBleDiscovery');
  log('BLE discovery stopped', result);
}));
$('start-server').addEventListener('click', () => runAction(startServer));
$('stop-server').addEventListener('click', () => runAction(async () => {
  const result = await callRadio('stopGattServer');
  log('GATT server stopped', result);
  await refreshCapabilities();
}));
$('manual-connect').addEventListener('submit', (event) => {
  event.preventDefault();
  runAction(() => connectPeer($('address').value.trim()));
});
$('clear-log').addEventListener('click', () => $('log').replaceChildren());

if (isNative) {
  const eventHandlers = {
    blePeerDiscovered: (event) => {
      peers.set(event.address, event);
      renderPeers();
      log('BLE peer discovered', {
        address: event.address, rssi: event.rssi, serviceUuid: event.serviceUuid,
      });
    },
    bleScanError: (event) => log('BLE scan error', event),
    bleScanStopped: () => log('BLE scan stopped'),
    gattServerStarted: (event) => log('GATT server advertising', event),
    gattServerError: (event) => log('GATT server error', event),
    gattPeerConnected: (event) => log('GATT peer connected', event),
    gattPeerReady: (event) => {
      connectedPeers.add(event.address);
      if (!peers.has(event.address)) peers.set(event.address, { address: event.address, name: 'Connected peer' });
      renderPeers();
      log('GATT peer ready', event);
    },
    gattPeerDisconnected: (event) => {
      connectedPeers.delete(event.address);
      renderPeers();
      log('GATT peer disconnected', event);
    },
    gattFrameReceived: (event) => log('Opaque GATT frame received', {
      address: event.address,
      mtu: event.mtu,
      bytes: Math.floor((event.value || '').length * 3 / 4),
    }),
  };
  for (const [name, handler] of Object.entries(eventHandlers)) {
    GalaxyRadio.addListener(name, handler)
      .then((listener) => listeners.push(listener))
      .catch((error) => log('Unable to register ' + name, { message: error.message }));
  }
  refreshCapabilities();
  log('Native radio console ready', { platform: Capacitor.getPlatform() });
} else {
  showCapabilities({
    nativePlatform: false,
    message: 'Build and open the Android app to access the native BLE GATT plugin.',
  });
  log('Web preview mode; native radio APIs are unavailable.');
}

window.addEventListener('beforeunload', () => {
  for (const listener of listeners) listener.remove();
});
