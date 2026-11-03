package fr.mdel.helper

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

class PipelineTest {
    private val assets = File("src/main/assets")

    @Test
    fun payloadMatchesBodyTheSiteAccepted() {
        val recipe = Recipe(
            title = "zz test mdel (à supprimer)", description = "test auto",
            preparationTime = 10, totalTime = 20, people = 2, difficulty = "MEDIUM",
            ingredients = listOf(Ingredient("Carotte", 150.5, "g"), Ingredient("Huile d'olive", 1.0, "cs")),
            steps = listOf("Éplucher les carottes.", "Cuire 10 min."),
        )
        // Same reference as tests/test_recipe.py::ACCEPTED_PAYLOAD (site id 7001).
        val accepted = JSONObject("""
            {"id": null, "title": "zz test mdel (à supprimer)", "description": "test auto",
             "picture": null, "total_time": 20, "preparation_time": 10, "difficulty": "MEDIUM",
             "people": 2, "public": 0, "image_host": null,
             "ciqual": {"kcal": 0, "proteines": 0, "glucides": 0, "lipides": 0, "fibres": 0, "calcium": 0,
                        "fer": 0, "magnesium": 0, "phosphore": 0, "potassium": 0, "sodium": 0,
                        "vitamine_c": 0, "ag_satures": 0, "sucres": 0, "foods": []},
             "ingredients": [
               {"ing_id": 1, "ing_title": "Carotte", "ing_unit": "g", "ing_quantity": 150.5},
               {"ing_id": 2, "ing_title": "Huile d'olive", "ing_unit": "cs", "ing_quantity": 1}],
             "instructions": [
               {"int_id": 1, "int_order": 1, "int_description": "Éplucher les carottes.", "int_picture": null},
               {"int_id": 2, "int_order": 2, "int_description": "Cuire 10 min.", "int_picture": null}]}
        """)
        assertEquals(plain(accepted), plain(toPayload(recipe)))
    }

    /** What the "Analyser" button does for pasted text, against the real Mistral API. */
    @Test
    fun analyseTextLive() {
        val key = System.getenv("MISTRAL_API_KEY").orEmpty()
        assumeTrue("MISTRAL_API_KEY not set", key.isNotBlank())
        val mistral = Mistral(
            key,
            File(assets, "system_prompt.txt").readText(),
            JSONObject(File(assets, "extracted_recipe.schema.json").readText()),
        )
        val text = File("../../tests/fixtures/recipes/dev/01-quiche-lorraine.txt").readText()
        val recipe = mistral.extract(text)
        println(formatRecipe(recipe))
        assertEquals(6, recipe.people)
        assertEquals("MEDIUM", recipe.difficulty)
        assertEquals(20 to 60, recipe.preparationTime to recipe.totalTime)
        assertEquals(8, recipe.ingredients.size)
    }

    /** JSON → plain Kotlin values, numbers as Double, so 1 == 1.0 and key order doesn't matter. */
    private fun plain(v: Any?): Any? = when (v) {
        is JSONObject -> v.keys().asSequence().associateWith { plain(v.get(it)) }
        is JSONArray -> (0 until v.length()).map { plain(v.get(it)) }
        is Number -> v.toDouble()
        JSONObject.NULL -> null
        else -> v
    }
}
