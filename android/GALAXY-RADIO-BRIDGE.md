# AI Galaxy Android Radio Bridge

**Status:** native BLE discovery slice implemented in source; not yet build- or
device-qualified as a GAL-NET transport.

## Capacitor plugin

`com.aigalaxy.game.GalaxyRadioPlugin` is registered by `MainActivity` and
exposes these native methods to a Capacitor client through `android/GalaxyRadio.js`:

- `capabilities()`: Android API level, BLE/Classic/Wi-Fi Direct hardware
  presence, Bluetooth enabled state and runtime permission state.
- `requestRadioPermissions()`: requests Android 12+ scan/connect permissions
  or pre-Android-12 fine-location permission.
- `startBleDiscovery({durationMs})`: scans for the Galaxy service UUID
  `a16a0001-7135-5660-9a11-000000000001` for a bounded 1–60 second interval.
- `stopBleDiscovery()`: stops scanning and releases scan callbacks.

Events:

- `blePeerDiscovered`: device address, optional name, RSSI, service UUID and
  monotonic scan timestamp.
- `bleScanError`: platform scan failure code.
- `bleScanStopped`: bounded scan completion.

The Android manifest declares BLE permissions with Android-version limits.
BLE hardware is optional; absence of BLE must not prevent app startup. The JS facade uses `registerPlugin('GalaxyRadio')`; the Android app must include a compatible `@capacitor/core` runtime before it can be imported.

## Security and capability boundary

This code is discovery-only. It does **not** connect to GATT peers, advertise a
Galaxy node, send or receive GAL-NET frames, bind a radio endpoint to a verified
`NodeIdentity`, or register a BLE adapter with `TransportManager`.
Device addresses and names are discovery hints, never node identities or trust
credentials. No BLE data transport availability is advertised.

Before promotion to a GAL-NET adapter, the next implementation must add:

1. bounded GATT service/characteristic framing and message fragmentation;
2. peer node identity exchange and cryptographic binding to the existing
   authenticated SecureChannel;
3. bounded reassembly, replay/deduplication, backpressure and cancellation;
4. permission revocation, adapter shutdown, disconnect and reconnect handling;
5. physical-device tests on supported Android API levels.

## Build qualification blocker

The tracked Android scaffold currently references generated
`capacitor.settings.gradle` and `capacitor.build.gradle` files that are not
present in the branch tree, and the tracked root `package.json` does not declare
the Capacitor packages. Therefore this commit is source-level integration only;
no successful Gradle build or device scan is claimed. Restore/sync the Capacitor
application toolchain before build qualification. This does not block the
Node.js IP/UDP GAL-NET runtime.