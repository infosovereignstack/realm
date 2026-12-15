package io.github.infosovereignstack.realm;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Small secrets (the ship's access code), encrypted with a key that never
 * leaves the Android Keystore. The code is kept so the app can log in
 * again by itself when the ship's cookie runs out.
 */
class Secrets {
    private static final String KEY = "realm-secrets";
    private final SharedPreferences prefs;

    Secrets(Context ctx) {
        prefs = ctx.getSharedPreferences("secrets", Context.MODE_PRIVATE);
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY)) return (SecretKey) ks.getKey(KEY, null);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return g.generateKey();
    }

    void put(String name, String value) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = c.getIV();
            byte[] ct = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            ByteBuffer b = ByteBuffer.allocate(1 + iv.length + ct.length);
            b.put((byte) iv.length).put(iv).put(ct);
            prefs.edit().putString(name, Base64.encodeToString(b.array(), Base64.NO_WRAP)).apply();
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    String get(String name) {
        String s = prefs.getString(name, null);
        if (s == null) return null;
        try {
            ByteBuffer b = ByteBuffer.wrap(Base64.decode(s, Base64.NO_WRAP));
            byte[] iv = new byte[b.get()];
            b.get(iv);
            byte[] ct = new byte[b.remaining()];
            b.get(ct);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
            return new String(c.doFinal(ct), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    void remove(String name) {
        prefs.edit().remove(name).apply();
    }
}
