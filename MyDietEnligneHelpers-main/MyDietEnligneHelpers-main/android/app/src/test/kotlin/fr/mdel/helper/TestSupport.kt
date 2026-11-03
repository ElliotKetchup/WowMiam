package fr.mdel.helper

import android.content.Context
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** Plain SharedPreferences store: Robolectric has no AndroidKeyStore. */
class PlainStore(context: Context) : Store {
    private val prefs = context.getSharedPreferences("test_store", Context.MODE_PRIVATE)
    override fun get(key: String): String? = prefs.getString(key, null)
    override fun put(key: String, value: String?) {
        prefs.edit().apply { if (value == null) remove(key) else putString(key, value) }.commit()
    }
}

/** Same format and algorithms as the encryptCredentials Gradle task (fewer iterations). */
fun encryptBundle(json: String, passphrase: String, iterations: Int = 1_000): String {
    val random = SecureRandom()
    val salt = ByteArray(16).also(random::nextBytes)
    val iv = ByteArray(12).also(random::nextBytes)
    val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        .generateSecret(PBEKeySpec(passphrase.toCharArray(), salt, iterations, 256)).encoded
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
    val b64 = Base64.getEncoder()
    return listOf("v1", iterations.toString(), b64.encodeToString(salt), b64.encodeToString(iv),
        b64.encodeToString(cipher.doFinal(json.toByteArray()))).joinToString(":")
}
