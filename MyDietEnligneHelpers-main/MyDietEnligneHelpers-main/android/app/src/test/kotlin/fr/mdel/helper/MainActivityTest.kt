package fr.mdel.helper

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File

/** Drives the real activity like a user would, with the real Mistral API (never the site). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@GraphicsMode(GraphicsMode.Mode.NATIVE) // real JPEG decoding for the photo path
class MainActivityTest {
    private val key = System.getenv("MISTRAL_API_KEY").orEmpty()
    private lateinit var activity: MainActivity
    private val sent = mutableListOf<Recipe>()

    @Before
    fun setUp() {
        MainActivity.storeFactory = { PlainStore(it) }
        MainActivity.bundleLoader = { null }
        MainActivity.senderFactory = { { recipe -> sent += recipe; 4242 } }
    }

    private fun launch() {
        activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
    }

    /** Typed but never "Enregistrer": Analyser must still use them. */
    private fun typeSettings(mistralKey: String = key) {
        field("Email madietenligne.fr").setText("x@example.com")
        field("Mot de passe").setText("x")
        field("Clé API Mistral").setText(mistralKey)
    }

    @Test
    fun bundledCredentialsUnlockWithPassphrase() {
        val json = """{"email":"me@example.com","password":"pw","mistral_key":"mk"}"""
        MainActivity.bundleLoader = { encryptBundle(json, "bonne phrase") }
        launch()
        val unlockCard = (tagged<EditText>("passphrase").parent as View)
        assertEquals(View.VISIBLE, unlockCard.visibility)
        assertEquals(View.GONE, (field("Email madietenligne.fr").parent as View).visibility)

        tagged<EditText>("passphrase").setText("mauvaise")
        tagged<Button>("unlock").performClick()
        waitFor { status().startsWith("❌") }
        assertEquals("❌ phrase secrète incorrecte", status())
        assertEquals(null, PlainStore(activity).get(Store.EMAIL))

        tagged<EditText>("passphrase").setText("bonne phrase")
        tagged<Button>("unlock").performClick()
        waitFor { status().startsWith("🔓") }
        val store = PlainStore(activity)
        assertEquals(listOf("me@example.com", "pw", "mk"),
            listOf(Store.EMAIL, Store.PASSWORD, Store.MISTRAL_KEY).map { store.get(it) })
        assertEquals(View.GONE, unlockCard.visibility)
        assertEquals("me@example.com", field("Email madietenligne.fr").text.toString())
    }

    @Test
    fun missingSettingsOpenTheSettingsCard() {
        launch()
        val settingsCard = field("Email madietenligne.fr").parent as View
        tagged<Button>("settings_toggle").performClick() // hide it first
        assertEquals(View.GONE, settingsCard.visibility)
        tagged<EditText>("input").setText("2 oeufs, 10 min")
        tagged<Button>("analyse").performClick()
        assertEquals(View.VISIBLE, settingsCard.visibility)
        assertTrue(status().contains("Renseignez"))
    }

    @Test
    fun pasteButtonFillsTheText() {
        launch()
        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("r", "Crêpes\n250 g de farine"))
        tagged<Button>("paste").performClick()
        assertEquals("Crêpes\n250 g de farine", tagged<EditText>("input").text.toString())
        tagged<Button>("clear").performClick()
        assertEquals("", tagged<EditText>("input").text.toString())
    }

    @Test
    fun typedTextSurvivesRecreation() {
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        activity = controller.get()
        tagged<EditText>("input").setText("250 g de farine")
        controller.recreate() // rotation / dark mode switch
        activity = controller.get()
        assertEquals("250 g de farine", tagged<EditText>("input").text.toString())
    }

    @Test
    fun analyseThenSendClearsTheForm() {
        assumeTrue("MISTRAL_API_KEY not set", key.isNotBlank())
        launch()
        typeSettings()
        tagged<EditText>("input").setText(File("../../tests/fixtures/recipes/dev/05-pates-carbonara.txt").readText())
        analyseAndWait()
        assertEquals("Pâtes carbonara", tagged<TextView>("preview_title").text.toString())

        tagged<Button>("create").performClick()
        waitFor { tagged<View>("done_card").visibility == View.VISIBLE }
        assertEquals("Pâtes carbonara", sent.single().title)
        assertEquals("", tagged<EditText>("input").text.toString())
        assertEquals(View.GONE, tagged<View>("preview_card").visibility)
        assertTrue(tagged<TextView>("done_text").text.contains("4242"))
    }

    @Test
    fun analysePhotoFromGallery() {
        assumeTrue("MISTRAL_API_KEY not set", key.isNotBlank())
        val photo = File("../../photos").listFiles { f -> f.name.endsWith(".jpg") }?.minOrNull()
        assumeTrue("no photo in photos/", photo != null)
        launch()
        typeSettings()
        tagged<Button>("gallery").performClick()
        val picker = shadowOf(activity).nextStartedActivityForResult
        shadowOf(activity).receiveResult(picker.intent, Activity.RESULT_OK, Intent().setData(Uri.fromFile(photo)))
        assertEquals(View.VISIBLE, tagged<View>("photo_row").visibility)

        analyseAndWait()
        assertTrue("OCR text should replace the input", tagged<EditText>("input").text.length > 200)
        assertEquals(View.GONE, tagged<View>("photo_row").visibility)
    }

    private fun analyseAndWait() {
        val analyse = tagged<Button>("analyse")
        analyse.performClick()
        waitFor(180_000) { analyse.isEnabled }
        println("status: ${status()}")
        assertEquals("status: ${status()}", View.VISIBLE, tagged<View>("preview_card").visibility)
        assertEquals("Analyser", analyse.text.toString())
    }

    private fun waitFor(timeoutMs: Long = 30_000, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        do {
            Thread.sleep(100)
            ShadowLooper.idleMainLooper()
        } while (System.currentTimeMillis() < deadline && !condition())
    }

    private fun status() = tagged<TextView>("status").text.toString()

    @Suppress("UNCHECKED_CAST")
    private fun <T : View> tagged(tag: String): T =
        activity.window.decorView.findViewWithTag<View>(tag) as T? ?: error("no view tagged $tag")

    private fun field(hint: String): EditText {
        fun walk(v: View): List<View> =
            listOf(v) + if (v is android.view.ViewGroup) (0 until v.childCount).flatMap { walk(v.getChildAt(it)) } else emptyList()
        return walk(activity.window.decorView).filterIsInstance<EditText>().single { it.hint == hint }
    }
}
