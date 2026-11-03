package fr.mdel.helper

import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.concurrent.thread

/** One screen: text or photo → Mistral (OCR + structuring) → preview → create (private) on the site. */
class MainActivity : Activity() {
    private val store: Store by lazy { storeFactory(this) }
    private val bundle: String? by lazy { bundleLoader(this) }
    private lateinit var ui: Ui

    private lateinit var scroll: ScrollView
    private lateinit var settings: LinearLayout
    private lateinit var email: EditText
    private lateinit var password: EditText
    private lateinit var mistralKey: EditText
    private lateinit var unlock: LinearLayout
    private lateinit var passphrase: EditText
    private lateinit var photoRow: LinearLayout
    private lateinit var thumbnail: ImageView
    private lateinit var input: EditText
    private lateinit var analyse: Button
    private lateinit var progress: ProgressBar
    private lateinit var status: TextView
    private lateinit var previewCard: LinearLayout
    private lateinit var previewBody: LinearLayout
    private lateinit var create: Button
    private lateinit var doneCard: LinearLayout
    private lateinit var doneText: TextView

    private var photo: Uri? = null
    private var recipe: Recipe? = null
    private val cameraFile by lazy { File(cacheDir, "photos/camera.jpg").apply { parentFile?.mkdirs() } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ui = Ui(this, Palette.of(this))
        buildUi()
        intent?.getStringExtra(Intent.EXTRA_TEXT)?.let { input.setText(it) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(Intent.EXTRA_TEXT)?.let { input.setText(it); clearPhoto() }
    }

    // ---------------------------------------------------------------- layout

    private fun buildUi() {
        val p = ui.p
        val root = ui.column().apply { setPadding(ui.dp(16), ui.dp(12), ui.dp(16), ui.dp(24)) }

        // Header: title + settings gear.
        val header = ui.row()
        val titles = ui.column()
        titles.addView(ui.text("Ma Diet Recettes", 26f, p.text, bold = true))
        titles.addView(ui.text("Photo ou texte → recette privée sur madietenligne.fr", 14f, p.muted))
        header.addView(titles, ui.params(width = 0, weight = 1f))
        val gear = ui.linkButton("⚙") { toggle(settings) }.apply {
            textSize = 22f
            tag = "settings_toggle"
            contentDescription = "Paramètres"
        }
        header.addView(gear)
        root.addView(header)

        unlock = ui.card().apply {
            addView(ui.section("🔐 Identifiants intégrés"))
            addView(ui.text("Entrez la phrase secrète une seule fois : ils seront ensuite gardés chiffrés sur ce téléphone.", 14f, p.muted), ui.params(top = 6))
            passphrase = ui.input("Phrase secrète", password = true).apply { tag = "passphrase" }
            addView(passphrase, ui.params(top = 12))
            addView(ui.primaryButton("Déverrouiller") { unlockBundle() }.apply { tag = "unlock" }, ui.params(top = 12))
        }
        root.addView(unlock, ui.params(top = 16))

        settings = ui.card().apply {
            addView(ui.section("⚙ Paramètres"))
            email = ui.input("Email madietenligne.fr", email = true).apply { setText(store.get(Store.EMAIL)) }
            password = ui.input("Mot de passe", password = true).apply { setText(store.get(Store.PASSWORD)) }
            mistralKey = ui.input("Clé API Mistral", password = true).apply { setText(store.get(Store.MISTRAL_KEY)) }
            email.id = ID_EMAIL
            password.id = ID_PASSWORD
            mistralKey.id = ID_MISTRAL_KEY
            listOf(email, password, mistralKey).forEach { addView(it, ui.params(top = 10)) }
            addView(ui.secondaryButton("Enregistrer") { saveSettings() }.apply { tag = "save_settings" }, ui.params(top = 12))
            addView(ui.text("Gardés chiffrés sur ce téléphone (Android Keystore).", 12f, p.muted), ui.params(top = 8))
        }
        root.addView(settings, ui.params(top = 16))

        val needsUnlock = !hasSettings() && bundle != null
        unlock.visibility = if (needsUnlock) View.VISIBLE else View.GONE
        settings.visibility = if (hasSettings() || needsUnlock) View.GONE else View.VISIBLE

        // 1 · Source: photo or text.
        val source = ui.card()
        source.addView(ui.section("1 · Recette"))
        val photoButtons = ui.row()
        photoButtons.addView(ui.secondaryButton("📷  Photo") { takePhoto() }.apply { tag = "camera" }, ui.params(width = 0, weight = 1f))
        photoButtons.addView(View(this), LinearLayout.LayoutParams(ui.dp(10), 1))
        photoButtons.addView(ui.secondaryButton("🖼  Galerie") { pickPhoto() }.apply { tag = "gallery" }, ui.params(width = 0, weight = 1f))
        source.addView(photoButtons, ui.params(top = 12))

        photoRow = ui.row().apply {
            background = ui.rounded(p.primarySoft, 14)
            setPadding(ui.dp(8), ui.dp(8), ui.dp(4), ui.dp(8))
            visibility = View.GONE
            tag = "photo_row"
        }
        thumbnail = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            clipToOutline = true
            background = ui.rounded(p.outline, 10)
        }
        photoRow.addView(thumbnail, LinearLayout.LayoutParams(ui.dp(56), ui.dp(56)))
        photoRow.addView(ui.text("Photo prête\nle texte sera lu par OCR", 14f, p.text).apply {
            setPadding(ui.dp(12), 0, 0, 0)
        }, ui.params(width = 0, weight = 1f))
        photoRow.addView(ui.linkButton("✕") { clearPhoto() }.apply { contentDescription = "Retirer la photo" })
        source.addView(photoRow, ui.params(top = 12))

        source.addView(ui.text("ou", 13f, p.muted).apply { gravity = Gravity.CENTER }, ui.params(top = 10))
        input = ui.input("Collez ou tapez le texte de la recette…", lines = 7).apply { tag = "input"; id = ID_INPUT }
        source.addView(input, ui.params(top = 6))
        val textActions = ui.row().apply { gravity = Gravity.END }
        textActions.addView(ui.linkButton("📋  Coller") { paste() }.apply { tag = "paste" })
        textActions.addView(ui.linkButton("Effacer") { input.setText("") }.apply { tag = "clear" })
        source.addView(textActions)
        root.addView(source, ui.params(top = 16))

        analyse = ui.primaryButton("Analyser") { analyse() }.apply { tag = "analyse" }
        root.addView(analyse, ui.params(top = 16))

        val statusRow = ui.row().apply {
            setPadding(ui.dp(12), ui.dp(10), ui.dp(12), ui.dp(10))
            visibility = View.GONE
            tag = "status_row"
        }
        progress = ProgressBar(this).apply {
            isIndeterminate = true
            indeterminateTintList = android.content.res.ColorStateList.valueOf(p.primary)
            visibility = View.GONE
        }
        statusRow.addView(progress, LinearLayout.LayoutParams(ui.dp(22), ui.dp(22)).apply { rightMargin = ui.dp(10) })
        status = ui.text("", 14f).apply { tag = "status" }
        statusRow.addView(status, ui.params(width = 0, weight = 1f))
        root.addView(statusRow, ui.params(top = 12))

        // 2 · Preview, then send.
        previewCard = ui.card().apply { visibility = View.GONE; tag = "preview_card" }
        previewCard.addView(ui.section("2 · Aperçu"))
        previewBody = ui.column()
        previewCard.addView(previewBody, ui.params(top = 8))
        previewCard.addView(ui.text("Une erreur ? Corrigez le texte plus haut puis relancez « Analyser ».", 13f, p.muted), ui.params(top = 14))
        create = ui.primaryButton(SEND_LABEL) { createRecipe() }.apply { tag = "create" }
        previewCard.addView(create, ui.params(top = 12))
        root.addView(previewCard, ui.params(top = 16))

        doneCard = ui.card().apply {
            background = ui.rounded(p.successSoft, 20)
            elevation = 0f
            visibility = View.GONE
            tag = "done_card"
        }
        doneText = ui.text("", 16f, p.success, bold = true).apply { tag = "done_text" }
        doneCard.addView(doneText)
        doneCard.addView(ui.text("Privée, visible dans « Mes recettes » sur le site.", 14f, p.text), ui.params(top = 4))
        doneCard.addView(ui.secondaryButton("Nouvelle recette") { doneCard.visibility = View.GONE; scrollTo(0) }, ui.params(top = 12))
        root.addView(doneCard, ui.params(top = 16))

        scroll = ScrollView(this).apply {
            setBackgroundColor(p.background)
            isFillViewport = true
            addView(root)
        }
        // Android 15+ draws apps edge to edge: pad by the system bars and the keyboard.
        scroll.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
        setContentView(scroll)
        @Suppress("DEPRECATION") // no-ops on Android 15+, where the bars are transparent
        window.statusBarColor = p.background
        @Suppress("DEPRECATION")
        window.navigationBarColor = p.background
        if (Build.VERSION.SDK_INT >= 30 && !p.dark) {
            // Light background behind the bars: use dark icons.
            val light = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(light, light)
        }
    }

