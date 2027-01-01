package com.aigalaxy.game;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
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

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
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
        @Permission(alias = "fineLocation", strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public final class GalaxyRadioPlugin extends Plugin {
    public static final UUID GALAXY_SERVICE_UUID =
        UUID.fromString("a16a0001-7135-5660-9a11-000000000001");

    private final Handler handler = new Handler(Looper.getMainLooper());
    private BluetoothLeScanner scanner;
    private ScanCallback scanCallback;
    private boolean scanning = false;
    private Runnable scanTimeout;

    @PluginMethod
    public void capabilities(PluginCall call) {
        BluetoothAdapter adapter = getBluetoothAdapter();
        boolean bleHardware = getContext().getPackageManager()
            .hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE);
        boolean scanPermission = hasRadioPermission("bluetoothScan", Manifest.permission.BLUETOOTH_SCAN);
        boolean connectPermission = hasRadioPermission("bluetoothConnect", Manifest.permission.BLUETOOTH_CONNECT);
        boolean locationPermission = hasRadioPermission("fineLocation", Manifest.permission.ACCESS_FINE_LOCATION);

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
        result.put("bleDiscoveryAvailable", bleHardware && adapter != null &&
            safeIsEnabled(adapter) && (Build.VERSION.SDK_INT >= 31
                ? scanPermission && connectPermission : locationPermission));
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
                getPermissionState("bluetoothConnect") == com.getcapacitor.PermissionState.GRANTED) {
                call.resolve(permissionResult());
                return;
            }
            requestPermissionForAliases(call,
                new String[] { "bluetoothScan", "bluetoothConnect" },
                "radioPermissionsCallback");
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
        result.put("locationPermission", hasRadioPermission("fineLocation", Manifest.permission.ACCESS_FINE_LOCATION));
        result.put("granted", Build.VERSION.SDK_INT >= 31
            ? result.optBoolean("bleScanPermission") && result.optBoolean("bleConnectPermission")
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
                "galaxy_radio.permission_required", permissionResult());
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
                scanning = false;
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
        super.handleOnDestroy();
    }
}
