package fr.mdel.helper

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Small key/value store for the credentials and the site session cookies. */
interface Store {
    fun get(key: String): String?
    fun put(key: String, value: String?)

    companion object {
        const val EMAIL = "email"
        const val PASSWORD = "password"
        const val MISTRAL_KEY = "mistral_key"
        const val COOKIES = "site_cookies"
        val ALL = listOf(EMAIL, PASSWORD, MISTRAL_KEY, COOKIES)
    }
}

/**
 * Values encrypted with an AES-256-GCM key that lives in the Android Keystore (never leaves the
 * secure hardware / TEE). Plain values from older app versions are migrated then deleted.
 */
class KeystoreStore(context: Context) : Store {
    private val prefs = context.getSharedPreferences("mdel_secure", Context.MODE_PRIVATE)
    private val key: SecretKey = loadOrCreateKey()

    init {
        val legacy = context.getSharedPreferences("mdel", Context.MODE_PRIVATE)
        if (legacy.all.isNotEmpty()) {
            Store.ALL.forEach { k -> legacy.getString(k, null)?.let { put(k, it) } }
            legacy.edit().clear().commit()
        }
    }

    override fun get(key: String): String? {
        val stored = prefs.getString(key, null) ?: return null
        return try {
            val (iv, data) = stored.split(":").map { Base64.getDecoder().decode(it) }
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, this.key, GCMParameterSpec(128, iv))
            String(cipher.doFinal(data), Charsets.UTF_8)
        } catch (e: GeneralSecurityException) {
            null // key gone (e.g. app data restored elsewhere): ask again
        }
    }

    override fun put(key: String, value: String?) {
        val editor = prefs.edit()
        if (value == null) {
            editor.remove(key)
        } else {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, this.key)
            val data = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            val b64 = Base64.getEncoder()
            editor.putString(key, b64.encodeToString(cipher.iv) + ":" + b64.encodeToString(data))
        }
        editor.commit()
    }

    private fun loadOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        (keyStore.getKey(ALIAS, null) as SecretKey?)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "mdel_store"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