    /** Preview of the structured recipe: title, chips, ingredients, numbered steps. */
    private fun renderPreview(r: Recipe) {
        val p = ui.p
        previewBody.removeAllViews()
        previewBody.addView(ui.text(r.title, 22f, p.text, bold = true).apply { tag = "preview_title" })
        if (r.description.isNotBlank()) {
            previewBody.addView(ui.text(r.description, 14f, p.muted), ui.params(top = 4))
        }
        val chips = ui.row()
        val difficulty = DIFFICULTY_LABELS[r.difficulty] ?: r.difficulty
        val times = if (r.preparationTime > 0) "⏱ ${r.preparationTime} / ${r.totalTime} min" else "⏱ ${r.totalTime} min"
        listOf("👥 ${r.people} pers.", times, "⭐ $difficulty").forEachIndexed { i, label ->
            chips.addView(ui.chip(label), LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { if (i > 0) leftMargin = ui.dp(6) })
        }
        previewBody.addView(chips, ui.params(top = 12))

        previewBody.addView(ui.text("Ingrédients", 16f, p.text, bold = true), ui.params(top = 18))
        r.ingredients.forEach { ing ->
            val qty = if (ing.quantity % 1.0 == 0.0) ing.quantity.toLong().toString() else ing.quantity.toString()
            val unit = UNIT_LABELS[ing.unit] ?: ing.unit
            val line = ui.row().apply { gravity = Gravity.TOP }
            line.addView(ui.text("•", 15f, p.primary, bold = true).apply { setPadding(0, 0, ui.dp(10), 0) })
            line.addView(ui.text(listOf(qty, unit).filter { it.isNotEmpty() }.joinToString(" "), 15f, p.text, bold = true)
                .apply { setPadding(0, 0, ui.dp(6), 0) })
            line.addView(ui.text(ing.name, 15f), ui.params(width = 0, weight = 1f))
            previewBody.addView(line, ui.params(top = 6))
        }

        previewBody.addView(ui.text("Étapes", 16f, p.text, bold = true), ui.params(top = 18))
        r.steps.forEachIndexed { i, step ->
            val line = ui.row().apply { gravity = Gravity.TOP }
            line.addView(ui.badge(i + 1), LinearLayout.LayoutParams(ui.dp(24), ui.dp(24)).apply { rightMargin = ui.dp(10) })
            line.addView(ui.text(step, 15f), ui.params(width = 0, weight = 1f))
            previewBody.addView(line, ui.params(top = 10))
        }
    }

