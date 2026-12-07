package de.lias.jimmypanel;

import android.content.Context;
import android.net.http.SslCertificate;
import android.os.Bundle;

import java.io.InputStream;
import java.net.URL;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/**
 * Android 5 kennt die Let's-Encrypt-Wurzel ISRG Root X1/X2 nicht, die WebView meldet deshalb
 * SSL_UNTRUSTED. Loesung ohne Sicherheitsloch: Die App baut selbst eine TLS-Verbindung zum Pi auf,
 * mit System-Wurzeln PLUS den beiden ISRG-Wurzeln (assets/*.der) und normaler Hostnamen-Pruefung.
 * Das Blatt-Zertifikat, das dabei sauber geprueft wurde, merkt sie sich (SHA-256). Die WebView darf
 * danach nur bei GENAU diesem Zertifikat weitermachen.
 */
final class CertCheck {
    private static final Set<String> verified = Collections.synchronizedSet(new HashSet<String>());
    private static SSLContext ctx;

    static synchronized SSLContext context(Context c) throws Exception {
        if (ctx != null) return ctx;
        final X509TrustManager sys = tm(null);
        KeyStore ks = KeyStore.getInstance(KeyStore.getDefaultType());
        ks.load(null, null);
        CertificateFactory cf = CertificateFactory.getInstance("X.509");
        for (String name : c.getAssets().list("")) {
            if (!name.endsWith(".der")) continue;
            InputStream in = c.getAssets().open(name);
            try { ks.setCertificateEntry(name, cf.generateCertificate(in)); } finally { in.close(); }
        }
        final X509TrustManager isrg = tm(ks);
        X509TrustManager both = new X509TrustManager() {
            public void checkClientTrusted(X509Certificate[] ch, String a) throws CertificateException { sys.checkClientTrusted(ch, a); }
            public void checkServerTrusted(X509Certificate[] ch, String a) throws CertificateException {
                try { sys.checkServerTrusted(ch, a); } catch (CertificateException e) { isrg.checkServerTrusted(ch, a); }
            }
            public X509Certificate[] getAcceptedIssuers() { return sys.getAcceptedIssuers(); }
        };
        SSLContext s = SSLContext.getInstance("TLS");
        s.init(null, new TrustManager[]{both}, null);
        ctx = s;
        return s;
    }

    private static X509TrustManager tm(KeyStore ks) throws Exception {
        TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        f.init(ks);
        for (TrustManager t : f.getTrustManagers()) if (t instanceof X509TrustManager) return (X509TrustManager) t;
        throw new IllegalStateException("kein X509TrustManager");
    }

    /** Verbindet sauber geprueft zu origin (https://host[:port]/) und merkt sich das Blatt-Zertifikat. */
    static boolean verify(Context c, String origin) {
        HttpsURLConnection con = null;
        try {
            con = (HttpsURLConnection) new URL(origin).openConnection();
            con.setSSLSocketFactory(context(c).getSocketFactory());
            con.setConnectTimeout(8000);
            con.setReadTimeout(8000);
            con.setRequestMethod("HEAD");
            con.getResponseCode();
            Certificate[] chain = con.getServerCertificates();
            if (chain.length == 0) return false;
            verified.add(sha256(chain[0].getEncoded()));
            return true;
        } catch (Exception e) {
            android.util.Log.w("JimmyPanel", "TLS-Pruefung fehlgeschlagen: " + e);
            return false;
        } finally {
            if (con != null) con.disconnect();
        }
    }

    /** true, wenn die WebView genau das Zertifikat sieht, das wir selbst geprueft haben. */
    static boolean matches(SslCertificate cert) {
        byte[] der = der(cert);
        return der != null && verified.contains(sha256(der));
    }

    static boolean hasDer(SslCertificate cert) { return der(cert) != null; }

    private static byte[] der(SslCertificate cert) {
        if (cert == null) return null;
        Bundle b = SslCertificate.saveState(cert);
        return b == null ? null : b.getByteArray("x509-certificate");
    }

    private static String sha256(byte[] d) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(d);
            StringBuilder s = new StringBuilder();
            for (byte x : h) s.append(String.format("%02x", x));
            return s.toString();
        } catch (Exception e) { throw new RuntimeException(e); }
    }
}
