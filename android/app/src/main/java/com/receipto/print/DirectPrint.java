package com.receipto.print;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.pdf.PdfRenderer;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.ParcelFileDescriptor;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Direct printing from the Android app (app 1.5.156+), the same "Print now" the Windows app has.
 *
 * Printers:
 *  - Wi-Fi / network printers that speak IPP (IPP Everywhere, AirPrint, Mopria): found with mDNS (_ipp._tcp)
 *    or added by IP address. Plain sockets are used for the printer's HTTP, so no app-wide cleartext setting.
 *  - USB printers on an OTG cable: IPP-over-USB printers (USB printer class, protocol 4) get the same IPP job;
 *    other USB printers get the file in the language their IEEE 1284 device ID lists (PDF, PWG raster, or PCL).
 *
 * Files: PDF and images. A printer that takes PDF / JPEG gets the file itself; otherwise pages are drawn
 * with PdfRenderer and sent as PWG raster (IPP Everywhere) or PCL raster (most laser printers).
 * Results go back to the page through a callback (MainActivity passes them to window.__pqPrint).
 */
final class DirectPrint {
    interface Done { void send(String cbId, JSONObject result); }

    static final String FILE_HOST = "asqgdgzxkdksoikmffmd.supabase.co";
    private static final long MAX_BYTES = 210L * 1024 * 1024;
    private static final String USB_PERMISSION = "in.receipto.print.USB_PERMISSION";
    private static final String PREFS = "direct_print";

    private final Activity act;
    private final Done done;
    private final ExecutorService pool = Executors.newSingleThreadExecutor();
    /** Printers seen in the last scan, by id ("ipp://host:port/path" or "usb:vendor:product:name"). */
    private final Map<String, JSONObject> seen = new LinkedHashMap<>();

    DirectPrint(Activity act, Done done) {
        this.act = act;
        this.done = done;
        cm = (ConnectivityManager) act.getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        startNetSwitch();
    }

    /*
     * Phone joined to a printer's own Wi-Fi (no internet): many phones keep that Wi-Fi as the default
     * network, so the app goes offline. While the joined Wi-Fi has no working internet we bring up mobile
     * data and send the app's own traffic over it (bindProcessToNetwork); printer sockets stay on Wi-Fi
     * because printerSocket() binds them there. When Wi-Fi has internet again (or is gone) we let go.
     */
    private ConnectivityManager.NetworkCallback wifiCb, cellCb;
    private volatile Network cell;

