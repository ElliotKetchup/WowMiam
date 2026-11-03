package fr.mdel.helper

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

class MistralError(message: String) : Exception(message)

/** Port of mdel.ocr.RecipeOcr + mdel.extract.RecipeExtractor. */
class Mistral(private val apiKey: String, private val systemPrompt: String, private val schema: JSONObject) {

    fun ocr(jpeg: ByteArray): String {
        val url = "data:image/jpeg;base64," + Base64.encodeToString(jpeg, Base64.NO_WRAP)
        val body = JSONObject()
            .put("model", OCR_MODEL)
            .put("document", JSONObject().put("type", "image_url").put("image_url", url))
        val pages = post("/ocr", body).getJSONArray("pages")
        val text = (0 until pages.length())
            .joinToString("\n\n") { pages.getJSONObject(it).getString("markdown").replace(IMAGE_REF, "").trim() }
            .trim()
        if (text.isEmpty()) throw MistralError("aucun texte trouvé sur la photo")
        return text
    }

    /** One retry with the validation error, like the Python extractor. */
    fun extract(text: String): Recipe {
        val messages = JSONArray()
            .put(JSONObject().put("role", "system").put("content", systemPrompt))
            .put(JSONObject().put("role", "user").put("content", text))
        var answer = complete(messages)
        try {
            return toRecipe(JSONObject(answer), text)
        } catch (e: Exception) {
            messages.put(JSONObject().put("role", "assistant").put("content", answer))
            messages.put(JSONObject().put("role", "user").put("content", "Ce JSON est invalide :\n${e.message}\nCorrige-le."))
        }
        answer = complete(messages)
        try {
            return toRecipe(JSONObject(answer), text)
        } catch (e: Exception) {
            throw MistralError("recette invalide après nouvel essai : ${e.message}")
        }
    }

    private fun complete(messages: JSONArray): String {
        val body = JSONObject()
            .put("model", CHAT_MODEL)
            .put("temperature", 0)
            .put("messages", messages)
            .put("response_format", JSONObject().put("type", "json_schema")
                .put("json_schema", JSONObject().put("name", "recipe").put("schema", schema)))
        return post("/chat/completions", body)
            .getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content")
    }

    private fun post(path: String, body: JSONObject): JSONObject {
        val response = http(
            "POST", API + path,
            mapOf("Authorization" to "Bearer $apiKey", "Content-Type" to "application/json"),
            body.toString().toByteArray(),
        )
        if (response.code != 200) throw MistralError("Mistral ${response.code} : ${response.body.take(300)}")
        return JSONObject(response.body)
    }

    companion object {
        const val API = "https://api.mistral.ai/v1"
        const val OCR_MODEL = "mistral-ocr-latest"
        const val CHAT_MODEL = "mistral-large-latest"
        private val IMAGE_REF = Regex("""!\[[^\]]*]\([^)]*\)\n?""")
    }
}
