import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

plugins {
    id("com.android.application")
}

android {
    namespace = "fr.mdel.helper"
    compileSdk = 36

    defaultConfig {
        applicationId = "fr.mdel.helper"
        minSdk = 26
        targetSdk = 36
        versionCode = 5
        versionName = "0.5"
    }
    testOptions.unitTests.isIncludeAndroidResources = true
}

/**
 * Encrypts USEREMAIL / USERPASSWORD / MISTRAL_API_KEY from the repo's .env into the
 * `credentials.enc` asset (format read by CredentialsBundle.kt). The key is derived from a
 * passphrase that is NOT in the APK: the app asks for it once, then keeps the credentials in
 * the Android Keystore. Values and passphrase are never logged; the asset lives in build/.
 *
 * Passphrase: -Pmdel.passphrase, else $MDEL_APP_PASSPHRASE, else APP_PASSPHRASE in the .env.
 * Env file: -Pmdel.env=path, default ../.env. No passphrase → no embedded credentials.
 */
abstract class EncryptCredentials : DefaultTask() {
    @get:Internal abstract val envFile: RegularFileProperty
    @get:Internal abstract val passphrase: Property<String>
    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    init {
        outputs.upToDateWhen { false } // inputs are secrets: don't fingerprint them, just rerun
    }

    @TaskAction
    fun encrypt() {
        val out = outputDir.get().asFile.apply { deleteRecursively(); mkdirs() }
        val env = envFile.get().asFile
        val values = if (env.exists()) {
            env.readLines()
                .map { it.trim() }
                .filter { it.isNotEmpty() && !it.startsWith("#") && "=" in it }
                .associate { it.substringBefore("=").trim() to it.substringAfter("=").trim().trim('"', '\'') }
        } else {
            emptyMap()
        }
        val pass = passphrase.orNull?.takeIf { it.isNotEmpty() } ?: values["APP_PASSPHRASE"].orEmpty()
        val names = listOf("USEREMAIL", "USERPASSWORD", "MISTRAL_API_KEY")
        val missing = names.filter { values[it].isNullOrEmpty() }
        if (pass.isEmpty() || missing.isNotEmpty()) {
            logger.lifecycle("encryptCredentials: no embedded credentials (passphrase set: ${pass.isNotEmpty()}, missing in ${env.name}: $missing)")
            return
        }
        val json = groovy.json.JsonOutput.toJson(mapOf(
            "email" to values["USEREMAIL"], "password" to values["USERPASSWORD"], "mistral_key" to values["MISTRAL_API_KEY"],
        ))
        val random = SecureRandom()
        val salt = ByteArray(16).also(random::nextBytes)
        val iv = ByteArray(12).also(random::nextBytes)
        val iterations = 600_000
        val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(PBEKeySpec(pass.toCharArray(), salt, iterations, 256)).encoded
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        val b64 = Base64.getEncoder()
        val blob = listOf("v1", iterations.toString(), b64.encodeToString(salt), b64.encodeToString(iv),
            b64.encodeToString(cipher.doFinal(json.toByteArray()))).joinToString(":")
        File(out, "credentials.enc").writeText(blob)
        logger.lifecycle("encryptCredentials: embedded encrypted credentials from ${env.name}")
    }
}

val encryptCredentials = tasks.register<EncryptCredentials>("encryptCredentials") {
    envFile.set(rootProject.layout.projectDirectory.file(
        providers.gradleProperty("mdel.env").orElse("../.env")))
    passphrase.set(providers.gradleProperty("mdel.passphrase").orElse(providers.environmentVariable("MDEL_APP_PASSPHRASE")))
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(encryptCredentials, EncryptCredentials::outputDir)
    }
}

dependencies {
    implementation("androidx.core:core:1.18.0") // FileProvider, for full-size camera photos
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517") // real org.json: android.jar only has stubs
    testImplementation("org.robolectric:robolectric:4.16")
}

tasks.withType<Test>().configureEach {
    // Live test reads the key from the environment; never printed.
    environment("MISTRAL_API_KEY", System.getenv("MISTRAL_API_KEY") ?: "")
    testLogging { events("passed", "failed", "skipped"); showStandardStreams = true; exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
