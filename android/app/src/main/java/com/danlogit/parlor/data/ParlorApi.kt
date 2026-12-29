package com.danlogit.parlor.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class ParlorApi {
    val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        encodeDefaults = false
        coerceInputValues = true
    }

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(180, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    @Volatile var baseUrl: String = ""
    @Volatile var password: String = ""

    fun resolveAvatarUrl(path: String?): String? {
        if (path.isNullOrBlank()) return null
        return if (path.startsWith("http")) path else "${baseUrl.trimEnd('/')}${path}"
    }

    fun authHeader(): String? = if (password.isNotBlank()) "Bearer $password" else null

    private fun reqBuilder(path: String): Request.Builder {
        val url = "${baseUrl.trimEnd('/')}$path"
        val b = Request.Builder().url(url)
        authHeader()?.let { b.header("Authorization", it) }
        return b
    }

    private fun enc(seg: String): String = URLEncoder.encode(seg, "UTF-8").replace("+", "%20")

    private suspend inline fun <reified T> requestJson(
        path: String,
        method: String = "GET",
        bodyJson: String? = null,
    ): T = withContext(Dispatchers.IO) {
        val body = bodyJson?.toRequestBody(jsonMedia)
            ?: if (method == "POST" || method == "PUT") "{}".toRequestBody(jsonMedia) else null
        val req = reqBuilder(path).method(method, body).build()
        httpClient.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                val msg = runCatching {
                    json.decodeFromString<JsonObject>(raw)["error"]?.jsonPrimitive?.content
                }.getOrNull() ?: "HTTP ${res.code}"
                throw IllegalStateException(msg)
            }
            json.decodeFromString<T>(raw)
        }
    }

    suspend fun checkHealth(): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder().url("${baseUrl.trimEnd('/')}/health").build()
            httpClient.newCall(req).execute().use { it.isSuccessful }
        }.getOrDefault(false)
    }

    suspend fun getAuthStatus(): AuthStatus = requestJson("/api/auth/status")
    suspend fun getStatus(): ServerStatus = requestJson("/api/status")
    suspend fun getSettings(): SettingsDto = requestJson("/api/settings")

    suspend fun updateSettings(patch: JsonObject): SettingsDto =
        requestJson("/api/settings", "PUT", json.encodeToString(patch))

    suspend fun getCharacters(): List<CharacterSummary> =
        requestJson<CharactersResponse>("/api/characters").characters

    suspend fun getCharacter(id: String): CharacterDetail =
        requestJson("/api/characters/${enc(id)}")

    suspend fun createCharacter(
        name: String,
        intro: String,
        tags: String,
        description: String,
        personality: String,
        scenario: String,
        firstMes: String,
    ): CharacterDetail {
        val body = buildJsonObject {
            put("name", name)
            put("intro", intro)
            put("tags", tags)
            put("description", description)
            put("personality", personality)
            put("scenario", scenario)
            put("first_mes", firstMes)
        }
        return requestJson<CharacterMutationResponse>("/api/characters", "POST", body.toString()).character
            ?: error("Character creation failed")
    }

    suspend fun updateCharacterLore(id: String, lorebook: List<LoreEntry>): CharacterDetail {
        val body = buildJsonObject {
            put("lorebook", json.encodeToJsonElement(kotlinx.serialization.builtins.ListSerializer(LoreEntry.serializer()), lorebook))
        }
        return requestJson<CharacterMutationResponse>("/api/characters/${enc(id)}", "PUT", body.toString()).character
            ?: error("Lorebook update failed")
    }

    suspend fun deleteCharacter(id: String) {
        withContext(Dispatchers.IO) {
            val req = reqBuilder("/api/characters/${enc(id)}").delete().build()
            httpClient.newCall(req).execute().use { if (!it.isSuccessful) throw IllegalStateException("HTTP ${it.code}") }
        }
    }

    suspend fun getChat(id: String): ChatThreadView = requestJson("/api/chats/${enc(id)}")
    suspend fun createThread(id: String, title: String? = null): ChatThreadView =
        requestJson("/api/chats/${enc(id)}/threads", "POST", buildJsonObject { title?.let { put("title", it) } }.toString())
    suspend fun selectThread(id: String, tid: String): ChatThreadView =
        requestJson("/api/chats/${enc(id)}/threads/${enc(tid)}/select", "POST")
    suspend fun forkChat(id: String, messageId: String): ChatThreadView =
        requestJson("/api/chats/${enc(id)}/fork", "POST", buildJsonObject { put("messageId", messageId) }.toString())

    suspend fun swipeMessage(id: String, mid: String, swipeIndex: Int): ChatMessage =
        requestJson<MessageUpdateResponse>(
            "/api/chats/${enc(id)}/messages/${enc(mid)}",
            "PUT",
            buildJsonObject { put("swipeIndex", swipeIndex) }.toString(),
        ).message ?: error("Swipe failed")

    suspend fun editMessage(id: String, mid: String, content: String): ChatMessage =
        requestJson<MessageUpdateResponse>(
            "/api/chats/${enc(id)}/messages/${enc(mid)}",
            "PUT",
            buildJsonObject { put("content", content) }.toString(),
        ).message ?: error("Edit failed")

    suspend fun deleteMessage(id: String, mid: String) {
        withContext(Dispatchers.IO) {
            val req = reqBuilder("/api/chats/${enc(id)}/messages/${enc(mid)}").delete().build()
            httpClient.newCall(req).execute().use { if (!it.isSuccessful) throw IllegalStateException("HTTP ${it.code}") }
        }
    }

    suspend fun generateInnerThought(id: String): InnerThoughtResponse =
        requestJson("/api/chats/${enc(id)}/inner-thought", "POST")

    suspend fun suggestReplies(id: String): List<ReplySuggestion> =
        requestJson<SuggestionsResponse>("/api/chats/${enc(id)}/suggest-replies", "POST").suggestions

    suspend fun inspectPrompt(id: String): PromptInspectResponse =
        requestJson("/api/chats/${enc(id)}/inspect-prompt")

    suspend fun generateLoreFromChat(id: String): GenerateLoreResponse =
        requestJson("/api/chats/${enc(id)}/generate-lore", "POST")

    // World Phone
    suspend fun getWorld(id: String): WorldStore = requestJson("/api/world/${enc(id)}")
    suspend fun generateWorldFeed(id: String): WorldStore = requestJson("/api/world/${enc(id)}/generate-feed", "POST")
    suspend fun toggleLikePost(id: String, postId: String): WorldStore =
        requestJson("/api/world/${enc(id)}/posts/${enc(postId)}/like", "POST")
    suspend fun commentPost(id: String, postId: String, text: String): WorldStore =
        requestJson("/api/world/${enc(id)}/posts/${enc(postId)}/comment", "POST", buildJsonObject { put("text", text) }.toString())
    suspend fun deletePost(id: String, postId: String): WorldStore =
        requestJson("/api/world/${enc(id)}/posts/${enc(postId)}", "DELETE")
    suspend fun generateWorldTexts(id: String): WorldStore = requestJson("/api/world/${enc(id)}/generate-texts", "POST")
    suspend fun deleteWorldThread(id: String, tid: String): WorldStore =
        requestJson("/api/world/${enc(id)}/threads/${enc(tid)}", "DELETE")

    // Memories
    suspend fun getMemories(id: String): MemoryStore = requestJson("/api/memories/${enc(id)}")
    suspend fun updateMemoryMeta(id: String, body: JsonObject): MemoryStore =
        requestJson("/api/memories/${enc(id)}", "PUT", body.toString())
    suspend fun addMemory(id: String, topic: String, fact: String, pinned: Boolean): MemoryStore =
        requestJson(
            "/api/memories/${enc(id)}/add",
            "POST",
            buildJsonObject { put("topic", topic); put("fact", fact); put("pinned", pinned) }.toString(),
        )
    suspend fun setMemoryPinned(id: String, mid: String, pinned: Boolean): MemoryStore =
        requestJson(
            "/api/memories/${enc(id)}/${enc(mid)}",
            "PUT",
            buildJsonObject { put("pinned", pinned) }.toString(),
        )
    suspend fun deleteMemory(id: String, mid: String) {
        withContext(Dispatchers.IO) {
            val req = reqBuilder("/api/memories/${enc(id)}/${enc(mid)}").delete().build()
            httpClient.newCall(req).execute().use { if (!it.isSuccessful) throw IllegalStateException("HTTP ${it.code}") }
        }
    }
    suspend fun extractMemories(id: String): MemoryStore = requestJson("/api/chats/${enc(id)}/extract-memory", "POST")
    suspend fun consolidateMemories(id: String): MemoryStore = requestJson("/api/memories/${enc(id)}/consolidate", "POST")
    suspend fun searchMemories(id: String, query: String): MemorySearchResponse =
        requestJson("/api/memories/${enc(id)}/search", "POST", buildJsonObject { put("query", query) }.toString())

    // SSE Streaming Send / Regenerate / Continue
    suspend fun streamSend(
        charId: String,
        mode: String,
        content: String,
        onCallCreated: (Call) -> Unit,
        onMeta: (SseMetaPayload) -> Unit,
        onToken: (String) -> Unit,
        onDone: (SseDonePayload) -> Unit,
        onError: (String) -> Unit,
    ) = withContext(Dispatchers.IO) {
        val bodyStr = buildJsonObject {
            put("mode", mode)
            put("content", content)
        }.toString()
        val req = reqBuilder("/api/chats/${enc(charId)}/send")
            .header("Accept", "text/event-stream")
            .post(bodyStr.toRequestBody(jsonMedia))
            .build()
        val call = httpClient.newCall(req)
        onCallCreated(call)
        call.execute().use { res ->
            if (!res.isSuccessful || res.body == null) {
                val raw = res.body?.string().orEmpty()
                val msg = runCatching {
                    json.decodeFromString<JsonObject>(raw)["error"]?.jsonPrimitive?.content
                }.getOrNull() ?: "HTTP ${res.code}"
                onError(msg)
                return@use
            }
            val reader = BufferedReader(InputStreamReader(res.body!!.byteStream()))
            var currentEvent = ""
            val dataBuf = StringBuilder()
            while (true) {
                val line = reader.readLine() ?: break
                when {
                    line.startsWith("event:") -> currentEvent = line.removePrefix("event:").trim()
                    line.startsWith("data:") -> {
                        if (dataBuf.isNotEmpty()) dataBuf.append('\n')
                        dataBuf.append(line.removePrefix("data:").trim())
                    }
                    line.isEmpty() -> {
                        if (dataBuf.isNotEmpty()) {
                            val payload = dataBuf.toString()
                            dataBuf.clear()
                            when (currentEvent) {
                                "meta" -> runCatching { json.decodeFromString<SseMetaPayload>(payload) }.onSuccess(onMeta)
                                "token" -> runCatching { json.decodeFromString<SseTokenPayload>(payload) }.onSuccess { onToken(it.content) }
                                "done" -> runCatching { json.decodeFromString<SseDonePayload>(payload) }.onSuccess(onDone)
                                "error" -> runCatching { json.decodeFromString<SseErrorPayload>(payload) }.onSuccess { onError(it.error) }
                            }
                            currentEvent = ""
                        }
                    }
                }
            }
        }
    }
}