    // ---------------------------------------------------------------- settings

    private fun toggle(view: View) {
        view.visibility = if (view.visibility == View.VISIBLE) View.GONE else View.VISIBLE
        if (view.visibility == View.VISIBLE) scrollTo(0)
    }

    private fun hasSettings() = listOf(Store.EMAIL, Store.PASSWORD, Store.MISTRAL_KEY).all { !store.get(it).isNullOrBlank() }

    private fun saveSettings() {
        storeSettings()
        hideKeyboard()
        settings.visibility = View.GONE
        show("Paramètres enregistrés.", Kind.SUCCESS)
    }

    /** Typed settings count even if "Enregistrer" was never tapped. */
    private fun storeSettings() {
        val newEmail = email.text.toString().trim()
        val newPassword = password.text.toString()
        val newKey = mistralKey.text.toString().trim()
        if (newEmail != store.get(Store.EMAIL).orEmpty() || newPassword != store.get(Store.PASSWORD).orEmpty()) {
            store.put(Store.COOKIES, null) // new account → new session
        }
        store.put(Store.EMAIL, newEmail)
        store.put(Store.PASSWORD, newPassword)
        store.put(Store.MISTRAL_KEY, newKey)
    }

    private fun unlockBundle() {
        val blob = bundle ?: return
        val secret = passphrase.text.toString()
        hideKeyboard()
        show("Déverrouillage…", Kind.BUSY)
        background(onDone = {}) {
            val credentials = decryptBundle(blob, secret) // PBKDF2: a few seconds on purpose
            store.put(Store.COOKIES, null)
            store.put(Store.EMAIL, credentials.email)
            store.put(Store.PASSWORD, credentials.password)
            store.put(Store.MISTRAL_KEY, credentials.mistralKey)
            ui {
                email.setText(credentials.email)
                password.setText(credentials.password)
                mistralKey.setText(credentials.mistralKey)
                passphrase.setText("")
                unlock.visibility = View.GONE
                show("🔓 Identifiants déverrouillés et gardés chiffrés sur ce téléphone.", Kind.SUCCESS, toast = true)
            }
        }
    }

