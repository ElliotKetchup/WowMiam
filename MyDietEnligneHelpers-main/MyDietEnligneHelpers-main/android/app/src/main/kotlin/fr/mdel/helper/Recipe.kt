package fr.mdel.helper

import org.json.JSONArray
import org.json.JSONObject

/**
 * Port of mdel.extract.ExtractedRecipe.to_recipe + mdel.recipe (validation, to_payload).
 * Rules hard-coded on purpose: recipes are always private and never carry Ciqual data.
 */
data class Ingredient(val name: String, val quantity: Double, val unit: String)

data class Recipe(
    val title: String,
    val description: String,
    val preparationTime: Int,
    val totalTime: Int,
    val people: Int,
    val difficulty: String,
    val ingredients: List<Ingredient>,
    val steps: List<String>,
)

class InvalidRecipe(message: String) : Exception(message)

private val UNITS = setOf("g", "kg", "ml", "cl", "l", "cc", "cs", "empty")
private val DIFFICULTIES = setOf("EASY", "MEDIUM", "HARD")
private val CIQUAL_TOTALS = listOf(
    "kcal", "proteines", "glucides", "lipides", "fibres", "calcium", "fer", "magnesium",
    "phosphore", "potassium", "sodium", "vitamine_c", "ag_satures", "sucres",
)

/** LLM JSON (ExtractedRecipe schema) → validated Recipe, with defaults applied in code. */
fun toRecipe(extracted: JSONObject, source: String): Recipe {
    fun optInt(key: String): Int? = if (extracted.isNull(key)) null else extracted.getInt(key)
    fun optStr(key: String): String? = if (extracted.isNull(key)) null else extracted.getString(key)
    fun norm(s: String) = s.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")
    fun quoted(key: String) = optStr(key)?.let { it.isNotBlank() && norm(it) in norm(source) } == true

    val prep = optInt("preparation_time")
    val stated = listOfNotNull(prep, optInt("cooking_time"), optInt("resting_time")).sum()
    val total = optInt("total_time")?.takeIf { it > 0 }
        ?: stated.takeIf { it > 0 }
        ?: optInt("estimated_total_time")
        ?: 0

    val ingredients = (0 until extracted.getJSONArray("ingredients").length()).map { i ->
        val o = extracted.getJSONArray("ingredients").getJSONObject(i)
        Ingredient(o.getString("name").trim(), o.getDouble("quantity"), o.optString("unit", "empty"))
    }
    val steps = (0 until extracted.getJSONArray("steps").length())
        .map { extracted.getJSONArray("steps").getString(it).trim() }

    val recipe = Recipe(
        title = extracted.getString("title").trim(),
        description = extracted.optString("description", ""),
        preparationTime = prep ?: 0,
        totalTime = total,
        people = (if (quoted("people_quote")) optInt("people") else null) ?: 2,
        difficulty = (if (quoted("difficulty_quote")) optStr("difficulty") else null) ?: "EASY",
        ingredients = ingredients,
        steps = steps,
    )
    validate(recipe)
    return recipe
}

private fun validate(r: Recipe) {
    val errors = buildList {
        if (r.title.isBlank() || r.title.length > 255) add("title must be 1-255 characters")
        if (r.preparationTime < 0 || r.totalTime < 0) add("times must be >= 0")
        if (r.preparationTime <= 0 && r.totalTime <= 0) add("preparation_time or total_time must be > 0")
        if (r.people < 1) add("people must be >= 1")
        if (r.difficulty !in DIFFICULTIES) add("difficulty must be one of $DIFFICULTIES")
        if (r.ingredients.isEmpty()) add("at least one ingredient")
        r.ingredients.forEach {
            if (it.name.isBlank() || it.name.length > 255) add("ingredient name must be 1-255 characters")
            if (it.quantity <= 0) add("ingredient '${it.name}' quantity must be > 0")
            if (it.unit !in UNITS) add("ingredient '${it.name}' unit must be one of $UNITS")
        }
        if (r.steps.isEmpty() || r.steps.any { it.isBlank() }) add("at least one step, none empty")
    }
    if (errors.isNotEmpty()) throw InvalidRecipe(errors.joinToString("; "))
}

/** Same JSON as mdel.recipe.to_payload (accepted by the site in the live round trip). */
fun toPayload(r: Recipe): JSONObject {
    val ciqual = JSONObject()
    CIQUAL_TOTALS.forEach { ciqual.put(it, 0) }
    ciqual.put("foods", JSONArray())
    val ingredients = JSONArray()
    r.ingredients.forEachIndexed { i, ing ->
        val qty: Any = if (ing.quantity % 1.0 == 0.0) ing.quantity.toLong() else ing.quantity
        ingredients.put(JSONObject().put("ing_id", i + 1).put("ing_title", ing.name)
            .put("ing_unit", ing.unit).put("ing_quantity", qty))
    }
    val instructions = JSONArray()
    r.steps.forEachIndexed { i, step ->
        instructions.put(JSONObject().put("int_id", i + 1).put("int_order", i + 1)
            .put("int_description", step).put("int_picture", JSONObject.NULL))
    }
    return JSONObject()
        .put("id", JSONObject.NULL)
        .put("title", r.title)
        .put("description", r.description)
        .put("picture", JSONObject.NULL)
        .put("total_time", r.totalTime)
        .put("preparation_time", r.preparationTime)
        .put("difficulty", r.difficulty)
        .put("people", r.people)
        .put("public", 0) // rule: always private
        .put("image_host", JSONObject.NULL)
        .put("ciqual", ciqual) // rule: no Ciqual data
        .put("ingredients", ingredients)
        .put("instructions", instructions)
}

private val UNIT_LABELS = mapOf("cc" to "c. à café", "cs" to "c. à soupe", "empty" to "")

fun formatRecipe(r: Recipe): String = buildString {
    appendLine(r.title)
    appendLine("${r.people} pers. · préparation ${r.preparationTime} min · total ${r.totalTime} min · ${r.difficulty}")
    if (r.description.isNotBlank()) appendLine().appendLine(r.description)
    appendLine().appendLine("Ingrédients :")
    r.ingredients.forEach { ing ->
        val qty = if (ing.quantity % 1.0 == 0.0) ing.quantity.toLong().toString() else ing.quantity.toString()
        appendLine("  - " + listOf(qty, UNIT_LABELS[ing.unit] ?: ing.unit, ing.name).filter { it.isNotEmpty() }.joinToString(" "))
    }
    appendLine().appendLine("Étapes :")
    r.steps.forEachIndexed { i, s -> appendLine("  ${i + 1}. $s") }
}