    private void startNetSwitch() {
        ConnectivityManager c = cm;
        if (c == null || Build.VERSION.SDK_INT < 23) return;
        try {
            wifiCb = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) { recheckNet(); }
                @Override public void onCapabilitiesChanged(Network n, NetworkCapabilities nc) { recheckNet(); }
                @Override public void onLost(Network n) { recheckNet(); }
            };
            c.registerNetworkCallback(new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), wifiCb);
        } catch (Exception ignored) { wifiCb = null; }
    }

    private synchronized void recheckNet() {
        ConnectivityManager c = cm;
        if (c == null) return;
        try {
            Network w = wifiNet();
            NetworkCapabilities nc = w == null ? null : c.getNetworkCapabilities(w);
            boolean wifiNoInternet = nc != null && !nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
            if (wifiNoInternet) {
                if (cellCb == null) {
                    cellCb = new ConnectivityManager.NetworkCallback() {
                        @Override public void onAvailable(Network n) { cell = n; try { cm.bindProcessToNetwork(n); } catch (Exception ignored) { } }
                        @Override public void onLost(Network n) { if (n.equals(cell)) { cell = null; try { cm.bindProcessToNetwork(null); } catch (Exception ignored) { } } }
                    };
                    c.requestNetwork(new NetworkRequest.Builder()
                        .addTransportType(NetworkCapabilities.TRANSPORT_CELLULAR)
                        .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), cellCb);
                } else if (cell != null) c.bindProcessToNetwork(cell);
            } else releaseCell();
        } catch (Exception ignored) { }
    }

    private synchronized void releaseCell() {
        ConnectivityManager c = cm;
        if (c == null) return;
        try { c.bindProcessToNetwork(null); } catch (Exception ignored) { }
        if (cellCb != null) { try { c.unregisterNetworkCallback(cellCb); } catch (Exception ignored) { } }
        cellCb = null;
        cell = null;
    }

    /*
     * Printer traffic always goes over Wi-Fi, even when that Wi-Fi has no internet (the printer's own
     * Wi-Fi Direct / hotspot network). Android then keeps the app's internet on mobile data, so orders
     * keep coming in while the phone stays joined to the printer.
     */
    private static volatile ConnectivityManager cm;

    static Network wifiNet() {
        ConnectivityManager c = cm;
        if (c == null) return null;
        try {
            for (Network n : c.getAllNetworks()) {
                NetworkCapabilities nc = c.getNetworkCapabilities(n);
                if (nc != null && nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return n;
            }
        } catch (Exception ignored) { }
        return null;
    }

    /** Connects a socket to the printer over Wi-Fi when the phone is on Wi-Fi, else over the default network. */
    static Socket printerSocket(String host, int port, int timeoutMs) throws IOException {
        Network w = wifiNet();
        Socket s = new Socket();
        try {
            InetAddress a;
            if (w != null) {
                try { w.bindSocket(s); } catch (Exception ignored) { }
                a = w.getByName(host);
            } else a = InetAddress.getByName(host);
            s.connect(new InetSocketAddress(a, port), timeoutMs);
            return s;
        } catch (IOException e) {
            try { s.close(); } catch (Exception ignored) { }
            throw e;
        }
    }

    void shutdown() {
        pool.shutdownNow();
        releaseCell();
        if (wifiCb != null && cm != null) { try { cm.unregisterNetworkCallback(wifiCb); } catch (Exception ignored) { } }
        wifiCb = null;
    }

    /* ------------------------------------------------------------------ */
    /* Printer list */

    void listPrinters(String cbId) {
        pool.execute(() -> {
            JSONObject r = new JSONObject();
            try {
                JSONArray arr = new JSONArray();
                synchronized (seen) { seen.clear(); }
                for (JSONObject p : usbPrinters()) add(arr, p);
                for (JSONObject p : mdnsPrinters()) add(arr, p);
                for (String id : savedIps()) {
                    if (has(arr, id)) continue;
                    JSONObject p = probeUri(id);
                    if (p != null) add(arr, p);
                }
                if (arr.length() > 0) arr.getJSONObject(0).put("isDefault", true);
                r.put("ok", true).put("printers", arr);
            } catch (Exception e) {
                put(r, "ok", false); put(r, "error", "scan_failed");
            }
            done.send(cbId, r);
        });
    }

    void addByIp(String ipText, String cbId) {
        pool.execute(() -> {
            JSONObject r = new JSONObject();
            String host = ipText == null ? "" : ipText.trim();
            int port = 631;
            int c = host.lastIndexOf(':');
            if (c > 0 && host.indexOf(':') == c) {
                try { port = Integer.parseInt(host.substring(c + 1)); } catch (Exception ignored) { }
                host = host.substring(0, c);
            }
            if (!host.matches("[A-Za-z0-9.\\-]{1,253}")) {
                put(r, "ok", false); put(r, "error", "bad_ip");
                done.send(cbId, r);
                return;
            }
            JSONObject found = null;
            boolean up;
            try (Socket s = printerSocket(host, port, 4000)) { up = true; } catch (Exception e) { up = false; }
            if (up) for (String path : new String[]{"ipp/print", "ipp/printer", "ipp", "printers/ipp", ""}) {
                found = probeUri("ipp://" + host + ":" + port + "/" + path);
                if (found != null) break;
            }
            if (found == null) {
                put(r, "ok", false); put(r, "error", "not_found");
            } else {
                String id = found.optString("name");
                SharedPreferences sp = act.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                java.util.Set<String> ips = new java.util.HashSet<>(sp.getStringSet("ips", new java.util.HashSet<>()));
                ips.add(id);
                sp.edit().putStringSet("ips", ips).apply();
                put(r, "ok", true); put(r, "printer", found);
            }
            done.send(cbId, r);
        });
    }

    private java.util.Set<String> savedIps() {
        return act.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet("ips", new java.util.HashSet<>());
    }

    private void add(JSONArray arr, JSONObject p) {
        if (has(arr, p.optString("name"))) return;
        arr.put(p);
        synchronized (seen) { seen.put(p.optString("name"), p); }
    }

    private static boolean has(JSONArray arr, String id) {
        for (int i = 0; i < arr.length(); i++) if (id.equals(arr.optJSONObject(i).optString("name"))) return true;
        return false;
    }

    /** IPP printers announced on the Wi-Fi (about 3 seconds of listening). */
    private List<JSONObject> mdnsPrinters() {
        final List<JSONObject> out = new ArrayList<>();
        final NsdManager nsd = (NsdManager) act.getSystemService(Context.NSD_SERVICE);
        if (nsd == null) return out;
        final List<NsdServiceInfo> found = new ArrayList<>();
        NsdManager.DiscoveryListener dl = new NsdManager.DiscoveryListener() {
            @Override public void onStartDiscoveryFailed(String t, int e) { }
            @Override public void onStopDiscoveryFailed(String t, int e) { }
            @Override public void onDiscoveryStarted(String t) { }
            @Override public void onDiscoveryStopped(String t) { }
            @Override public void onServiceFound(NsdServiceInfo s) { synchronized (found) { found.add(s); } }
            @Override public void onServiceLost(NsdServiceInfo s) { }
        };
        try {
            nsd.discoverServices("_ipp._tcp", NsdManager.PROTOCOL_DNS_SD, dl);
            Thread.sleep(3000);
        } catch (Exception ignored) {
        } finally {
            try { nsd.stopServiceDiscovery(dl); } catch (Exception ignored) { }
        }
        List<NsdServiceInfo> list;
        synchronized (found) { list = new ArrayList<>(found); }
        for (NsdServiceInfo s : list) {
            NsdServiceInfo res = resolve(nsd, s);
            if (res == null || res.getHost() == null) continue;
            String rp = "ipp/print";
            try {
                Map<String, byte[]> txt = res.getAttributes();
                if (txt != null && txt.get("rp") != null) rp = new String(txt.get("rp"), StandardCharsets.UTF_8);
            } catch (Exception ignored) { }
            String host = res.getHost().getHostAddress();
            if (host != null && host.contains(":")) host = "[" + host.replaceAll("%.*$", "") + "]";
            String id = "ipp://" + host + ":" + res.getPort() + "/" + rp;
            JSONObject p = new JSONObject();
            put(p, "name", id);
            put(p, "displayName", s.getServiceName());
            put(p, "isDefault", false);
            put(p, "kind", "wifi");
            out.add(p);
        }
        return out;
    }

    /** One mDNS resolve at a time (older Android allows only one), 4 seconds each at most. */
    @SuppressWarnings("deprecation")
    private static NsdServiceInfo resolve(NsdManager nsd, NsdServiceInfo s) {
        final NsdServiceInfo[] got = {null};
        final CountDownLatch l = new CountDownLatch(1);
        try {
            nsd.resolveService(s, new NsdManager.ResolveListener() {
                @Override public void onResolveFailed(NsdServiceInfo i, int e) { l.countDown(); }
                @Override public void onServiceResolved(NsdServiceInfo i) { got[0] = i; l.countDown(); }
            });
            l.await(4, TimeUnit.SECONDS);
        } catch (Exception ignored) { }
        return got[0];
    }

    /** Asks an IPP address for its name; null when nothing answers there. */
    private JSONObject probeUri(String uri) {
        try {
            Ipp.Response a = Ipp.call(new NetLink(uri), uri, Ipp.getAttributes(uri));
            if (a == null || !a.ok()) return null;
            String name = a.str("printer-info");
            if (name.isEmpty()) name = a.str("printer-make-and-model");
            if (name.isEmpty()) name = a.str("printer-name");
            if (name.isEmpty()) name = Uri.host(uri);
            JSONObject p = new JSONObject();
            put(p, "name", uri);
            put(p, "displayName", name);
            put(p, "isDefault", false);
            put(p, "kind", "wifi");
            return p;
        } catch (Exception e) {
            return null;
        }
    }

    /** USB printers plugged in now (USB printer class 7 on any interface). */
    private List<JSONObject> usbPrinters() {
        List<JSONObject> out = new ArrayList<>();
        UsbManager um = (UsbManager) act.getSystemService(Context.USB_SERVICE);
        if (um == null) return out;
        for (UsbDevice d : um.getDeviceList().values()) {
            if (printerInterface(d, false) == null) continue;
            String name = d.getProductName();
            if (name == null || name.trim().isEmpty()) name = "USB printer";
            JSONObject p = new JSONObject();
            put(p, "name", usbId(d));
            put(p, "displayName", (d.getManufacturerName() != null && !name.contains(d.getManufacturerName()) ? d.getManufacturerName() + " " : "") + name + " (USB)");
            put(p, "isDefault", false);
            put(p, "kind", "usb");
            out.add(p);
        }
        return out;
    }

    private static String usbId(UsbDevice d) {
        return "usb:" + d.getVendorId() + ":" + d.getProductId() + ":" + d.getDeviceName();
    }

    /** The printer-class interface with bulk OUT (and IN); prefers IPP-over-USB when asked. */
    private static UsbInterface printerInterface(UsbDevice d, boolean wantIpp) {
        UsbInterface any = null;
        for (int i = 0; i < d.getInterfaceCount(); i++) {
            UsbInterface f = d.getInterface(i);
            if (f.getInterfaceClass() != UsbConstants.USB_CLASS_PRINTER) continue;
            if (bulk(f, UsbConstants.USB_DIR_OUT) == null) continue;
            if (wantIpp && f.getInterfaceProtocol() == 4 && bulk(f, UsbConstants.USB_DIR_IN) != null) return f;
            if (any == null || (any.getInterfaceProtocol() == 4 && f.getInterfaceProtocol() != 4)) any = f;
        }
        return any;
    }

    private static UsbEndpoint bulk(UsbInterface f, int dir) {
        for (int e = 0; e < f.getEndpointCount(); e++) {
            UsbEndpoint ep = f.getEndpoint(e);
            if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.getDirection() == dir) return ep;
        }
        return null;
    }

    /* ------------------------------------------------------------------ */
    /* Print */

    void print(String jobJson, String cbId) {
        pool.execute(() -> {
            JSONObject r = new JSONObject();
            File tmp = null;
            try {
                JSONObject job = new JSONObject(jobJson);
                Job j = Job.from(job);
                String printer = job.optString("printer", "");
                if (printer.isEmpty() || !printerKnown(printer)) printer = firstPrinter();
                if (printer == null) throw new PrintError("no_printer");
                tmp = download(job.optString("url"), j.ext);
                if (printer.startsWith("usb:")) printUsb(printer, tmp, j);
                else printIpp(new NetLink(printer), printer, tmp, j);
                put(r, "ok", true);
            } catch (PrintError e) {
                put(r, "ok", false); put(r, "error", e.getMessage());
                if (e.detail != null) put(r, "detail", e.detail);
            } catch (Exception e) {
                put(r, "ok", false); put(r, "error", "print_failed");
                put(r, "detail", e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage()));
            } finally {
                if (tmp != null) //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
            }
            done.send(cbId, r);
        });
    }

    private boolean printerKnown(String id) {
        synchronized (seen) { if (seen.containsKey(id)) return true; }
        if (id.startsWith("usb:")) return findUsb(id) != null;
        return savedIps().contains(id) || id.startsWith("ipp://");
    }

    private String firstPrinter() {
        synchronized (seen) { if (!seen.isEmpty()) return seen.keySet().iterator().next(); }
        List<JSONObject> u = usbPrinters();
        if (!u.isEmpty()) return u.get(0).optString("name");
        for (String id : savedIps()) return id;
        List<JSONObject> m = mdnsPrinters();
        return m.isEmpty() ? null : m.get(0).optString("name");
    }

    static final class PrintError extends Exception {
        final String detail;
        PrintError(String code) { this(code, null); }
        PrintError(String code, String detail) { super(code); this.detail = detail; }
    }

    /** What the dashboard asked for. */
    static final class Job {
        String name = "file", ext = "pdf", kind = "print";
        int copies = 1;
        boolean color, duplex;
        List<int[]> pages = new ArrayList<>();

        static Job from(JSONObject o) throws PrintError {
            Job j = new Job();
            j.name = o.optString("name", "file");
            int dot = j.name.lastIndexOf('.');
            j.ext = dot >= 0 ? j.name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
            if (j.ext.equals("jpeg")) j.ext = "jpg";
            if (!j.ext.matches("pdf|jpg|png|gif|bmp|webp")) throw new PrintError("unsupported");
            j.copies = Math.max(1, Math.min(99, o.optInt("copies", 1)));
            j.color = o.optBoolean("color", false);
            j.duplex = o.optBoolean("duplex", false);
            j.kind = o.optString("kind", "print");
            String pr = o.isNull("pages") ? "" : o.optString("pages", "").replaceAll("\\s+", "");
            if (pr.matches("[0-9][0-9,\\-]*")) {
                for (String part : pr.split(",")) {
                    if (part.isEmpty()) continue;
                    String[] ab = part.split("-", -1);
                    try {
                        int a = Integer.parseInt(ab[0]);
                        int b = ab.length > 1 && !ab[1].isEmpty() ? Integer.parseInt(ab[1]) : a;
                        if (a >= 1 && b >= a) j.pages.add(new int[]{a, Math.min(b, 9999)});
                    } catch (NumberFormatException ignored) { }
                }
            }
            return j;
        }

        boolean exact() { return kind.equals("passport") || kind.equals("idcard"); }
        boolean isPdf() { return ext.equals("pdf"); }

        boolean wants(int page) {
            if (pages.isEmpty()) return true;
            for (int[] r : pages) if (page >= r[0] && page <= r[1]) return true;
            return false;
        }
    }

    /** Downloads the signed link (only PrintQR's own storage) to a private temp file. */
    private File download(String url, String ext) throws Exception {
        URL u = new URL(url);
        if (!"https".equals(u.getProtocol()) || !FILE_HOST.equals(u.getHost())
            || !u.getPath().startsWith("/storage/v1/object/sign/uploads/")) throw new PrintError("bad_url");
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        if (c.getResponseCode() != 200) throw new PrintError("download_failed");
        File f = File.createTempFile("pq-print-", "." + ext, act.getCacheDir());
        long total = 0;
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) {
                total += n;
                if (total > MAX_BYTES) throw new PrintError("download_failed");
                out.write(b, 0, n);
            }
        } finally {
            c.disconnect();
        }
        if (total == 0) throw new PrintError("download_failed");
        return f;
    }

    /* ------------------------------------------------------------------ */
    /* IPP (network, and IPP-over-USB) */

    private void printIpp(Link link, String uri, File file, Job j) throws Exception {
        Ipp.Response caps = Ipp.call(link, uri, Ipp.getAttributes(uri));
        if (caps == null || !caps.ok()) throw new PrintError("printer_offline");
        List<String> formats = caps.list("document-format-supported");
        boolean pdf = formats.contains("application/pdf");
        boolean jpeg = formats.contains("image/jpeg");
        boolean pwg = formats.contains("image/pwg-raster");
        boolean rangesOk = "true".equals(caps.str("page-ranges-supported"));
        int maxCopies = caps.rangeMax("copies-supported", 1);
        int sends = 1;
        int copiesAttr = j.copies;
        if (maxCopies < j.copies) { copiesAttr = 1; sends = j.copies; }

        boolean urf = formats.contains("image/urf");
        List<String> pwgTypes = caps.list("pwg-raster-document-type-supported");
        boolean pwgRgbOk = pwgTypes.contains("srgb_8");
        boolean pwgGrayOk = pwgTypes.isEmpty() || pwgTypes.contains("sgray_8");
        final boolean pwgRgb = (j.color && pwgRgbOk) || (!pwgGrayOk && !pwgTypes.contains("black_1") && pwgRgbOk);
        final boolean pwgBlack1 = !pwgRgb && !pwgGrayOk && pwgTypes.contains("black_1");
        final int pwgDpi = caps.pwgDpi();
        List<String> urfCaps = caps.list("urf-supported");
        final boolean urfRgb = urfCaps.contains("SRGB24") && (j.color || !urfCaps.contains("W8"));
        final int urfDpi = urfDpi(urfCaps);
        final int copiesF = copiesAttr;

        // Formats to try, best first. Some printers list a format but still refuse the job (or one of
        // its options): then the same format goes again with only the basic options, then the next one.
        List<Try> tries = new ArrayList<>();
        if (j.isPdf() && pdf && (j.pages.isEmpty() || rangesOk))
            tries.add(min -> sendJob(link, uri, caps, j, "application/pdf", copiesF, true, min, out -> copy(file, out)));
        if (!j.isPdf() && jpeg) {
            final byte[] data = j.ext.equals("jpg") || j.ext.equals("jpeg") ? null : toJpeg(file);
            tries.add(min -> sendJob(link, uri, caps, j, "image/jpeg", copiesF, false, min, out -> {
                if (data == null) copy(file, out); else out.write(data);
            }));
        }
        if (pwg) tries.add(min -> sendJob(link, uri, caps, j, "image/pwg-raster", copiesF, false, min,
            out -> Raster.pages(file, j, pwgDpi, pwgRgb, new Raster.PwgSink(out, pwgDpi, pwgRgb, j.duplex, false, pwgBlack1))));
        if (urf) tries.add(min -> sendJob(link, uri, caps, j, "image/urf", copiesF, false, min,
            out -> Raster.pages(file, j, urfDpi, urfRgb, new Raster.PwgSink(out, urfDpi, urfRgb, j.duplex, true, false))));
        if (pdf) tries.add(min -> sendJob(link, uri, caps, j, "application/pdf", copiesF, false, min,
            out -> Raster.pages(file, j, 200, true, new Raster.PdfSink(out))));
        final String fmtInfo = "formats: " + android.text.TextUtils.join(",", formats) + (pwgTypes.isEmpty() ? "" : " pwg: " + android.text.TextUtils.join(",", pwgTypes))
            + (urfCaps.isEmpty() ? "" : " urf: " + android.text.TextUtils.join(",", urfCaps));
        if (tries.isEmpty()) throw new PrintError("unsupported_printer", fmtInfo);

        for (int s = 0; s < sends; s++) {
            PrintError last = null;
            for (Try t : tries) {
                last = null;
                try { t.run(false); break; } catch (PrintError e) {
                    if (!"unsupported_printer".equals(e.getMessage())) throw e;
                }
                try { t.run(true); break; } catch (PrintError e) {
                    if (!"unsupported_printer".equals(e.getMessage())) throw e;
                    last = e;
                }
            }
            if (last != null) throw new PrintError("unsupported_printer", fmtInfo + (last.detail == null ? "" : " / " + last.detail));
        }
    }

    interface Try { void run(boolean minimal) throws Exception; }

    /** Apple raster resolution from urf-supported ("RS300-600"): the one closest to 300 dpi. */
    private static int urfDpi(List<String> urfCaps) {
        int best = 0;
        for (String c : urfCaps) {
            if (!c.startsWith("RS")) continue;
            for (String v : c.substring(2).split("-")) {
                try {
                    int d = Integer.parseInt(v.trim());
                    if (best == 0 || Math.abs(d - 300) < Math.abs(best - 300)) best = d;
                } catch (NumberFormatException ignored) { }
            }
        }
        return best == 0 ? 300 : best;
    }

    interface Body { void write(OutputStream out) throws Exception; }

    private void sendJob(Link link, String uri, Ipp.Response caps, Job j, String format, int copies, boolean ranges, boolean minimal, Body body) throws Exception {
        Ipp.Writer w = Ipp.start(0x0002, uri, j.name);
        w.kw(0x49, "document-format", format);
        w.group(0x02);
        if (copies > 1) w.integer("copies", copies);
        if (!minimal) {
        List<String> sides = caps.list("sides-supported");
        if (sides.contains("two-sided-long-edge") || sides.contains("one-sided"))
            w.kw(0x44, "sides", j.duplex && sides.contains("two-sided-long-edge") ? "two-sided-long-edge" : "one-sided");
        List<String> modes = caps.list("print-color-mode-supported");
        if (!modes.isEmpty()) w.kw(0x44, "print-color-mode", j.color && modes.contains("color") ? "color" : "monochrome");
        List<String> scaling = caps.list("print-scaling-supported");
        String sc = j.exact() ? "none" : "fit";
        if (scaling.contains(sc)) w.kw(0x44, "print-scaling", sc);
        if (caps.list("media-supported").contains("iso_a4_210x297mm") && !format.equals("image/pwg-raster") && !format.equals("image/urf"))
            w.kw(0x44, "media", "iso_a4_210x297mm");
        }
        if (ranges && !j.pages.isEmpty()) w.ranges("page-ranges", j.pages);
        w.end();
        Ipp.Response r = link.post(Uri.path(uri), w.bytes(), body);
        if (r == null) throw new PrintError("printer_offline");
        if (!r.ok()) throw new PrintError(r.status == 0x040A || r.status == 0x040B ? "unsupported_printer" : "printer_rejected",
            format + " status 0x" + Integer.toHexString(r.status));
    }

    private static void copy(File f, OutputStream out) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
        }
    }

    private static byte[] toJpeg(File f) throws PrintError {
        Bitmap b = Raster.decode(f, 3508);
        if (b == null) throw new PrintError("unsupported");
        Bitmap flat = Bitmap.createBitmap(b.getWidth(), b.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(flat);
        c.drawColor(Color.WHITE);
        c.drawBitmap(b, 0, 0, null);
        b.recycle();
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        flat.compress(Bitmap.CompressFormat.JPEG, 92, bo);
        flat.recycle();
        return bo.toByteArray();
    }

    /* ------------------------------------------------------------------ */
    /* USB */

    private UsbDevice findUsb(String id) {
        UsbManager um = (UsbManager) act.getSystemService(Context.USB_SERVICE);
        if (um == null) return null;
        for (UsbDevice d : um.getDeviceList().values()) if (usbId(d).equals(id)) return d;
        return null;
    }

    /** Asks for USB access once (Android shows its own "Allow PrintQR to access ..." box). */
    private boolean usbPermission(UsbManager um, UsbDevice d) throws InterruptedException {
        if (um.hasPermission(d)) return true;
        final CountDownLatch l = new CountDownLatch(1);
        final boolean[] ok = {false};
        BroadcastReceiver rc = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                ok[0] = i.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
                l.countDown();
            }
        };
        IntentFilter f = new IntentFilter(USB_PERMISSION);
        if (Build.VERSION.SDK_INT >= 33) act.registerReceiver(rc, f, Context.RECEIVER_NOT_EXPORTED);
        else act.registerReceiver(rc, f);
        try {
            Intent i = new Intent(USB_PERMISSION).setPackage(act.getPackageName());
            int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
            um.requestPermission(d, PendingIntent.getBroadcast(act, 0, i, flags));
            l.await(60, TimeUnit.SECONDS);
        } finally {
            try { act.unregisterReceiver(rc); } catch (Exception ignored) { }
        }
        return ok[0] || um.hasPermission(d);
    }

    private void printUsb(String id, File file, Job j) throws Exception {
        UsbManager um = (UsbManager) act.getSystemService(Context.USB_SERVICE);
        UsbDevice d = findUsb(id);
        if (um == null || d == null) throw new PrintError("no_printer");
        if (!usbPermission(um, d)) throw new PrintError("usb_permission");
        UsbInterface ippIf = printerInterface(d, true);
        UsbDeviceConnection conn = um.openDevice(d);
        if (conn == null) throw new PrintError("usb_permission");
        try {
            if (ippIf != null && ippIf.getInterfaceProtocol() == 4) {
                if (!conn.claimInterface(ippIf, true)) throw new PrintError("usb_busy");
                try {
                    printIpp(new UsbLink(conn, ippIf), "ipp://localhost/ipp/print", file, j);
                } finally {
                    conn.releaseInterface(ippIf);
                }
                return;
            }
            UsbInterface f = printerInterface(d, false);
            if (f == null) throw new PrintError("no_printer");
            if (!conn.claimInterface(f, true)) throw new PrintError("usb_busy");
            try {
                conn.setInterface(f);
                String cmd = deviceId(conn, f).toUpperCase(Locale.ROOT);
                OutputStream out = new UsbOut(conn, bulk(f, UsbConstants.USB_DIR_OUT));
                for (int c = 0; c < j.copies; c++) {
                    if (cmd.contains("PDF") && j.isPdf() && j.pages.isEmpty()) {
                        copy(file, out);
                    } else if (cmd.contains("PWG")) {
                        Raster.pages(file, j, 300, j.color, new Raster.PwgSink(out, 300, j.color, j.duplex, false, false));
                    } else if (cmd.contains("PCL") || cmd.isEmpty()) {
                        Raster.pages(file, j, 300, false, new Raster.PclSink(out, j.duplex));
                    } else {
                        throw new PrintError("unsupported_printer", "usb cmd: " + cmd);
                    }
                }
                out.flush();
            } finally {
                conn.releaseInterface(f);
            }
        } finally {
            conn.close();
        }
    }

    /** IEEE 1284 device ID ("MFG:..;MDL:..;CMD:PCL,PDF;"); empty when the printer doesn't say. */
    private static String deviceId(UsbDeviceConnection conn, UsbInterface f) {
        byte[] b = new byte[1024];
        int n = conn.controlTransfer(0xA1, 0, 0, (f.getId() << 8) | f.getAlternateSetting(), b, b.length, 3000);
        if (n < 2) return "";
        int len = Math.min(n, ((b[0] & 0xff) << 8) | (b[1] & 0xff));
        if (len <= 2) return "";
        String s = new String(b, 2, len - 2, StandardCharsets.ISO_8859_1);
        for (String part : s.split(";")) {
            String p = part.trim();
            int c = p.indexOf(':');
            if (c < 0) continue;
            String k = p.substring(0, c).trim().toUpperCase(Locale.ROOT);
            if (k.equals("CMD") || k.equals("COMMAND SET")) return p.substring(c + 1);
        }
        return "";
    }

    /* ------------------------------------------------------------------ */
    /* Transport: HTTP POST of an IPP request over a socket or over USB bulk endpoints */

    interface Link {
        Ipp.Response post(String path, byte[] head, Body body) throws Exception;
    }

    /** Network printer: plain socket to host:port (printers on the shop's own Wi-Fi). */
    static final class NetLink implements Link {
        final String host;
        final int port;

        NetLink(String uri) {
            host = Uri.host(uri).replace("[", "").replace("]", "");
            port = Uri.port(uri);
        }

        @Override
        public Ipp.Response post(String path, byte[] head, Body body) throws Exception {
            try (Socket s = printerSocket(host, port, 5000)) {
                s.setSoTimeout(body == null ? 8000 : 120000);
                return Http.post(s.getOutputStream(), s.getInputStream(), host + ":" + port, path, head, body);
            } catch (IOException e) {
                return null;
            }
        }
    }

    /** IPP-over-USB: HTTP over the printer interface's bulk endpoints. */
    static final class UsbLink implements Link {
        final UsbDeviceConnection conn;
        final UsbInterface f;

        UsbLink(UsbDeviceConnection conn, UsbInterface f) { this.conn = conn; this.f = f; }

        @Override
        public Ipp.Response post(String path, byte[] head, Body body) throws Exception {
            return Http.post(new UsbOut(conn, bulk(f, UsbConstants.USB_DIR_OUT)), new UsbIn(conn, bulk(f, UsbConstants.USB_DIR_IN)),
                "localhost", path, head, body);
        }
    }

    static final class UsbOut extends OutputStream {
        final UsbDeviceConnection c;
        final UsbEndpoint ep;
        final byte[] buf = new byte[16384];
        int n;

        UsbOut(UsbDeviceConnection c, UsbEndpoint ep) { this.c = c; this.ep = ep; }

        @Override public void write(int b) throws IOException { if (n == buf.length) flush(); buf[n++] = (byte) b; }

        @Override
        public void write(byte[] b, int off, int len) throws IOException {
            while (len > 0) {
                if (n == buf.length) flush();
                int k = Math.min(len, buf.length - n);
                System.arraycopy(b, off, buf, n, k);
                n += k; off += k; len -= k;
            }
        }

        @Override
        public void flush() throws IOException {
            int off = 0;
            int tries = 0;
            while (off < n) {
                int w = c.bulkTransfer(ep, buf, off, n - off, 30000);
                if (w < 0) { if (++tries > 3) throw new IOException("usb write"); continue; }
                off += w;
            }
            n = 0;
        }
    }

    static final class UsbIn extends InputStream {
        final UsbDeviceConnection c;
        final UsbEndpoint ep;
        final byte[] buf = new byte[16384];
        int pos, lim;

        UsbIn(UsbDeviceConnection c, UsbEndpoint ep) { this.c = c; this.ep = ep; }

        @Override
        public int read() throws IOException {
            if (pos >= lim) {
                int tries = 0;
                do {
                    lim = c.bulkTransfer(ep, buf, buf.length, 5000);
                    pos = 0;
                } while (lim == 0 && ++tries < 20);
                if (lim <= 0) return -1;
            }
            return buf[pos++] & 0xff;
        }
    }

    static final class Http {
        // Security audit 2026-12-11: an IPP answer (printer attributes, job id) is a few KB. A printer (or anything
        // on the LAN answering as one) can't make the app hold more than this in memory.
        static final int MAX_REPLY = 1024 * 1024;

        private static void tooBig(long n) throws IOException {
            if (n < 0 || n > MAX_REPLY) throw new IOException("printer reply too big");
        }

        static Ipp.Response post(OutputStream rawOut, InputStream in, String host, String path, byte[] head, Body body) throws Exception {
            OutputStream out = new java.io.BufferedOutputStream(rawOut, 65536);
            // Small requests (printer questions) carry a length; print jobs stream in chunks.
            String req = "POST /" + path + " HTTP/1.1\r\nHost: " + host + "\r\nContent-Type: application/ipp\r\n"
                + (body == null ? "Content-Length: " + head.length : "Transfer-Encoding: chunked") + "\r\nUser-Agent: PrintQR-Android\r\n\r\n";
            out.write(req.getBytes(StandardCharsets.ISO_8859_1));
            if (body == null) {
                out.write(head);
            } else {
                OutputStream chunk = new Chunked(out);
                chunk.write(head);
                body.write(chunk);
                chunk.close();
            }
            out.flush();
            rawOut.flush();
            // Response
            String status = line(in);
            int code;
            while (status.isEmpty()) status = line(in);
            try { code = Integer.parseInt(status.split(" ")[1]); } catch (Exception e) { return null; }
            int len = -1;
            boolean chunked = false;
            String h;
            while (!(h = line(in)).isEmpty()) {
                String lh = h.toLowerCase(Locale.ROOT);
                if (lh.startsWith("content-length:")) len = Integer.parseInt(h.substring(15).trim());
                if (lh.startsWith("transfer-encoding:") && lh.contains("chunked")) chunked = true;
            }
            if (code == 100) return post2(in);
            if (code != 200) return null;
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            if (chunked) {
                while (true) {
                    String sz = line(in);
                    long n = Long.parseLong(sz.split(";")[0].trim(), 16);
                    tooBig(bo.size() + n);
                    if (n == 0) { line(in); break; }
                    for (long i = 0; i < n; i++) { int b = in.read(); if (b < 0) break; bo.write(b); }
                    line(in);
                }
            } else if (len >= 0) {
                tooBig(len);
                for (int i = 0; i < len; i++) { int b = in.read(); if (b < 0) break; bo.write(b); }
            } else {
                int b;
                while ((b = in.read()) >= 0) { bo.write(b); tooBig(bo.size()); }
            }
            return Ipp.parse(bo.toByteArray());
        }

        /** After a "100 Continue" the real answer follows. */
        private static Ipp.Response post2(InputStream in) throws Exception {
            String status = line(in);
            while (status.isEmpty()) status = line(in);
            int code = Integer.parseInt(status.split(" ")[1]);
            int len = -1;
            String h;
            while (!(h = line(in)).isEmpty()) {
                if (h.toLowerCase(Locale.ROOT).startsWith("content-length:")) len = Integer.parseInt(h.substring(15).trim());
            }
            if (code != 200 || len < 0) return null;
            tooBig(len);
            byte[] b = new byte[len];
            for (int i = 0; i < len; i++) { int x = in.read(); if (x < 0) break; b[i] = (byte) x; }
            return Ipp.parse(b);
        }

        private static String line(InputStream in) throws IOException {
            StringBuilder sb = new StringBuilder();
            int b;
            while ((b = in.read()) >= 0) {
                if (b == '\n') break;
                if (b != '\r') sb.append((char) b);
                if (sb.length() > 8192) break;
            }
            if (b < 0 && sb.length() == 0) throw new IOException("closed");
            return sb.toString();
        }
    }

    static final class Chunked extends OutputStream {
        final OutputStream out;
        final byte[] buf = new byte[32768];
        int n;

        Chunked(OutputStream out) { this.out = out; }

        @Override public void write(int b) throws IOException { if (n == buf.length) emit(); buf[n++] = (byte) b; }

        @Override
        public void write(byte[] b, int off, int len) throws IOException {
            while (len > 0) {
                if (n == buf.length) emit();
                int k = Math.min(len, buf.length - n);
                System.arraycopy(b, off, buf, n, k);
                n += k; off += k; len -= k;
            }
        }

        private void emit() throws IOException {
            if (n == 0) return;
            out.write((Integer.toHexString(n) + "\r\n").getBytes(StandardCharsets.ISO_8859_1));
            out.write(buf, 0, n);
            out.write("\r\n".getBytes(StandardCharsets.ISO_8859_1));
            n = 0;
        }

        @Override public void flush() throws IOException { emit(); out.flush(); }

        @Override public void close() throws IOException { emit(); out.write("0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1)); out.flush(); }
    }

    /** ipp://host:port/path pieces (java.net.URI rejects some printer paths). */
    static final class Uri {
        static String rest(String uri) { return uri.replaceFirst("^ipps?://", ""); }

        static String host(String uri) {
            String r = rest(uri);
            int slash = r.indexOf('/');
            String hp = slash >= 0 ? r.substring(0, slash) : r;
            if (hp.startsWith("[")) return hp.substring(0, hp.indexOf(']') + 1);
            int c = hp.lastIndexOf(':');
            return c >= 0 ? hp.substring(0, c) : hp;
        }

        static int port(String uri) {
            String r = rest(uri);
            int slash = r.indexOf('/');
            String hp = slash >= 0 ? r.substring(0, slash) : r;
            int c = hp.lastIndexOf(':');
            if (c < 0 || hp.endsWith("]")) return 631;
            try { return Integer.parseInt(hp.substring(c + 1)); } catch (Exception e) { return 631; }
        }

        static String path(String uri) {
            String r = rest(uri);
            int slash = r.indexOf('/');
            return slash >= 0 ? r.substring(slash + 1) : "";
        }
    }

    /* ------------------------------------------------------------------ */
    /* IPP encoding */

    static final class Ipp {
        private static int reqId = 1;

        static final class Writer {
            final ByteArrayOutputStream b = new ByteArrayOutputStream();

            void raw(int v, int bytes) { for (int i = bytes - 1; i >= 0; i--) b.write((v >> (8 * i)) & 0xff); }

            void attr(int tag, String name, byte[] value) {
                b.write(tag);
                byte[] n = name.getBytes(StandardCharsets.UTF_8);
                raw(n.length, 2);
                b.write(n, 0, n.length);
                raw(value.length, 2);
                b.write(value, 0, value.length);
            }

            void kw(int tag, String name, String v) { attr(tag, name, v.getBytes(StandardCharsets.UTF_8)); }

            void integer(String name, int v) {
                attr(0x21, name, new byte[]{(byte) (v >> 24), (byte) (v >> 16), (byte) (v >> 8), (byte) v});
            }

            void ranges(String name, List<int[]> rs) {
                boolean first = true;
                for (int[] r : rs) {
                    byte[] v = new byte[8];
                    for (int i = 0; i < 4; i++) { v[i] = (byte) (r[0] >> (24 - 8 * i)); v[4 + i] = (byte) (r[1] >> (24 - 8 * i)); }
                    attr(0x33, first ? name : "", v);
                    first = false;
                }
            }

            void group(int tag) { b.write(tag); }

            void end() { b.write(0x03); }

            byte[] bytes() { return b.toByteArray(); }
        }

        static synchronized Writer start(int op, String uri, String jobName) {
            Writer w = new Writer();
            w.raw(0x0200, 2);
            w.raw(op, 2);
            w.raw(reqId++, 4);
            w.group(0x01);
            w.kw(0x47, "attributes-charset", "utf-8");
            w.kw(0x48, "attributes-natural-language", "en");
            w.kw(0x45, "printer-uri", uri);
            w.kw(0x42, "requesting-user-name", "PrintQR");
            if (jobName != null) w.kw(0x42, "job-name", jobName.length() > 200 ? jobName.substring(0, 200) : jobName);
            return w;
        }

        static byte[] getAttributes(String uri) {
            Writer w = start(0x000B, uri, null);
            String[] want = {"printer-name", "printer-info", "printer-make-and-model", "document-format-supported", "sides-supported",
                "print-color-mode-supported", "print-scaling-supported", "copies-supported", "page-ranges-supported", "media-supported",
                "pwg-raster-document-resolution-supported", "pwg-raster-document-type-supported", "printer-state"};
            boolean first = true;
            for (String s : want) { w.kw(0x44, first ? "requested-attributes" : "", s); first = false; }
            w.end();
            return w.bytes();
        }

        static Response call(Link link, String uri, byte[] req) throws Exception {
            return link.post(Uri.path(uri), req, null);
        }

        static final class Response {
            int status = 0xffff;
            final Map<String, List<Object>> a = new HashMap<>();

            boolean ok() { return status < 0x0100; }

            String str(String k) {
                List<Object> v = a.get(k);
                return v == null || v.isEmpty() ? "" : String.valueOf(v.get(0));
            }

            List<String> list(String k) {
                List<String> out = new ArrayList<>();
                List<Object> v = a.get(k);
                if (v != null) for (Object o : v) out.add(String.valueOf(o));
                return out;
            }

            int rangeMax(String k, int dflt) {
                List<Object> v = a.get(k);
                if (v == null || v.isEmpty()) return dflt;
                Object o = v.get(0);
                if (o instanceof int[]) return ((int[]) o)[1];
                if (o instanceof Integer) return (Integer) o;
                return dflt;
            }

            /** Best PWG raster resolution: 300 dpi when offered, else the closest one. */
            int pwgDpi() {
                List<Object> v = a.get("pwg-raster-document-resolution-supported");
                int best = 0;
                if (v != null) for (Object o : v) {
                    if (!(o instanceof int[])) continue;
                    int d = ((int[]) o)[0];
                    if (best == 0 || Math.abs(d - 300) < Math.abs(best - 300)) best = d;
                }
                return best == 0 ? 300 : best;
            }
        }

        static Response parse(byte[] d) {
            Response r = new Response();
            if (d == null || d.length < 8) return null;
            r.status = ((d[2] & 0xff) << 8) | (d[3] & 0xff);
            int i = 8;
            String last = null;
            while (i < d.length) {
                int tag = d[i++] & 0xff;
                if (tag == 0x03) break;
                if (tag < 0x10) continue;
                if (i + 2 > d.length) break;
                int nl = ((d[i] & 0xff) << 8) | (d[i + 1] & 0xff);
                i += 2;
                String name = new String(d, i, Math.min(nl, d.length - i), StandardCharsets.UTF_8);
                i += nl;
                if (i + 2 > d.length) break;
                int vl = ((d[i] & 0xff) << 8) | (d[i + 1] & 0xff);
                i += 2;
                if (i + vl > d.length) break;
                Object val;
                if (tag == 0x21 || tag == 0x23) val = vl == 4 ? (((d[i] & 0xff) << 24) | ((d[i + 1] & 0xff) << 16) | ((d[i + 2] & 0xff) << 8) | (d[i + 3] & 0xff)) : 0;
                else if (tag == 0x22) val = vl > 0 && d[i] != 0 ? "true" : "false";
                else if (tag == 0x33 && vl == 8) val = new int[]{int4(d, i), int4(d, i + 4)};
                else if (tag == 0x32 && vl == 9) val = new int[]{int4(d, i), int4(d, i + 4), d[i + 8]};
                else val = new String(d, i, vl, StandardCharsets.UTF_8);
                i += vl;
                if (!name.isEmpty()) last = name;
                if (last == null) continue;
                List<Object> l = r.a.get(last);
                if (l == null) { l = new ArrayList<>(); r.a.put(last, l); }
                l.add(val);
            }
            return r;
        }

        private static int int4(byte[] d, int i) {
            return ((d[i] & 0xff) << 24) | ((d[i + 1] & 0xff) << 16) | ((d[i + 2] & 0xff) << 8) | (d[i + 3] & 0xff);
        }
    }

    /* ------------------------------------------------------------------ */
    /* Raster pages (PWG for IPP Everywhere printers, PCL for USB laser printers) */

    static final class Raster {
        interface Sink {
            void page(Bitmap page, int index, int total) throws IOException;
            void finish() throws IOException;
        }

        /** Draws each chosen page on an A4 sheet at dpi and hands it to the sink, one page at a time. */
        static void pages(File file, Job j, int dpi, boolean color, Sink sink) throws Exception {
            int w = Math.round(8.2677f * dpi), h = Math.round(11.6929f * dpi);
            // PCL printers can't print the paper's edge: keep fitted pages inside a 4% border there.
            float in = sink instanceof PclSink && !j.exact() ? 0.92f : 1f;
            if (j.isPdf()) {
                try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
                     PdfRenderer pr = new PdfRenderer(fd)) {
                    List<Integer> idx = new ArrayList<>();
                    for (int p = 0; p < pr.getPageCount(); p++) if (j.wants(p + 1)) idx.add(p);
                    if (idx.isEmpty()) throw new PrintError("bad_pages");
                    for (int k = 0; k < idx.size(); k++) {
                        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                        b.eraseColor(Color.WHITE);
                        try (PdfRenderer.Page pg = pr.openPage(idx.get(k))) {
                            float pw = pg.getWidth(), ph = pg.getHeight();
                            boolean rot = !j.exact() && pw > ph;
                            float sw = rot ? ph : pw, sh = rot ? pw : ph;
                            float s = j.exact() ? dpi / 72f : Math.min(w / sw, h / sh) * in;
                            float dx = j.exact() ? 0 : (w - sw * s) / 2f, dy = j.exact() ? 0 : (h - sh * s) / 2f;
                            Matrix m = new Matrix();
                            m.postScale(s, s);
                            if (rot) { m.postRotate(90); m.postTranslate(ph * s, 0); }
                            m.postTranslate(dx, dy);
                            pg.render(b, null, m, PdfRenderer.Page.RENDER_MODE_FOR_PRINT);
                        }
                        sink.page(b, k, idx.size());
                        b.recycle();
                    }
                }
            } else {
                Bitmap src = decode(file, Math.max(w, h));
                if (src == null) throw new PrintError("unsupported");
                Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                b.eraseColor(Color.WHITE);
                Canvas c = new Canvas(b);
                boolean rot = src.getWidth() > src.getHeight();
                float sw = rot ? src.getHeight() : src.getWidth(), sh = rot ? src.getWidth() : src.getHeight();
                float s = Math.min(w / sw, h / sh) * in;
                Matrix m = new Matrix();
                if (rot) { m.postRotate(90); m.postTranslate(src.getHeight(), 0); }
                m.postScale(s, s);
                m.postTranslate((w - sw * s) / 2f, (h - sh * s) / 2f);
                c.drawBitmap(src, m, new Paint(Paint.FILTER_BITMAP_FLAG));
                src.recycle();
                sink.page(b, 0, 1);
                b.recycle();
            }
            sink.finish();
        }

        static Bitmap decode(File f, int maxSide) {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(f.getPath(), o);
            if (o.outWidth <= 0) return null;
            int sample = 1;
            while (Math.max(o.outWidth, o.outHeight) / (sample * 2) >= maxSide) sample *= 2;
            BitmapFactory.Options o2 = new BitmapFactory.Options();
            o2.inSampleSize = sample;
            return BitmapFactory.decodeFile(f.getPath(), o2);
        }

        /** PWG Raster (PWG 5102.4): "RaS2" then per page a 1796-byte header and run-length lines. */
        static final class PwgSink implements Sink {
            final OutputStream out;
            final int dpi;
            final boolean rgb, duplex, urf, black1;
            boolean started;
            private static final int[] BAYER = {0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5};

            /** urf: Apple raster (AirPrint) instead of PWG raster. black1: PWG 1-bit black (dithered). */
            PwgSink(OutputStream out, int dpi, boolean rgb, boolean duplex, boolean urf, boolean black1) {
                this.out = out; this.dpi = dpi; this.rgb = rgb; this.duplex = duplex; this.urf = urf; this.black1 = black1 && !urf && !rgb;
            }

            @Override
            public void page(Bitmap b, int index, int total) throws IOException {
                int w = b.getWidth(), h = b.getHeight(), bpp = rgb ? 3 : 1;
                int lineLen = black1 ? (w + 7) / 8 : w * bpp;
                if (!started) {
                    if (urf) {
                        byte[] fh = new byte[12];
                        str(fh, 0, "UNIRAST");
                        int32(fh, 8, total);
                        out.write(fh);
                    } else out.write("RaS2".getBytes(StandardCharsets.US_ASCII));
                    started = true;
                }
                if (urf) {
                    byte[] ph = new byte[32];
                    ph[0] = (byte) (8 * bpp);          // bits per pixel
                    ph[1] = (byte) (rgb ? 1 : 0);      // 1 sRGB, 0 sGray
                    ph[2] = (byte) (duplex ? 3 : 1);   // 1 one-sided, 3 long edge
                    ph[3] = 4;                         // normal quality
                    int32(ph, 12, w);
                    int32(ph, 16, h);
                    int32(ph, 20, dpi);
                    out.write(ph);
                } else writePwgHeader(w, h, bpp, lineLen, total);
                int[] px = new int[w];
                byte[] line = new byte[lineLen], prev = null;
                int unit = black1 ? 1 : bpp;
                ByteArrayOutputStream enc = new ByteArrayOutputStream(lineLen + 64);
                int repeat = 0;
                for (int y = 0; y < h; y++) {
                    b.getPixels(px, 0, w, 0, y, w, 1);
                    if (black1) java.util.Arrays.fill(line, (byte) 0);
                    for (int x = 0; x < w; x++) {
                        int c = px[x];
                        int r = (c >> 16) & 0xff, g = (c >> 8) & 0xff, bl = c & 0xff;
                        if (rgb) { line[x * 3] = (byte) r; line[x * 3 + 1] = (byte) g; line[x * 3 + 2] = (byte) bl; }
                        else if (black1) {
                            int lum = (r * 299 + g * 587 + bl * 114) / 1000;
                            if (lum < BAYER[((y & 3) << 2) | (x & 3)] * 16 + 8) line[x >> 3] |= (byte) (0x80 >> (x & 7));
                        }
                        else line[x] = (byte) ((r * 299 + g * 587 + bl * 114) / 1000);
                    }
                    if (prev != null && repeat < 255 && java.util.Arrays.equals(prev, line)) { repeat++; continue; }
                    if (prev != null) emitLine(enc, prev, repeat, unit);
                    prev = line.clone();
                    repeat = 0;
                    if (enc.size() > 1 << 20) { enc.writeTo(out); enc.reset(); }
                }
                if (prev != null) emitLine(enc, prev, repeat, unit);
                enc.writeTo(out);
            }

            private void writePwgHeader(int w, int h, int bpp, int lineLen, int total) throws IOException {
                byte[] hd = new byte[1796];
                str(hd, 0, "PwgRaster");
                int32(hd, 272, duplex ? 1 : 0);
                int32(hd, 276, dpi);
                int32(hd, 280, dpi);
                int32(hd, 340, 1);
                int32(hd, 352, 595);
                int32(hd, 356, 842);
                int32(hd, 372, w);
                int32(hd, 376, h);
                int32(hd, 384, black1 ? 1 : 8);
                int32(hd, 388, black1 ? 1 : 8 * bpp);
                int32(hd, 392, lineLen);
                int32(hd, 396, 0);
                int32(hd, 400, black1 ? 3 : rgb ? 19 : 18);
                int32(hd, 420, bpp);
                int32(hd, 452, total);       // TotalPageCount
                int32(hd, 456, 1);           // CrossFeedTransform
                int32(hd, 460, 1);           // FeedTransform
                int32(hd, 472, w);           // ImageBoxRight
                int32(hd, 476, h);           // ImageBoxBottom
                int32(hd, 480, 0xFFFFFF);    // AlternatePrimary (white)
                str(hd, 1732, "iso_a4_210x297mm");
                out.write(hd);
            }

            private static void emitLine(ByteArrayOutputStream o, byte[] line, int repeat, int bpp) {
                o.write(repeat);
                int n = line.length / bpp, x = 0;
                while (x < n) {
                    int run = 1;
                    while (x + run < n && run < 128 && same(line, x, x + run, bpp)) run++;
                    if (run > 1) {
                        o.write(run - 1);
                        o.write(line, x * bpp, bpp);
                        x += run;
                    } else {
                        int lit = 1;
                        while (x + lit < n && lit < 128 && !(x + lit + 1 < n && same(line, x + lit, x + lit + 1, bpp))) lit++;
                        o.write(lit == 1 ? 0 : 257 - lit);
                        o.write(line, x * bpp, lit * bpp);
                        x += lit;
                    }
                }
            }

            private static boolean same(byte[] l, int a, int b, int bpp) {
                for (int i = 0; i < bpp; i++) if (l[a * bpp + i] != l[b * bpp + i]) return false;
                return true;
            }

            @Override public void finish() throws IOException { out.flush(); }
        }

        /** Pages drawn into a new PDF (A4), for printers that take only PDF. */
        static final class PdfSink implements Sink {
            final OutputStream out;
            final android.graphics.pdf.PdfDocument doc = new android.graphics.pdf.PdfDocument();

            PdfSink(OutputStream out) { this.out = out; }

            @Override
            public void page(Bitmap b, int index, int total) {
                android.graphics.pdf.PdfDocument.Page p = doc.startPage(new android.graphics.pdf.PdfDocument.PageInfo.Builder(595, 842, index + 1).create());
                Matrix m = new Matrix();
                m.postScale(595f / b.getWidth(), 842f / b.getHeight());
                p.getCanvas().drawBitmap(b, m, new Paint(Paint.FILTER_BITMAP_FLAG));
                doc.finishPage(p);
            }

            @Override public void finish() throws IOException { doc.writeTo(out); doc.close(); out.flush(); }
        }

        /** PCL 5 monochrome raster at 300 dpi (ordered dither), A4, optional long-edge duplex. */
        static final class PclSink implements Sink {
            final OutputStream out;
            final boolean duplex;
            boolean started;
            static final int[] BAYER = {0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38,
                60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45,
                5, 37, 63, 31, 55, 23, 61, 29, 53, 21};

            PclSink(OutputStream out, boolean duplex) { this.out = out; this.duplex = duplex; }

            private void s(String t) throws IOException { out.write(t.getBytes(StandardCharsets.ISO_8859_1)); }

            @Override
            public void page(Bitmap b, int index, int total) throws IOException {
                if (!started) {
                    s("\u001bE\u001b&l26A\u001b&l0O\u001b&l0E" + (duplex ? "\u001b&l1S" : "\u001b&l0S") + "\u001b*t300R");
                    started = true;
                }
                int w = b.getWidth(), h = b.getHeight(), bytes = (w + 7) / 8;
                s("\u001b*p0x0Y\u001b*r" + w + "S\u001b*r1A\u001b*b2M");
                int[] px = new int[w];
                byte[] row = new byte[bytes];
                ByteArrayOutputStream enc = new ByteArrayOutputStream(bytes + 32);
                for (int y = 0; y < h; y++) {
                    b.getPixels(px, 0, w, 0, y, w, 1);
                    java.util.Arrays.fill(row, (byte) 0);
                    boolean any = false;
                    for (int x = 0; x < w; x++) {
                        int c = px[x];
                        int lum = (((c >> 16) & 0xff) * 299 + ((c >> 8) & 0xff) * 587 + (c & 0xff) * 114) / 1000;
                        int th = BAYER[(y & 7) * 8 + (x & 7)] * 4 + 2;
                        if (lum < th) { row[x >> 3] |= (byte) (0x80 >> (x & 7)); any = true; }
                    }
                    enc.reset();
                    if (any) packbits(row, enc);
                    s("\u001b*b" + enc.size() + "W");
                    enc.writeTo(out);
                }
                s("\u001b*rB\f");
            }

            private static void packbits(byte[] d, ByteArrayOutputStream o) {
                int i = 0, n = d.length;
                while (i < n) {
                    int run = 1;
                    while (i + run < n && run < 128 && d[i + run] == d[i]) run++;
                    if (run > 1) { o.write(1 - run); o.write(d[i]); i += run; continue; }
                    int lit = 1;
                    while (i + lit < n && lit < 128 && !(i + lit + 1 < n && d[i + lit] == d[i + lit + 1])) lit++;
                    o.write(lit - 1);
                    o.write(d, i, lit);
                    i += lit;
                }
            }

            @Override public void finish() throws IOException { s("\u001bE"); out.flush(); }
        }

        private static void int32(byte[] b, int off, int v) {
            b[off] = (byte) (v >> 24); b[off + 1] = (byte) (v >> 16); b[off + 2] = (byte) (v >> 8); b[off + 3] = (byte) v;
        }

        private static void str(byte[] b, int off, String s) {
            byte[] x = s.getBytes(StandardCharsets.US_ASCII);
            System.arraycopy(x, 0, b, off, Math.min(63, x.length));
        }
    }

    private static void put(JSONObject o, String k, Object v) {
        try { o.put(k, v); } catch (Exception ignored) { }
    }
}
