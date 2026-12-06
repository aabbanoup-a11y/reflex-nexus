package com.abanoubai.companion

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

data class NativeChatMessage(val role: String, val content: String)

private data class NativeSession(
    val accessToken: String,
    val refreshToken: String,
    val expiresAt: Long,
    val email: String
)

private class SecureSessionStore(context: Context) {
    private val preferences = context.getSharedPreferences("abanoubai_secure_session", Context.MODE_PRIVATE)
    private val alias = "abanoubai.session.aes"

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }

    fun save(session: NativeSession) {
        val plain = JSONObject()
            .put("access_token", session.accessToken)
            .put("refresh_token", session.refreshToken)
            .put("expires_at", session.expiresAt)
            .put("email", session.email)
            .toString()
            .toByteArray(Charsets.UTF_8)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val encrypted = cipher.doFinal(plain)
        preferences.edit().putString("session", Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP)).apply()
    }

    fun load(): NativeSession? = runCatching {
        val encoded = preferences.getString("session", null) ?: return null
        val packed = Base64.decode(encoded, Base64.NO_WRAP)
        require(packed.size > 12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, packed.copyOfRange(0, 12)))
        val json = JSONObject(String(cipher.doFinal(packed.copyOfRange(12, packed.size)), Charsets.UTF_8))
        NativeSession(
            accessToken = json.getString("access_token"),
            refreshToken = json.getString("refresh_token"),
            expiresAt = json.getLong("expires_at"),
            email = json.optString("email")
        )
    }.getOrNull()

    fun clear() {
        preferences.edit().remove("session").apply()
    }
}

class NativeAuthClient(context: Context) {
    private val store = SecureSessionStore(context.applicationContext)
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(40, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val baseUrl = BuildConfig.SUPABASE_URL.trimEnd('/')
    private val apiKey = BuildConfig.SUPABASE_PUBLISHABLE_KEY

    fun isSignedIn(): Boolean = store.load() != null
    fun email(): String = store.load()?.email.orEmpty()
    fun signOut() = store.clear()

    suspend fun ensureAnonymousSession() = withContext(Dispatchers.IO) {
        val existing = store.load()
        if (existing != null && existing.expiresAt > System.currentTimeMillis() / 1000 + 90) return@withContext
        val request = Request.Builder()
            .url("$baseUrl/auth/v1/signup")
            .header("apikey", apiKey)
            .post("{}".toRequestBody(jsonType))
            .build()
        http.newCall(request).execute().use { response ->
            val data = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) throw IllegalStateException(authError(data, response.code))
            store.save(parseSession(data, ""))
        }
    }

    suspend fun signIn(email: String, password: String) = withContext(Dispatchers.IO) {
        require(email.contains("@") && password.isNotBlank()) { "أدخل البريد الإلكتروني وكلمة المرور." }
        val body = JSONObject().put("email", email.trim()).put("password", password)
        val request = Request.Builder()
            .url("$baseUrl/auth/v1/token?grant_type=password")
            .header("apikey", apiKey)
            .post(body.toString().toRequestBody(jsonType))
            .build()
        http.newCall(request).execute().use { response ->
            val data = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) throw IllegalStateException(authError(data, response.code))
            store.save(parseSession(data, email.trim()))
        }
    }

    private fun sessionOrRefresh(): NativeSession {
        val session = store.load() ?: throw IllegalStateException("تعذر إنشاء جلسة استخدام تلقائية.")
        if (session.expiresAt > System.currentTimeMillis() / 1000 + 90) return session
        val body = JSONObject().put("refresh_token", session.refreshToken)
        val request = Request.Builder()
            .url("$baseUrl/auth/v1/token?grant_type=refresh_token")
            .header("apikey", apiKey)
            .post(body.toString().toRequestBody(jsonType))
            .build()
        http.newCall(request).execute().use { response ->
            val data = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) {
                store.clear()
                throw IllegalStateException(authError(data, response.code))
            }
            val refreshed = parseSession(data, session.email)
            store.save(refreshed)
            return refreshed
        }
    }

    suspend fun sendMessage(message: String, history: List<NativeChatMessage>): String = withContext(Dispatchers.IO) {
        val session = sessionOrRefresh()
        val historyJson = JSONArray()
        history.takeLast(12).forEach { item ->
            if (item.role == "user" || item.role == "assistant") {
                historyJson.put(JSONObject().put("role", item.role).put("content", item.content.take(5000)))
            }
        }
        val body = JSONObject().put("message", message.take(12000)).put("history", historyJson)
        val request = Request.Builder()
            .url("$baseUrl/functions/v1/reflex-nexus-chat")
            .header("apikey", apiKey)
            .header("Authorization", "Bearer ${session.accessToken}")
            .post(body.toString().toRequestBody(jsonType))
            .build()
        http.newCall(request).execute().use { response ->
            val data = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) {
                if (response.code == 401) store.clear()
                throw IllegalStateException(data.optString("error", "تعذر الاتصال بالمساعد السحابي (${response.code})."))
            }
            val answer = data.optString("answer").takeIf { it.isNotBlank() }
                ?: throw IllegalStateException("وصل رد فارغ من النموذج.")
            val team = data.optJSONObject("team")
            val rosterCount = team?.optInt("rosterCount", 0) ?: 0
            val selectedCount = team?.optInt("selectedCount", 0) ?: 0
            if (rosterCount > 0 && selectedCount > 0) {
                "تم توجيه طلبك إلى $selectedCount تخصصات من فريق يضم $rosterCount موظفًا.\n\n$answer"
            } else {
                answer
            }
        }
    }

    private fun parseSession(data: JSONObject, fallbackEmail: String): NativeSession {
        val expiresIn = data.optLong("expires_in", 3600).coerceAtLeast(60)
        val userEmail = data.optJSONObject("user")?.optString("email")?.takeIf { it.isNotBlank() } ?: fallbackEmail
        return NativeSession(
            accessToken = data.getString("access_token"),
            refreshToken = data.getString("refresh_token"),
            expiresAt = System.currentTimeMillis() / 1000 + expiresIn,
            email = userEmail
        )
    }

    private fun authError(data: JSONObject, code: Int): String =
        data.optString("msg").ifBlank {
            data.optString("message").ifBlank {
                data.optString("error_description").ifBlank { "تعذر تسجيل الدخول ($code). تحقق من البيانات وحالة الاتصال." }
            }
        }
}
