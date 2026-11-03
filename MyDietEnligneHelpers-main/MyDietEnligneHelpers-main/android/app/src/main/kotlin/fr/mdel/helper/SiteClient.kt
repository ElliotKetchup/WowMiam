package fr.mdel.helper

import org.json.JSONObject
import java.net.URI
import java.net.URLEncoder

class SiteError(message: String) : Exception(message)

/**
 * Port of mdel.client.MdelClient: saved cookies first, the login form only when there is no
 * session cookie or the site redirects to /connexion, and then at most once per request.
 */
class SiteClient(private val store: Store, private val email: String, private val password: String) {
    private val cookies: MutableMap<String, String> = loadCookies()

    fun createRecipe(payload: JSONObject): Int {
        val response = request(
            "POST", "/mes-recettes", payload.toString().toByteArray(),
            mapOf(
                "Content-Type" to "application/json",
                "Accept" to "application/json, text/javascript, */*; q=0.01",
                "X-Requested-With" to "XMLHttpRequest",
            ),
        )
        return try {
            JSONObject(response.body).getString("id").toInt()
        } catch (e: Exception) {
            throw SiteError("création refusée : ${response.code} ${response.body.take(200)}")
        }
    }

    private fun request(method: String, path: String, body: ByteArray?, extra: Map<String, String>): HttpResponse {
        if (SESSION_COOKIE !in cookies) login()
        var response = send(method, path, body, extra)
        if (isLoginRedirect(response)) {
            login()
            response = send(method, path, body, extra)
            if (isLoginRedirect(response)) throw SiteError("session refusée après connexion")
        }
        return response
    }

    private fun send(method: String, path: String, body: ByteArray?, extra: Map<String, String>): HttpResponse {
        val headers = mutableMapOf("User-Agent" to USER_AGENT)
        if (cookies.isNotEmpty()) headers["Cookie"] = cookies.entries.joinToString("; ") { "${it.key}=${it.value}" }
        // The site answers 403 to writes without same-origin headers.
        if (method != "GET") {
            headers["Origin"] = BASE_URL
            headers["Referer"] = BASE_URL + path
        }
        headers.putAll(extra)
        val response = http(method, BASE_URL + path, headers, body, timeoutMs = 30_000)
        storeCookies(response)
        return response
    }

    private fun login() {
        if (email.isBlank() || password.isBlank()) throw SiteError("email / mot de passe du site manquants")
        val page = send("GET", LOGIN_PATH, null, emptyMap())
        val csrf = Regex("""name="csrf_token" value="([^"]+)"""").find(page.body)?.groupValues?.get(1)
            ?: throw SiteError("pas de csrf_token sur la page de connexion (${page.code})")
        val form = linkedMapOf(
            "csrf_token" to csrf, "form_id" to "login", "tax_id" to "", "redirect" to "",
            "email" to email, "password" to password, "submit" to "Connexion",
        ).entries.joinToString("&") { "${it.key}=${URLEncoder.encode(it.value, "UTF-8")}" }
        val response = send(
            "POST", LOGIN_PATH, form.toByteArray(),
            mapOf("Content-Type" to "application/x-www-form-urlencoded"),
        )
        if (response.code !in 300..399 || isLoginRedirect(response) || SESSION_COOKIE !in cookies) {
            val reason = if ("mot de passe invalide" in response.body) "email / mot de passe invalide" else "réponse ${response.code}"
            throw SiteError("connexion échouée : $reason")
        }
    }

    private fun isLoginRedirect(response: HttpResponse): Boolean {
        val location = response.header("Location") ?: return false
        return response.code in 300..399 && URI(location).path == LOGIN_PATH
    }

    private fun storeCookies(response: HttpResponse) {
        val setCookies = response.headerValues("Set-Cookie")
        if (setCookies.isEmpty()) return
        for (header in setCookies) {
            val pair = header.substringBefore(';')
            val name = pair.substringBefore('=').trim()
            if (name.isNotEmpty() && '=' in pair) cookies[name] = pair.substringAfter('=').trim()
        }
        store.put(Store.COOKIES, JSONObject(cookies as Map<*, *>).toString())
    }

    private fun loadCookies(): MutableMap<String, String> {
        val json = JSONObject(store.get(Store.COOKIES) ?: "{}")
        return json.keys().asSequence().associateWith { json.getString(it) }.toMutableMap()
    }

    companion object {
        const val BASE_URL = "https://www.madietenligne.fr"
        const val LOGIN_PATH = "/connexion"
        const val SESSION_COOKIE = "mdel_session_cookie"
        const val USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    }
}