    // ---------------------------------------------------------------- source

    private fun takePhoto() {
        val uri = FileProvider.getUriForFile(this, "fr.mdel.helper.files", cameraFile)
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            startActivityForResult(intent, REQUEST_CAMERA)
        } catch (e: Exception) {
            show("Pas d'appli photo : ${e.message}", Kind.ERROR, toast = true)
        }
    }

    private fun pickPhoto() {
        startActivityForResult(Intent(Intent.ACTION_GET_CONTENT).setType("image/*"), REQUEST_GALLERY)
    }

    @Deprecated("Platform Activity API, fine for this single-screen app")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        val uri = when (requestCode) {
            REQUEST_CAMERA -> Uri.fromFile(cameraFile)
            REQUEST_GALLERY -> data?.data
            else -> return
        } ?: return
        photo = uri
        photoRow.visibility = View.VISIBLE
        thumbnail.setImageBitmap(null)
        thread {
            val small = runCatching { decode(uri, 192) }.getOrNull()
            ui { if (photo == uri) thumbnail.setImageBitmap(small) }
        }
    }

    private fun clearPhoto() {
        photo = null
        photoRow.visibility = View.GONE
        thumbnail.setImageBitmap(null)
    }

    private fun paste() {
        val clip = (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip
        val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString()
        if (text.isNullOrBlank()) {
            show("Le presse-papiers est vide.", Kind.ERROR)
        } else {
            input.setText(text)
            clearPhoto()
        }
    }

    // ---------------------------------------------------------------- actions

    private fun analyse() {
        hideKeyboard()
        storeSettings()
        if (!hasSettings()) {
            if (bundle != null) {
                unlock.visibility = View.VISIBLE
                show("Entrez d'abord la phrase secrète puis « Déverrouiller ».", Kind.ERROR, toast = true)
            } else {
                settings.visibility = View.VISIBLE
                show("Renseignez d'abord email, mot de passe et clé Mistral (⚙).", Kind.ERROR, toast = true)
            }
            scrollTo(0)
            return
        }
        val photo = photo
        val text = input.text.toString()
        if (photo == null && text.isBlank()) {
            show("Prenez une photo ou collez un texte.", Kind.ERROR, toast = true)
            return
        }
        recipe = null
        previewCard.visibility = View.GONE
        doneCard.visibility = View.GONE
        analyse.isEnabled = false
        analyse.text = "Analyse en cours…"
        show("Envoi à Mistral…", Kind.BUSY)
        background(onDone = { analyse.isEnabled = true; analyse.text = "Analyser" }) {
            val mistral = Mistral(
                store.get(Store.MISTRAL_KEY).orEmpty(),
                assets.open("system_prompt.txt").bufferedReader().use { it.readText() },
                JSONObject(assets.open("extracted_recipe.schema.json").bufferedReader().use { it.readText() }),
            )
            val source = if (photo != null) {
                ui { show("Lecture de la photo (OCR)…", Kind.BUSY) }
                mistral.ocr(loadJpeg(photo)).also { ocrText ->
                    ui { input.setText(ocrText); clearPhoto() }
                }
            } else {
                text
            }
            ui { show("Structuration de la recette (≈ 20 s)…", Kind.BUSY) }
            val result = mistral.extract(source)
            ui {
                recipe = result
                renderPreview(result)
                create.isEnabled = true
                previewCard.visibility = View.VISIBLE
                hideStatus()
                previewCard.post { scrollTo(previewCard.top) }
            }
        }
    }

    private fun createRecipe() {
        val recipe = recipe ?: return
        create.isEnabled = false
        create.text = "Envoi…"
        show("Création sur madietenligne.fr…", Kind.BUSY)
        background(onDone = { create.text = SEND_LABEL }) {
            val id = senderFactory(store)(recipe)
            ui {
                // Sent: start over with an empty form.
                this.recipe = null
                input.setText("")
                clearPhoto()
                previewCard.visibility = View.GONE
                previewBody.removeAllViews()
                hideStatus()
                doneText.text = "✅ « ${recipe.title} » créée (id $id)"
                doneCard.visibility = View.VISIBLE
                Toast.makeText(this, "Recette créée ✅", Toast.LENGTH_SHORT).show()
                doneCard.post { scrollTo(doneCard.top) }
            }
        }
    }

    // ---------------------------------------------------------------- helpers

    /** Photos are ~12 MP: downscale to ≤ 2000 px and re-encode before uploading. */
    private fun loadJpeg(uri: Uri): ByteArray {
        val bitmap = decode(uri, 2000) ?: throw MistralError("photo illisible")
        return ByteArrayOutputStream().use { out ->
            bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
            out.toByteArray()
        }
    }

    private fun decode(uri: Uri, maxSide: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        contentResolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, bounds) }
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
        return contentResolver.openInputStream(uri).use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        }
    }

    private fun background(onDone: () -> Unit, work: () -> Unit) {
        thread {
            try {
                work()
            } catch (e: Exception) {
                ui {
                    show("❌ ${e.message ?: e.javaClass.simpleName}", Kind.ERROR, toast = true)
                    if (recipe != null) create.isEnabled = true
                }
            } finally {
                ui(onDone)
            }
        }
    }

    private fun ui(block: () -> Unit) = runOnUiThread(block)

    private enum class Kind { INFO, BUSY, SUCCESS, ERROR }

    /** Status pill under "Analyser", scrolled into view (the keyboard / long text used to hide it). */
    private fun show(message: String, kind: Kind = Kind.INFO, toast: Boolean = false) {
        val p = ui.p
        val row = status.parent as View
        row.visibility = View.VISIBLE
        status.text = message
        progress.visibility = if (kind == Kind.BUSY) View.VISIBLE else View.GONE
        val (fill, color) = when (kind) {
            Kind.ERROR -> p.errorSoft to p.error
            Kind.SUCCESS -> p.successSoft to p.success
            else -> p.primarySoft to p.text
        }
        row.background = ui.rounded(fill, 14)
        status.setTextColor(color)
        row.post { scrollTo(maxOf(0, row.top - ui.dp(80))) }
        if (toast) Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    }

    private fun hideStatus() {
        (status.parent as View).visibility = View.GONE
        status.text = ""
    }

    private fun scrollTo(y: Int) = scroll.post { scroll.smoothScrollTo(0, y) }

    private fun hideKeyboard() {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.hideSoftInputFromWindow(scroll.windowToken, 0)
        currentFocus?.clearFocus()
    }

    companion object {
        private const val REQUEST_CAMERA = 1
        private const val REQUEST_GALLERY = 2
        // Fixed ids so Android keeps typed text across rotation / dark mode switches.
        private const val ID_INPUT = 0x7f0f0001
        private const val ID_EMAIL = 0x7f0f0002
        private const val ID_PASSWORD = 0x7f0f0003
        private const val ID_MISTRAL_KEY = 0x7f0f0004
        private const val SEND_LABEL = "Envoyer sur madietenligne.fr  🔒"
        private val DIFFICULTY_LABELS = mapOf("EASY" to "Facile", "MEDIUM" to "Moyen", "HARD" to "Difficile")
        private val UNIT_LABELS = mapOf("cc" to "c. à café", "cs" to "c. à soupe", "empty" to "")

        /** Swappable for Robolectric, which has no AndroidKeyStore. */
        var storeFactory: (Context) -> Store = { KeystoreStore(it) }
        var bundleLoader: (Context) -> String? = { context ->
            if (context.assets.list("")?.contains(BUNDLE_ASSET) == true) {
                context.assets.open(BUNDLE_ASSET).bufferedReader().use { it.readText() }
            } else {
                null
            }
        }

        /** Creates the recipe on the site and returns its id; swappable so tests never touch the site. */
        var senderFactory: (Store) -> (Recipe) -> Int = { store ->
            { recipe ->
                SiteClient(store, store.get(Store.EMAIL).orEmpty(), store.get(Store.PASSWORD).orEmpty())
                    .createRecipe(toPayload(recipe))
            }
        }
    }
}
