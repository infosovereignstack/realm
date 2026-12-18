package io.github.infosovereignstack.realm;

import android.util.Base64;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * A websocket from Java, for a party line's call server (Galène). The
 * page's own WebSocket sends the page's origin, which Galène refuses unless
 * its admin allowed it; Talon and Realm's desktop send none, and neither
 * does this. Text frames only: Galène's protocol is JSON.
 */
final class NativeSocket {
    private static final String TAG = "RealmSocket";
    private static final SecureRandom RANDOM = new SecureRandom();

    interface Events {
        void onOpen();
        void onMessage(String text);
        void onClose(int code, String reason);
        void onError(String message);
    }

    private final String url;
    private final Events events;
    private Socket socket;
    private OutputStream out;
    private volatile boolean closed = false;

    NativeSocket(String url, Events events) {
        this.url = url;
        this.events = events;
    }

    void connect() {
        Thread t = new Thread(this::run, "realm-socket");
        t.setDaemon(true);
        t.start();
    }

    private void run() {
        try {
            URI u = new URI(url);
            boolean tls = "wss".equalsIgnoreCase(u.getScheme()) || "https".equalsIgnoreCase(u.getScheme());
            String host = u.getHost();
            int port = u.getPort() > 0 ? u.getPort() : (tls ? 443 : 80);
            Socket s;
            if (tls) {
                SSLSocket ssl = (SSLSocket) SSLSocketFactory.getDefault().createSocket();
                ssl.connect(new InetSocketAddress(host, port), 15000);
                // SNI, then the name on the certificate must be the host's
                javax.net.ssl.SSLParameters p = ssl.getSSLParameters();
                p.setServerNames(java.util.Collections.singletonList(new javax.net.ssl.SNIHostName(host)));
                ssl.setSSLParameters(p);
                ssl.startHandshake();
                if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ssl.getSession()))
                    throw new IOException("the call server's certificate isn't for " + host);
                s = ssl;
            } else {
                s = new Socket();
                s.connect(new InetSocketAddress(host, port), 15000);
            }
            socket = s;
            s.setTcpNoDelay(true);
            out = s.getOutputStream();
            DataInputStream in = new DataInputStream(new BufferedInputStream(s.getInputStream()));

