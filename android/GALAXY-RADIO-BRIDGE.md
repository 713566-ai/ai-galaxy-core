# AI Galaxy Android Radio Bridge

**Status:** BLE GATT server/client and bounded frame I/O are implemented in
source. Android build qualification and physical-device interoperability remain
unverified. BLE is not yet registered as an active GAL-NET transport.

## Capacitor plugin

`com.aigalaxy.game.GalaxyRadioPlugin` is registered by `MainActivity` and
exposes these native methods to a Capacitor client through
`android/GalaxyRadio.js`:

- `capabilities()`: Android API level, BLE/Classic/Wi-Fi Direct hardware,
  Bluetooth state, permission state, GATT server/advertising state and ready
  GATT peer count.
- `requestRadioPermissions()`: Android 12+ scan/connect/advertise permissions
  or pre-Android-12 fine-location permission for discovery.
- `startBleDiscovery({durationMs})` / `stopBleDiscovery()`: bounded scan for
  the Galaxy service UUID
  `a16a0001-7135-5660-9a11-000000000001`.
- `startGattServer()` / `stopGattServer()`: starts or closes the Galaxy
  primary GATT service and advertises its service UUID.
- `connectGatt({address})` / `disconnectGatt({address})`: connects to a
  discovered peer, negotiates an MTU, discovers the Galaxy service and enables
  TX notifications before reporting the connection ready.
- `sendGattFrame({address, value})`: sends one bounded base64 frame over the
  connected GATT client write path or an enabled GATT server notification path.

The Galaxy service exposes two characteristics:

- RX: `a16a0002-7135-5660-9a11-000000000002`, write/write-without-response.
- TX: `a16a0003-7135-5660-9a11-000000000003`, notify with the standard CCCD.

Events:

- `blePeerDiscovered`: device address, optional name, RSSI, service UUID and
  monotonic scan timestamp.
- `bleScanError`, `bleScanStopped`.
- `gattServerStarted`, `gattServerError`.
- `gattPeerConnected`, `gattPeerReady`, `gattPeerDisconnected`.
- `gattFrameReceived`: source address, negotiated MTU and one base64 frame.

The Android manifest declares version-scoped Bluetooth permissions. BLE
hardware is optional; absence of BLE must not prevent app startup. Advertising,
GATT connection and data transfer are explicit calls; the plugin does not
connect to discovered devices automatically.

## Bounded frame protocol and adapter

`galaxy-vnext/agents/network/bleFrameCodec.js` implements a versioned 16-byte
frame header with message ID, fragment index/count and total payload length.
The codec bounds messages to 32 KiB and 512 fragments, validates metadata,
supports out-of-order fragments and rejects conflicting duplicates. Reassembly
is bounded to 32 concurrent messages / 256 KiB by default and expires partial
messages after 10 seconds.

The Android bridge limits individual frames to 512 bytes, uses the negotiated
ATT MTU, and bounds each per-peer write queue to 128 frames. Client writes are
serialized until the GATT callback confirms completion; server notifications
are serialized until `onNotificationSent`. Disconnect and plugin teardown
release pending operations and partial reassembly state.

`galaxy-vnext/agents/network/bleGattTransportAdapter.js` is an optional
TransportManager adapter boundary. It requires an injected secure-channel
provider that supplies authenticated encrypt/decrypt operations,
`isPeerAuthenticated(nodeId, address)`, and the explicit
`identityBindingVerified === true` qualification marker. Without that provider
the adapter remains unavailable and refuses sends. The adapter is not wired
into the production Composition Root or standalone runtime yet.

## Security and capability boundary

The GATT bridge transports opaque frames only. Bluetooth MAC addresses and
device names are discovery/routing hints, never GAL-NET identities or trust
credentials. GATT encryption/pairing is not treated as the GAL-NET security
layer. The adapter must use the existing GAL-NET cryptographic identity and
authenticated session before accepting or sending application data.

Current native capabilities deliberately keep
`bleDataTransportAvailable: false`. No production BLE adapter is registered
with `TransportManager` until the identity/session provider is implemented,
cryptographically bound to `NodeIdentity`, integrated and independently
verified. The JS adapter's injectable provider contract is not itself evidence
that this binding has been completed.

## Build qualification blocker

The tracked Android scaffold references generated
`capacitor.settings.gradle` and `capacitor.build.gradle` files that are not
present in the branch tree, and the tracked root package does not declare the
Capacitor packages. Therefore the Java plugin and JS bridge are source-level
implementation only: no successful Gradle build, phone scan, GATT connection,
or physical BLE interoperability test is claimed. Restore/sync the Capacitor
application toolchain and run API-level/device tests before enabling the
transport. This does not block the existing Node.js IP/UDP GAL-NET runtime.
