package com.aigalaxy.game;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.util.Base64;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Native Android radio capability/discovery bridge.
 *
 * This initial slice provides BLE discovery only. It deliberately does not
 * register as a GAL-NET data transport until authenticated frame send/receive
 * and identity binding are implemented.
 */
@CapacitorPlugin(
    name = "GalaxyRadio",
    permissions = {
        @Permission(alias = "bluetoothScan", strings = { Manifest.permission.BLUETOOTH_SCAN }),
        @Permission(alias = "bluetoothConnect", strings = { Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = "bluetoothAdvertise", strings = { Manifest.permission.BLUETOOTH_ADVERTISE }),
        @Permission(alias = "fineLocation", strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public final class GalaxyRadioPlugin extends Plugin {
    public static final UUID GALAXY_SERVICE_UUID =
        UUID.fromString("a16a0001-7135-5660-9a11-000000000001");
    public static final UUID GALAXY_RX_CHARACTERISTIC_UUID =
        UUID.fromString("a16a0002-7135-5660-9a11-000000000002");
    public static final UUID GALAXY_TX_CHARACTERISTIC_UUID =
        UUID.fromString("a16a0003-7135-5660-9a11-000000000003");
    private static final UUID CLIENT_CONFIGURATION_UUID =
        UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final int MAX_GATT_FRAME_BYTES = 512;
    private static final int MAX_GATT_QUEUE_PER_PEER = 128;

    private static final class PendingGattWrite {
        final String address;
        final byte[] value;
        final PluginCall call;
        PendingGattWrite(String address, byte[] value, PluginCall call) {
            this.address = address;
            this.value = value;
            this.call = call;
        }
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private BluetoothLeScanner scanner;
    private ScanCallback scanCallback;
    private boolean scanning = false;
    private Runnable scanTimeout;

    private BluetoothGattServer gattServer;
    private BluetoothGattCharacteristic gattRxCharacteristic;
    private BluetoothGattCharacteristic gattTxCharacteristic;
    private BluetoothLeAdvertiser advertiser;
    private AdvertiseCallback advertiseCallback;
    private boolean advertising = false;
    private PluginCall pendingServerStart;
    private final Map<String, BluetoothDevice> serverPeers = new HashMap<>();
    private final Map<String, Integer> peerMtu = new HashMap<>();
    private final Set<String> notificationsEnabled = new HashSet<>();
    private final Set<String> readyClientPeers = new HashSet<>();
    private PendingGattWrite activeServerNotification = null;
    private final Map<String, BluetoothGatt> clientConnections = new HashMap<>();
    private final Map<String, PluginCall> pendingConnectCalls = new HashMap<>();
    private final Map<String, ArrayDeque<PendingGattWrite>> clientWriteQueues = new HashMap<>();
    private final Set<String> clientWriteBusy = new HashSet<>();
    private final ArrayDeque<PendingGattWrite> serverNotifyQueue = new ArrayDeque<>();
    private boolean serverNotifyBusy = false;

    @PluginMethod
    public void capabilities(PluginCall call) {
        BluetoothAdapter adapter = getBluetoothAdapter();
        boolean bleHardware = getContext().getPackageManager()
            .hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE);
        boolean scanPermission = hasRadioPermission("bluetoothScan", Manifest.permission.BLUETOOTH_SCAN);
        boolean connectPermission = hasRadioPermission("bluetoothConnect", Manifest.permission.BLUETOOTH_CONNECT);
        boolean locationPermission = hasRadioPermission("fineLocation", Manifest.permission.ACCESS_FINE_LOCATION);
        boolean advertisePermission = hasRadioPermission("bluetoothAdvertise", Manifest.permission.BLUETOOTH_ADVERTISE);

        JSObject result = new JSObject();
        result.put("platform", "android");
        result.put("apiLevel", Build.VERSION.SDK_INT);
        result.put("bluetoothLe", bleHardware);
        result.put("bluetoothClassic", getContext().getPackageManager()
            .hasSystemFeature(PackageManager.FEATURE_BLUETOOTH));
        result.put("bluetoothEnabled", adapter != null && safeIsEnabled(adapter));
        result.put("bleScanPermission", scanPermission);
        result.put("bleConnectPermission", connectPermission);
        result.put("locationPermission", locationPermission);
        result.put("bleAdvertisePermission", advertisePermission);
        result.put("bleDiscoveryAvailable", bleHardware && adapter != null &&
            safeIsEnabled(adapter) && (Build.VERSION.SDK_INT >= 31
                ? scanPermission && connectPermission : locationPermission));
        Set<String> readyPeers = new HashSet<>(readyClientPeers);
        readyPeers.addAll(notificationsEnabled);
        result.put("bleGattAvailable", (advertising && gattServer != null) || !readyPeers.isEmpty());
        result.put("gattServerRunning", gattServer != null);
        result.put("gattAdvertising", advertising);
        result.put("gattConnectedPeers", readyPeers.size());
        result.put("bleDataTransportAvailable", false);
        result.put("wifiDirectAvailable", getContext().getPackageManager()
            .hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT));
        result.put("supportedServiceUuid", GALAXY_SERVICE_UUID.toString());
        call.resolve(result);
    }

    @PluginMethod
    public void requestRadioPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 31) {
            if (getPermissionState("bluetoothScan") == com.getcapacitor.PermissionState.GRANTED &&
                getPermissionState("bluetoothConnect") == com.getcapacitor.PermissionState.GRANTED &&
                getPermissionState("bluetoothAdvertise") == com.getcapacitor.PermissionState.GRANTED) {
                call.resolve(permissionResult());
                return;
            }
            requestPermissionForAliases(
                new String[] { "bluetoothScan", "bluetoothConnect", "bluetoothAdvertise" },
                call, "radioPermissionsCallback");
        } else {
            if (getPermissionState("fineLocation") == com.getcapacitor.PermissionState.GRANTED) {
                call.resolve(permissionResult());
                return;
            }
            requestPermissionForAlias("fineLocation", call, "radioPermissionsCallback");
        }
    }

    @PermissionCallback
    private void radioPermissionsCallback(PluginCall call) {
        call.resolve(permissionResult());
    }

    private JSObject permissionResult() {
        JSObject result = new JSObject();
        result.put("bleScanPermission", hasRadioPermission("bluetoothScan", Manifest.permission.BLUETOOTH_SCAN));
        result.put("bleConnectPermission", hasRadioPermission("bluetoothConnect", Manifest.permission.BLUETOOTH_CONNECT));
        result.put("bleAdvertisePermission", hasRadioPermission("bluetoothAdvertise", Manifest.permission.BLUETOOTH_ADVERTISE));
        result.put("locationPermission", hasRadioPermission("fineLocation", Manifest.permission.ACCESS_FINE_LOCATION));
        result.put("granted", Build.VERSION.SDK_INT >= 31
            ? result.optBoolean("bleScanPermission") && result.optBoolean("bleConnectPermission") &&
              result.optBoolean("bleAdvertisePermission")
            : result.optBoolean("locationPermission"));
        return result;
    }

    @PluginMethod
    public void startBleDiscovery(PluginCall call) {
        BluetoothAdapter adapter = getBluetoothAdapter();
        if (adapter == null || !getContext().getPackageManager()
            .hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) {
            call.reject("Bluetooth LE is not supported on this device", "galaxy_radio.ble_unavailable");
            return;
        }
        if (!hasRequiredScanPermission()) {
            call.reject("Bluetooth discovery permission is not granted",
                "galaxy_radio.permission_required");
            return;
        }
        if (!safeIsEnabled(adapter)) {
            call.reject("Bluetooth is disabled", "galaxy_radio.bluetooth_disabled");
            return;
        }

        stopScanInternal();
        scanner = adapter.getBluetoothLeScanner();
        if (scanner == null) {
            call.reject("Bluetooth LE scanner is unavailable", "galaxy_radio.scanner_unavailable");
            return;
        }

        List<ScanFilter> filters = new ArrayList<>();
        filters.add(new ScanFilter.Builder()
            .setServiceUuid(new ParcelUuid(GALAXY_SERVICE_UUID))
            .build());
        ScanSettings settings = new ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .setReportDelay(0)
            .build();

        scanCallback = new ScanCallback() {
            @Override
            public void onScanResult(int callbackType, ScanResult result) {
                publishScanResult(result);
            }

            @Override
            public void onBatchScanResults(List<ScanResult> results) {
                for (ScanResult result : results) publishScanResult(result);
            }

            @Override
            public void onScanFailed(int errorCode) {
                stopScanInternal();
                JSObject event = new JSObject();
                event.put("code", errorCode);
                notifyListeners("bleScanError", event);
            }
        };

        try {
            scanner.startScan(filters, settings, scanCallback);
            scanning = true;
            int durationMs = call.getInt("durationMs", 15000);
            durationMs = Math.max(1000, Math.min(durationMs, 60000));
            final int duration = durationMs;
            scanTimeout = () -> {
                stopScanInternal();
                JSObject event = new JSObject();
                event.put("durationMs", duration);
                notifyListeners("bleScanStopped", event);
            };
            handler.postDelayed(scanTimeout, durationMs);

            JSObject response = new JSObject();
            response.put("started", true);
            response.put("durationMs", durationMs);
            response.put("serviceUuid", GALAXY_SERVICE_UUID.toString());
            call.resolve(response);
        } catch (SecurityException error) {
            stopScanInternal();
            call.reject("Bluetooth permission was revoked", "galaxy_radio.permission_required", error);
        } catch (RuntimeException error) {
            stopScanInternal();
            call.reject("Unable to start Bluetooth discovery", "galaxy_radio.scan_start_failed", error);
        }
    }

    @PluginMethod
    public void stopBleDiscovery(PluginCall call) {
        stopScanInternal();
        JSObject response = new JSObject();
        response.put("stopped", true);
        call.resolve(response);
    }

    private void publishScanResult(ScanResult result) {
        if (result == null || result.getDevice() == null) return;
        try {
            JSObject event = new JSObject();
            event.put("address", result.getDevice().getAddress());
            event.put("name", result.getDevice().getName());
            event.put("rssi", result.getRssi());
            event.put("serviceUuid", GALAXY_SERVICE_UUID.toString());
            event.put("timestampNanos", result.getTimestampNanos());
            notifyListeners("blePeerDiscovered", event);
        } catch (SecurityException error) {
            JSObject event = new JSObject();
            event.put("code", "galaxy_radio.permission_revoked");
            notifyListeners("bleScanError", event);
            stopScanInternal();
        }
    }

    private void stopScanInternal() {
        if (scanTimeout != null) {
            handler.removeCallbacks(scanTimeout);
            scanTimeout = null;
        }
        if (scanner != null && scanCallback != null) {
            try {
                scanner.stopScan(scanCallback);
            } catch (SecurityException ignored) {
                // Permission may have been revoked while scanning.
            } catch (RuntimeException ignored) {
                // Scanner can become unavailable during adapter shutdown.
            }
        }
        scanCallback = null;
        scanner = null;
        scanning = false;
    }

    @PluginMethod
    public void startGattServer(PluginCall call) {
        if (!hasRequiredGattServerPermission()) {
            call.reject("Bluetooth connect/advertise permission is not granted",
                "galaxy_radio.permission_required");
            return;
        }
        BluetoothAdapter adapter = getBluetoothAdapter();
        if (adapter == null || !safeIsEnabled(adapter) ||
            !getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) {
            call.reject("Bluetooth LE is unavailable", "galaxy_radio.ble_unavailable");
            return;
        }
        if (gattServer != null && advertising) {
            JSObject result = new JSObject();
            result.put("started", true);
            result.put("alreadyRunning", true);
            result.put("serviceUuid", GALAXY_SERVICE_UUID.toString());
            call.resolve(result);
            return;
        }
        if (gattServer != null) closeGattServerInternal();
        BluetoothManager manager = (BluetoothManager) getContext()
            .getSystemService(Context.BLUETOOTH_SERVICE);
        gattServer = manager == null ? null : manager.openGattServer(getContext(), gattServerCallback);
        if (gattServer == null) {
            call.reject("Unable to open Bluetooth GATT server", "galaxy_radio.gatt_server_unavailable");
            return;
        }
        BluetoothGattService service = new BluetoothGattService(
            GALAXY_SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        gattRxCharacteristic = new BluetoothGattCharacteristic(
            GALAXY_RX_CHARACTERISTIC_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE |
                BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE);
        gattTxCharacteristic = new BluetoothGattCharacteristic(
            GALAXY_TX_CHARACTERISTIC_UUID,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ);
        BluetoothGattDescriptor cccd = new BluetoothGattDescriptor(
            CLIENT_CONFIGURATION_UUID,
            BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE);
        gattTxCharacteristic.addDescriptor(cccd);
        service.addCharacteristic(gattRxCharacteristic);
        service.addCharacteristic(gattTxCharacteristic);
        pendingServerStart = call;
        try {
            if (!gattServer.addService(service)) {
                pendingServerStart = null;
                call.reject("Unable to add Galaxy GATT service", "galaxy_radio.gatt_service_failed");
                closeGattServerInternal();
            }
        } catch (SecurityException error) {
            pendingServerStart = null;
            call.reject("Bluetooth permission was revoked", "galaxy_radio.permission_required", error);
            closeGattServerInternal();
        }
    }

    private final BluetoothGattServerCallback gattServerCallback = new BluetoothGattServerCallback() {
        @Override
        public void onServiceAdded(int status, BluetoothGattService service) {
            if (gattServer == null || service == null ||
                !GALAXY_SERVICE_UUID.equals(service.getUuid())) return;
            if (status != BluetoothGatt.GATT_SUCCESS) {
                if (pendingServerStart != null) {
                    pendingServerStart.reject("Galaxy GATT service registration failed",
                        "galaxy_radio.gatt_service_failed");
                    pendingServerStart = null;
                }
                closeGattServerInternal();
                return;
            }
            startGattAdvertising();
        }

        @Override
        public void onConnectionStateChange(BluetoothDevice device, int status, int newState) {
            if (device == null) return;
            String address = device.getAddress();
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                serverPeers.put(address, device);
                peerMtu.put(address, 23);
                JSObject event = new JSObject();
                event.put("address", address);
                notifyListeners("gattPeerConnected", event);
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                serverPeers.remove(address);
                peerMtu.remove(address);
                notificationsEnabled.remove(address);
                failServerWrites(address, "GATT peer disconnected");
                JSObject event = new JSObject();
                event.put("address", address);
                event.put("status", status);
                notifyListeners("gattPeerDisconnected", event);
            }
        }

        @Override
        public void onMtuChanged(BluetoothDevice device, int mtu) {
            if (device != null) peerMtu.put(device.getAddress(), Math.max(23, Math.min(mtu, 517)));
        }

        @Override
        public void onCharacteristicWriteRequest(BluetoothDevice device, int requestId,
                BluetoothGattCharacteristic characteristic, boolean preparedWrite,
                boolean responseNeeded, int offset, byte[] value) {
            if (device == null || characteristic == null ||
                !GALAXY_RX_CHARACTERISTIC_UUID.equals(characteristic.getUuid()) ||
                preparedWrite || offset != 0 || value == null || value.length == 0 ||
                value.length > MAX_GATT_FRAME_BYTES ||
                value.length > Math.max(20, peerMtu.getOrDefault(device.getAddress(), 23) - 3)) {
                if (responseNeeded && gattServer != null) {
                    gattServer.sendResponse(device, requestId,
                        BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null);
                }
                return;
            }
            if (responseNeeded && gattServer != null) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null);
            }
            publishGattFrame(device.getAddress(), value);
        }

        @Override
        public void onDescriptorWriteRequest(BluetoothDevice device, int requestId,
                BluetoothGattDescriptor descriptor, boolean preparedWrite,
                boolean responseNeeded, int offset, byte[] value) {
            if (device == null || descriptor == null ||
                !CLIENT_CONFIGURATION_UUID.equals(descriptor.getUuid()) ||
                preparedWrite || offset != 0 || value == null || gattServer == null) {
                if (responseNeeded && gattServer != null) {
                    gattServer.sendResponse(device, requestId,
                        BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null);
                }
                return;
            }
            if (java.util.Arrays.equals(value, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)) {
                notificationsEnabled.add(device.getAddress());
            } else if (java.util.Arrays.equals(value, BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE)) {
                notificationsEnabled.remove(device.getAddress());
            } else {
                if (responseNeeded) gattServer.sendResponse(device, requestId,
                    BluetoothGatt.GATT_FAILURE, 0, null);
                return;
            }
            descriptor.setValue(value);
            if (responseNeeded) gattServer.sendResponse(device, requestId,
                BluetoothGatt.GATT_SUCCESS, 0, null);
            drainServerNotifications();
        }

        @Override
        public void onNotificationSent(BluetoothDevice device, int status) {
            PendingGattWrite pending = activeServerNotification;
            activeServerNotification = null;
            if (pending != null) {
                serverNotifyQueue.remove(pending);
                if (status == BluetoothGatt.GATT_SUCCESS) pending.call.resolve();
                else pending.call.reject("BLE notification failed: " + status,
                    "galaxy_radio.gatt_notify_failed");
            }
            serverNotifyBusy = false;
            drainServerNotifications();
        }
    };

    private void startGattAdvertising() {
        BluetoothAdapter adapter = getBluetoothAdapter();
        advertiser = adapter == null ? null : adapter.getBluetoothLeAdvertiser();
        if (advertiser == null) {
            if (pendingServerStart != null) {
                pendingServerStart.reject("BLE advertising is unavailable on this device",
                    "galaxy_radio.advertiser_unavailable");
                pendingServerStart = null;
            }
            closeGattServerInternal();
            return;
        }
        AdvertiseSettings settings = new AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setConnectable(true)
            .setTimeout(0)
            .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
            .build();
        AdvertiseData data = new AdvertiseData.Builder()
            .addServiceUuid(new ParcelUuid(GALAXY_SERVICE_UUID))
            .setIncludeDeviceName(false)
            .build();
        advertiseCallback = new AdvertiseCallback() {
            @Override
            public void onStartSuccess(AdvertiseSettings settingsInEffect) {
                if (gattServer == null || advertiser == null) return;
                advertising = true;
                JSObject event = new JSObject();
                event.put("serviceUuid", GALAXY_SERVICE_UUID.toString());
                notifyListeners("gattServerStarted", event);
                if (pendingServerStart != null) {
                    JSObject result = new JSObject();
                    result.put("started", true);
                    result.put("serviceUuid", GALAXY_SERVICE_UUID.toString());
                    pendingServerStart.resolve(result);
                    pendingServerStart = null;
                }
            }

            @Override
            public void onStartFailure(int errorCode) {
                advertising = false;
                if (pendingServerStart != null) {
                    pendingServerStart.reject("BLE advertising failed: " + errorCode,
                        "galaxy_radio.advertise_failed");
                    pendingServerStart = null;
                }
                JSObject event = new JSObject();
                event.put("code", errorCode);
                notifyListeners("gattServerError", event);
                closeGattServerInternal();
            }
        };
        try {
            advertiser.startAdvertising(settings, data, advertiseCallback);
        } catch (SecurityException error) {
            if (pendingServerStart != null) {
                pendingServerStart.reject("Bluetooth advertise permission was revoked",
                    "galaxy_radio.permission_required", error);
                pendingServerStart = null;
            }
            closeGattServerInternal();
        }
    }

    @PluginMethod
    public void stopGattServer(PluginCall call) {
        closeGattServerInternal();
        call.resolve();
    }

    private void closeGattServerInternal() {
        if (advertiser != null && advertiseCallback != null) {
            try { advertiser.stopAdvertising(advertiseCallback); }
            catch (SecurityException ignored) { }
            catch (RuntimeException ignored) { }
        }
        advertiser = null;
        advertiseCallback = null;
        advertising = false;
        if (pendingServerStart != null) {
            pendingServerStart.reject("GATT server stopped before advertising",
                "galaxy_radio.gatt_stopped");
            pendingServerStart = null;
        }
        if (gattServer != null) {
            try { gattServer.close(); } catch (RuntimeException ignored) { }
        }
        gattServer = null;
        gattRxCharacteristic = null;
        gattTxCharacteristic = null;
        serverPeers.clear();
        notificationsEnabled.clear();
        peerMtu.clear();
        if (activeServerNotification != null) {
            serverNotifyQueue.remove(activeServerNotification);
            activeServerNotification.call.reject("GATT server stopped",
                "galaxy_radio.gatt_stopped");
            activeServerNotification = null;
        }
        for (PendingGattWrite pending : serverNotifyQueue) {
            pending.call.reject("GATT server stopped", "galaxy_radio.gatt_stopped");
        }
        serverNotifyQueue.clear();
        serverNotifyBusy = false;
    }

    @PluginMethod
    public void connectGatt(PluginCall call) {
        if (!hasRadioPermission("bluetoothConnect", Manifest.permission.BLUETOOTH_CONNECT)) {
            call.reject("Bluetooth connect permission is not granted",
                "galaxy_radio.permission_required");
            return;
        }
        String address = call.getString("address");
        if (address == null || !address.matches("(?i)^([0-9a-f]{2}:){5}[0-9a-f]{2}$")) {
            call.reject("A valid BLE device address is required", "galaxy_radio.invalid_address");
            return;
        }
        if (clientConnections.containsKey(address)) {
            call.reject("A GATT connection already exists for this address",
                "galaxy_radio.gatt_already_connected");
            return;
        }
        BluetoothAdapter adapter = getBluetoothAdapter();
        if (adapter == null || !safeIsEnabled(adapter)) {
            call.reject("Bluetooth is disabled or unavailable", "galaxy_radio.bluetooth_disabled");
            return;
        }
        try {
            BluetoothDevice device = adapter.getRemoteDevice(address);
            BluetoothGattCallback callback = new BluetoothGattCallback() {
                @Override
                public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
                    if (clientConnections.get(address) != gatt) {
                        if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                            try { gatt.close(); } catch (RuntimeException ignored) { }
                        }
                        return;
                    }
                    if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                        JSObject event = new JSObject();
                        event.put("address", address);
                        notifyListeners("gattPeerConnected", event);
                        if (!gatt.requestMtu(247)) gatt.discoverServices();
                    } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                        clientConnections.remove(address);
                        readyClientPeers.remove(address);
                        peerMtu.remove(address);
                        clientWriteBusy.remove(address);
                        failClientWrites(address, "GATT peer disconnected");
                        PluginCall pending = pendingConnectCalls.remove(address);
                        if (pending != null) pending.reject("GATT peer disconnected before setup",
                            "galaxy_radio.gatt_disconnected");
                        try { gatt.close(); } catch (RuntimeException ignored) { }
                        JSObject event = new JSObject();
                        event.put("address", address);
                        event.put("status", status);
                        notifyListeners("gattPeerDisconnected", event);
                    }
                }

                @Override
                public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
                    if (clientConnections.get(address) != gatt) return;
                    if (status == BluetoothGatt.GATT_SUCCESS) peerMtu.put(address,
                        Math.max(23, Math.min(mtu, 517)));
                    if (!gatt.discoverServices()) failPendingConnect(address,
                        "Unable to discover Galaxy GATT service");
                }

                @Override
                public void onServicesDiscovered(BluetoothGatt gatt, int status) {
                    if (clientConnections.get(address) != gatt) return;
                    if (status != BluetoothGatt.GATT_SUCCESS) {
                        failPendingConnect(address, "Galaxy GATT service discovery failed");
                        return;
                    }
                    BluetoothGattService service = gatt.getService(GALAXY_SERVICE_UUID);
                    BluetoothGattCharacteristic tx = service == null ? null
                        : service.getCharacteristic(GALAXY_TX_CHARACTERISTIC_UUID);
                    BluetoothGattCharacteristic rx = service == null ? null
                        : service.getCharacteristic(GALAXY_RX_CHARACTERISTIC_UUID);
                    if (tx == null || rx == null) {
                        failPendingConnect(address, "Peer does not expose the Galaxy GATT service");
                        return;
                    }
                    if (!gatt.setCharacteristicNotification(tx, true)) {
                        failPendingConnect(address, "Unable to enable Galaxy GATT notifications");
                        return;
                    }
                    BluetoothGattDescriptor cccd = tx.getDescriptor(CLIENT_CONFIGURATION_UUID);
                    if (cccd == null) {
                        failPendingConnect(address, "Galaxy GATT TX characteristic has no CCCD");
                        return;
                    }
                    cccd.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                    if (!gatt.writeDescriptor(cccd)) {
                        failPendingConnect(address, "Unable to subscribe to Galaxy GATT notifications");
                    }
                }

                @Override
                public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor descriptor, int status) {
                    if (clientConnections.get(address) != gatt ||
                        !CLIENT_CONFIGURATION_UUID.equals(descriptor.getUuid())) return;
                    if (status != BluetoothGatt.GATT_SUCCESS) {
                        failPendingConnect(address, "Galaxy GATT notification subscription failed");
                        return;
                    }
                    readyClientPeers.add(address);
                    PluginCall pending = pendingConnectCalls.remove(address);
                    if (pending != null) {
                        JSObject result = new JSObject();
                        result.put("connected", true);
                        result.put("address", address);
                        result.put("mtu", peerMtu.getOrDefault(address, 23));
                        pending.resolve(result);
                    }
                    JSObject event = new JSObject();
                    event.put("address", address);
                    event.put("mtu", peerMtu.getOrDefault(address, 23));
                    notifyListeners("gattPeerReady", event);
                }

                @Override
                public void onCharacteristicWrite(BluetoothGatt gatt,
                        BluetoothGattCharacteristic characteristic, int status) {
                    if (clientConnections.get(address) == gatt &&
                        GALAXY_RX_CHARACTERISTIC_UUID.equals(characteristic.getUuid())) {
                        completeClientWrite(address, status);
                    }
                }

                @Override
                public void onCharacteristicChanged(BluetoothGatt gatt,
                        BluetoothGattCharacteristic characteristic) {
                    if (clientConnections.get(address) == gatt &&
                        GALAXY_TX_CHARACTERISTIC_UUID.equals(characteristic.getUuid())) {
                        publishGattFrame(address, characteristic.getValue());
                    }
                }

                @Override
                public void onCharacteristicChanged(BluetoothGatt gatt,
                        BluetoothGattCharacteristic characteristic, byte[] value) {
                    if (clientConnections.get(address) == gatt &&
                        GALAXY_TX_CHARACTERISTIC_UUID.equals(characteristic.getUuid())) {
                        publishGattFrame(address, value);
                    }
                }
            };
            BluetoothGatt gatt;
            if (Build.VERSION.SDK_INT >= 23) {
                gatt = device.connectGatt(getContext(), false, callback, BluetoothDevice.TRANSPORT_LE);
            } else {
                gatt = device.connectGatt(getContext(), false, callback);
            }
            if (gatt == null) {
                call.reject("Unable to create GATT client", "galaxy_radio.gatt_connect_failed");
                return;
            }
            clientConnections.put(address, gatt);
            peerMtu.put(address, 23);
            pendingConnectCalls.put(address, call);
        } catch (SecurityException error) {
            call.reject("Bluetooth connect permission was revoked",
                "galaxy_radio.permission_required", error);
        } catch (IllegalArgumentException error) {
            call.reject("BLE device address is not available",
                "galaxy_radio.invalid_address", error);
        }
    }

    private void failPendingConnect(String address, String message) {
        PluginCall pending = pendingConnectCalls.remove(address);
        if (pending != null) pending.reject(message, "galaxy_radio.gatt_setup_failed");
        readyClientPeers.remove(address);
        BluetoothGatt gatt = clientConnections.remove(address);
        readyClientPeers.remove(address);
        if (gatt != null) {
            try { gatt.disconnect(); } catch (RuntimeException ignored) { }
            try { gatt.close(); } catch (RuntimeException ignored) { }
        }
    }

    @PluginMethod
    public void disconnectGatt(PluginCall call) {
        String address = call.getString("address");
        BluetoothGatt gatt = address == null ? null : clientConnections.remove(address);
        if (gatt != null) {
            try { gatt.disconnect(); } catch (RuntimeException ignored) { }
            try { gatt.close(); } catch (RuntimeException ignored) { }
            peerMtu.remove(address);
            clientWriteBusy.remove(address);
            failClientWrites(address, "GATT client disconnected");
        }
        PluginCall pending = address == null ? null : pendingConnectCalls.remove(address);
        if (pending != null) pending.reject("GATT client disconnected during setup",
            "galaxy_radio.gatt_disconnected");
        JSObject result = new JSObject();
        result.put("disconnected", true);
        result.put("address", address);
        call.resolve(result);
    }

    @PluginMethod
    public void sendGattFrame(PluginCall call) {
        if (!hasRadioPermission("bluetoothConnect", Manifest.permission.BLUETOOTH_CONNECT)) {
            call.reject("Bluetooth connect permission is not granted",
                "galaxy_radio.permission_required");
            return;
        }
        String address = call.getString("address");
        String encoded = call.getString("value");
        if (address == null || encoded == null ||
            !address.matches("(?i)^([0-9a-f]{2}:){5}[0-9a-f]{2}$")) {
            call.reject("A valid address and base64 frame are required",
                "galaxy_radio.invalid_frame");
            return;
        }
        byte[] value;
        try {
            value = Base64.decode(encoded, Base64.DEFAULT);
            String normalized = Base64.encodeToString(value, Base64.NO_WRAP).replace("=", "");
            if (!normalized.equals(encoded.replace("=", "")) || value.length == 0 ||
                value.length > MAX_GATT_FRAME_BYTES ||
                value.length > Math.max(20, peerMtu.getOrDefault(address, 23) - 3)) {
                call.reject("BLE frame is invalid or exceeds the negotiated MTU",
                    "galaxy_radio.frame_too_large");
                return;
            }
        } catch (IllegalArgumentException error) {
            call.reject("BLE frame is not valid base64", "galaxy_radio.invalid_frame", error);
            return;
        }
        BluetoothGatt client = clientConnections.get(address);
        if (client != null && !readyClientPeers.contains(address)) {
            call.reject("GATT client connection is not ready", "galaxy_radio.gatt_peer_not_ready");
            return;
        }
        if (client != null) {
            ArrayDeque<PendingGattWrite> queue = clientWriteQueues.computeIfAbsent(
                address, ignored -> new ArrayDeque<>());
            if (queue.size() >= MAX_GATT_QUEUE_PER_PEER) {
                call.reject("BLE client write queue is full", "galaxy_radio.write_queue_full");
                return;
            }
            queue.addLast(new PendingGattWrite(address, value, call));
            drainClientWrites(address);
            return;
        }
        if (gattServer != null && serverPeers.containsKey(address) &&
            notificationsEnabled.contains(address)) {
            if (serverNotifyQueue.size() >= MAX_GATT_QUEUE_PER_PEER) {
                call.reject("BLE server notification queue is full",
                    "galaxy_radio.notify_queue_full");
                return;
            }
            serverNotifyQueue.addLast(new PendingGattWrite(address, value, call));
            drainServerNotifications();
            return;
        }
        call.reject("No ready GATT connection exists for this peer",
            "galaxy_radio.gatt_peer_not_ready");
    }

    private void drainClientWrites(String address) {
        if (clientWriteBusy.contains(address)) return;
        ArrayDeque<PendingGattWrite> queue = clientWriteQueues.get(address);
        BluetoothGatt gatt = clientConnections.get(address);
        if (queue == null || queue.isEmpty() || gatt == null) return;
        BluetoothGattService service = gatt.getService(GALAXY_SERVICE_UUID);
        BluetoothGattCharacteristic rx = service == null ? null
            : service.getCharacteristic(GALAXY_RX_CHARACTERISTIC_UUID);
        PendingGattWrite pending = queue.peekFirst();
        if (rx == null) {
            queue.removeFirst();
            pending.call.reject("Peer Galaxy GATT RX characteristic is missing",
                "galaxy_radio.gatt_characteristic_missing");
            drainClientWrites(address);
            return;
        }
        try {
            rx.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
            rx.setValue(pending.value);
            if (!gatt.writeCharacteristic(rx)) {
                queue.removeFirst();
                pending.call.reject("Unable to queue BLE GATT write",
                    "galaxy_radio.gatt_write_failed");
                drainClientWrites(address);
                return;
            }
            clientWriteBusy.add(address);
        } catch (SecurityException error) {
            queue.removeFirst();
            pending.call.reject("Bluetooth connect permission was revoked",
                "galaxy_radio.permission_required", error);
            drainClientWrites(address);
        }
    }

    private void completeClientWrite(String address, int status) {
        ArrayDeque<PendingGattWrite> queue = clientWriteQueues.get(address);
        PendingGattWrite pending = queue == null ? null : queue.pollFirst();
        if (pending != null) {
            if (status == BluetoothGatt.GATT_SUCCESS) pending.call.resolve();
            else pending.call.reject("BLE GATT write failed: " + status,
                "galaxy_radio.gatt_write_failed");
        }
        clientWriteBusy.remove(address);
        drainClientWrites(address);
    }

    private void failClientWrites(String address, String message) {
        ArrayDeque<PendingGattWrite> queue = clientWriteQueues.remove(address);
        if (queue != null) for (PendingGattWrite pending : queue) {
            pending.call.reject(message, "galaxy_radio.gatt_disconnected");
        }
        clientWriteBusy.remove(address);
    }

    private void drainServerNotifications() {
        if (serverNotifyBusy || serverNotifyQueue.isEmpty() || gattServer == null ||
            gattTxCharacteristic == null) return;
        PendingGattWrite pending = serverNotifyQueue.peekFirst();
        BluetoothDevice device = serverPeers.get(pending.address);
        if (device == null || !notificationsEnabled.contains(pending.address)) {
            serverNotifyQueue.removeFirst();
            pending.call.reject("BLE peer has not enabled TX notifications",
                "galaxy_radio.gatt_notifications_disabled");
            drainServerNotifications();
            return;
        }
        try {
            gattTxCharacteristic.setValue(pending.value);
            activeServerNotification = pending;
            if (!gattServer.notifyCharacteristicChanged(device, gattTxCharacteristic, false)) {
                activeServerNotification = null;
                serverNotifyQueue.removeFirst();
                pending.call.reject("Unable to queue BLE notification",
                    "galaxy_radio.gatt_notify_failed");
                drainServerNotifications();
                return;
            }
            serverNotifyBusy = true;
        } catch (SecurityException error) {
            activeServerNotification = null;
            serverNotifyQueue.removeFirst();
            pending.call.reject("Bluetooth connect permission was revoked",
                "galaxy_radio.permission_required", error);
            serverNotifyBusy = false;
            drainServerNotifications();
        }
    }

    private void failServerWrites(String address, String message) {
        if (activeServerNotification != null &&
            activeServerNotification.address.equals(address)) {
            PendingGattWrite active = activeServerNotification;
            activeServerNotification = null;
            serverNotifyQueue.remove(active);
            active.call.reject(message, "galaxy_radio.gatt_disconnected");
            serverNotifyBusy = false;
        }
        java.util.Iterator<PendingGattWrite> iterator = serverNotifyQueue.iterator();
        while (iterator.hasNext()) {
            PendingGattWrite pending = iterator.next();
            if (pending.address.equals(address)) {
                iterator.remove();
                pending.call.reject(message, "galaxy_radio.gatt_disconnected");
            }
        }
        if (serverNotifyQueue.isEmpty()) serverNotifyBusy = false;
        else drainServerNotifications();
    }

    private void publishGattFrame(String address, byte[] value) {
        if (address == null || value == null || value.length == 0 ||
            value.length > MAX_GATT_FRAME_BYTES) return;
        JSObject event = new JSObject();
        event.put("address", address);
        event.put("mtu", peerMtu.getOrDefault(address, 23));
        event.put("value", Base64.encodeToString(value, Base64.NO_WRAP));
        notifyListeners("gattFrameReceived", event);
    }

    private BluetoothAdapter getBluetoothAdapter() {
        BluetoothManager manager = (BluetoothManager) getContext()
            .getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    private boolean safeIsEnabled(BluetoothAdapter adapter) {
        try {
            return adapter.isEnabled();
        } catch (SecurityException error) {
            return false;
        }
    }

    private boolean hasRequiredScanPermission() {
        return Build.VERSION.SDK_INT >= 31
            ? hasRadioPermission("bluetoothScan", Manifest.permission.BLUETOOTH_SCAN) &&
              hasRadioPermission("bluetoothConnect", Manifest.permission.BLUETOOTH_CONNECT)
            : hasRadioPermission("fineLocation", Manifest.permission.ACCESS_FINE_LOCATION);
    }

    private boolean hasRequiredGattServerPermission() {
        return Build.VERSION.SDK_INT < 31 ||
            (hasRadioPermission("bluetoothConnect", Manifest.permission.BLUETOOTH_CONNECT) &&
             hasRadioPermission("bluetoothAdvertise", Manifest.permission.BLUETOOTH_ADVERTISE));
    }

    private boolean hasRadioPermission(String alias, String permission) {
        if (Build.VERSION.SDK_INT < 31 &&
            (Manifest.permission.BLUETOOTH_SCAN.equals(permission) ||
             Manifest.permission.BLUETOOTH_CONNECT.equals(permission))) return true;
        try {
            return getPermissionState(alias) == com.getcapacitor.PermissionState.GRANTED;
        } catch (RuntimeException ignored) {
            return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopScanInternal();
        closeGattServerInternal();
        for (PluginCall pending : pendingConnectCalls.values()) {
            pending.reject("GalaxyRadio plugin destroyed", "galaxy_radio.plugin_destroyed");
        }
        pendingConnectCalls.clear();
        for (Map.Entry<String, BluetoothGatt> entry : clientConnections.entrySet()) {
            try { entry.getValue().disconnect(); } catch (RuntimeException ignored) { }
            try { entry.getValue().close(); } catch (RuntimeException ignored) { }
        }
        clientConnections.clear();
        readyClientPeers.clear();
        for (String address : new ArrayList<>(clientWriteQueues.keySet())) {
            failClientWrites(address, "GalaxyRadio plugin destroyed");
        }
        super.handleOnDestroy();
    }
}