            byte[] nonce = new byte[16];
            RANDOM.nextBytes(nonce);
            String key = Base64.encodeToString(nonce, Base64.NO_WRAP);
            String path = (u.getRawPath() == null || u.getRawPath().isEmpty() ? "/" : u.getRawPath())
                    + (u.getRawQuery() == null ? "" : "?" + u.getRawQuery());
            boolean defaultPort = u.getPort() <= 0;
            String req = "GET " + path + " HTTP/1.1\r\n"
                    + "Host: " + host + (defaultPort ? "" : ":" + port) + "\r\n"
                    + "Upgrade: websocket\r\n"
                    + "Connection: Upgrade\r\n"
                    + "Sec-WebSocket-Key: " + key + "\r\n"
                    + "Sec-WebSocket-Version: 13\r\n"
                    + "User-Agent: Realm\r\n\r\n";
            synchronized (this) {
                out.write(req.getBytes(StandardCharsets.US_ASCII));
                out.flush();
            }
            String status = line(in);
            if (status == null || !status.matches("HTTP/1\\.\\d 101.*"))
                throw new IOException("the call server answered " + status);
            String accept = null;
            for (String h; (h = line(in)) != null && !h.isEmpty(); ) {
                int c = h.indexOf(':');
                if (c > 0 && h.substring(0, c).trim().equalsIgnoreCase("Sec-WebSocket-Accept"))
                    accept = h.substring(c + 1).trim();
            }
            String want = Base64.encodeToString(MessageDigest.getInstance("SHA-1").digest(
                    (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII)), Base64.NO_WRAP);
            if (!want.equals(accept)) throw new IOException("not a websocket");
            events.onOpen();
            read(in);
        } catch (Exception e) {
            if (!closed) {
                Log.w(TAG, "socket", e);
                events.onError(e.getMessage() == null ? "socket error" : e.getMessage());
                finish(1006, "");
            }
        }
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
        }
        if (c == -1 && b.size() == 0) return null;
        return b.toString("US-ASCII");
    }

    private void read(DataInputStream in) throws IOException {
        ByteArrayOutputStream message = new ByteArrayOutputStream();
        int messageOp = 0;
        while (!closed) {
            int b0 = in.read();
            if (b0 == -1) break;
            int b1 = in.readUnsignedByte();
            boolean fin = (b0 & 0x80) != 0;
            int op = b0 & 0x0f;
            boolean masked = (b1 & 0x80) != 0;
            long len = b1 & 0x7f;
            if (len == 126) len = in.readUnsignedShort();
            else if (len == 127) len = in.readLong();
            if (len < 0 || len > 16 * 1024 * 1024) throw new IOException("frame too large");
            byte[] mask = null;
            if (masked) {
                mask = new byte[4];
                in.readFully(mask);
            }
            byte[] data = new byte[(int) len];
            in.readFully(data);
            if (mask != null) for (int i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
            switch (op) {
                case 0x0: // continuation
                case 0x1: // text
                case 0x2: // binary
                    if (op != 0) {
                        messageOp = op;
                        message.reset();
                    }
                    message.write(data);
                    if (fin) {
                        if (messageOp == 0x1) events.onMessage(message.toString("UTF-8"));
                        message.reset();
                    }
                    break;
                case 0x8: { // close
                    int code = data.length >= 2 ? ((data[0] & 0xff) << 8) | (data[1] & 0xff) : 1005;
                    String reason = data.length > 2 ? new String(data, 2, data.length - 2, StandardCharsets.UTF_8) : "";
                    try {
                        frame(0x8, data.length >= 2 ? new byte[]{data[0], data[1]} : new byte[0]);
                    } catch (IOException e) {
                        // they're gone already
                    }
                    finish(code, reason);
                    return;
                }
                case 0x9: // ping
                    frame(0xA, data);
                    break;
                default: // pong, or something we don't speak
                    break;
            }
        }
        finish(1006, "");
    }

    /** One frame, masked as a client's must be. */
    private synchronized void frame(int op, byte[] payload) throws IOException {
        if (out == null) throw new IOException("not open");
        ByteArrayOutputStream f = new ByteArrayOutputStream(payload.length + 14);
        f.write(0x80 | op);
        int n = payload.length;
        if (n < 126) {
            f.write(0x80 | n);
        } else if (n < 65536) {
            f.write(0x80 | 126);
            f.write(n >>> 8);
            f.write(n);
        } else {
            f.write(0x80 | 127);
            for (int i = 7; i >= 0; i--) f.write((int) ((long) n >>> (8 * i)));
        }
        byte[] mask = new byte[4];
        RANDOM.nextBytes(mask);
        f.write(mask);
        for (int i = 0; i < n; i++) f.write(payload[i] ^ mask[i % 4]);
        out.write(f.toByteArray());
        out.flush();
    }

    void send(String text) throws IOException {
        frame(0x1, text.getBytes(StandardCharsets.UTF_8));
    }

    void close(int code, String reason) {
        if (closed) return;
        try {
            byte[] r = reason == null ? new byte[0] : reason.getBytes(StandardCharsets.UTF_8);
            byte[] p = new byte[2 + Math.min(r.length, 120)];
            p[0] = (byte) (code >>> 8);
            p[1] = (byte) code;
            System.arraycopy(r, 0, p, 2, p.length - 2);
            frame(0x8, p);
        } catch (IOException e) {
            // already gone
        }
        finish(code, reason == null ? "" : reason);
    }

    private void finish(int code, String reason) {
        synchronized (this) {
            if (closed) return;
            closed = true;
        }
        try {
            if (socket != null) socket.close();
        } catch (IOException e) {
            // closing anyway
        }
        events.onClose(code, reason);
    }
}
