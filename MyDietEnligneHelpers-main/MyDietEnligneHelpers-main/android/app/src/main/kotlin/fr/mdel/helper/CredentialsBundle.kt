package fr.mdel.helper

import org.json.JSONObject
import java.security.GeneralSecurityException
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** Asset written by the `encryptCredentials` Gradle task when the APK is built with a passphrase. */
const val BUNDLE_ASSET = "credentials.enc"

data class BundledCredentials(val email: String, val password: String, val mistralKey: String)

class WrongPassphrase : Exception("phrase secrète incorrecte")

/** `v1:<iterations>:<salt>:<iv>:<ciphertext>`, AES-256-GCM with a PBKDF2-HMAC-SHA256 key. */
fun decryptBundle(blob: String, passphrase: String): BundledCredentials {
    val parts = blob.trim().split(":")
    require(parts.size == 5 && parts[0] == "v1") { "format d'identifiants intégrés inconnu" }
    val (salt, iv, data) = parts.drop(2).map { Base64.getDecoder().decode(it) }
    val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        .generateSecret(PBEKeySpec(passphrase.toCharArray(), salt, parts[1].toInt(), 256)).encoded
    val plain = try {
        Cipher.getInstance("AES/GCM/NoPadding")
            .apply { init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv)) }
            .doFinal(data)
    } catch (e: GeneralSecurityException) {
        throw WrongPassphrase()
    }
    val json = JSONObject(String(plain, Charsets.UTF_8))
    return BundledCredentials(json.getString("email"), json.getString("password"), json.getString("mistral_key"))
}
