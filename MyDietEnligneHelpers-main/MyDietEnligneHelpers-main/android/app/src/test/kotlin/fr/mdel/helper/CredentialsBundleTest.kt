package fr.mdel.helper

import org.junit.Assert.assertEquals
import org.junit.Test

class CredentialsBundleTest {
    private val json = """{"email":"a@b.c","password":"p@ss:w\"rd","mistral_key":"k"}"""

    @Test
    fun decryptsWithTheRightPassphrase() {
        val blob = encryptBundle(json, "phrase secrète")
        assertEquals(BundledCredentials("a@b.c", "p@ss:w\"rd", "k"), decryptBundle(blob, "phrase secrète"))
    }

    @Test(expected = WrongPassphrase::class)
    fun wrongPassphraseIsRejected() {
        decryptBundle(encryptBundle(json, "phrase secrète"), "autre")
    }

    @Test(expected = IllegalArgumentException::class)
    fun unknownFormatIsRejected() {
        decryptBundle("v2:1:a:b:c", "x")
    }
}
