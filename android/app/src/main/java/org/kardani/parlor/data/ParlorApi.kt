package org.kardani.parlor.data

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
    val pq = PqCrypto(json)

    fun pqInfo(): PqSession? = pq.session
    fun resetPq() = pq.reset()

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
        val usePq = !path.startsWith("/api/pq/")
        val basePath = path.substringBefore('?')
        var retried = false
        while (true) {
            val pqSess = if (usePq) runCatching { pq.ensureSession(httpClient, baseUrl) }.getOrNull() else null
            val payloadStr = if (pqSess != null && bodyJson != null && (method == "POST" || method == "PUT")) {
                pq.encryptString(pqSess, bodyJson, "req|$method|$basePath")
            } else bodyJson
            val body = payloadStr?.toRequestBody(jsonMedia)
                ?: if (method == "POST" || method == "PUT") "{}".toRequestBody(jsonMedia) else null
            val rb = reqBuilder(path).method(method, body)
            pqSess?.let { rb.header("X-Parlor-PQ", it.sessionId) }
            httpClient.newCall(rb.build()).execute().use { res ->
                if (res.code == 440 && usePq && !retried) {
                    pq.reset()
                    retried = true
                } else {
                    var raw = res.body?.string().orEmpty()
                    if (pqSess != null && res.header("X-Parlor-PQ-Encrypted") == "1" && raw.isNotBlank()) {
                        raw = pq.decryptString(pqSess, raw, "res|${res.code}|$basePath")
                    }
                    if (!res.isSuccessful) {
                        val msg = runCatching {
                            json.decodeFromString<JsonObject>(raw)["error"]?.jsonPrimitive?.content
                        }.getOrNull() ?: "HTTP ${res.code}"
                        throw IllegalStateException(msg)
                    }
                    return@withContext json.decodeFromString<T>(raw)
                }
            }
        }
        error("Unreachable")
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
    suspend fun renameThread(id: String, tid: String, title: String): ChatThreadView =
        requestJson("/api/chats/${enc(id)}/threads/${enc(tid)}", "PUT", buildJsonObject { put("title", title) }.toString())
    suspend fun deleteThread(id: String, tid: String): ChatThreadView =
        requestJson("/api/chats/${enc(id)}/threads/${enc(tid)}", "DELETE")
    suspend fun resetChat(id: String): ChatThreadView =
        requestJson("/api/chats/${enc(id)}/reset", "POST")
    suspend fun selectThread(id: String, tid: String): ChatThreadView =
        requestJson("/api/chats/${enc(id)}/threads/${enc(tid)}/select", "POST")
    suspend fun forkChat(id: String, messageId: String): ChatThreadView =
        requestJson("/api/chats/${enc(id)}/fork", "POST", buildJsonObject { put("messageId", messageId) }.toString())
    suspend fun generateRecap(id: String): StoryRecap? =
        requestJson<RecapResponse>("/api/chats/${enc(id)}/recap", "POST").recap
    suspend fun searchAll(id: String, query: String, scope: String): List<SearchHit> =
        requestJson<SearchResponse>("/api/search/${enc(id)}?q=${enc(query)}&scope=${enc(scope)}").results
    suspend fun toggleStar(id: String, mid: String, starred: Boolean): ChatMessage =
        requestJson<MessageUpdateResponse>(
            "/api/chats/${enc(id)}/messages/${enc(mid)}",
            "PUT",
            buildJsonObject { put("starred", starred) }.toString(),
        ).message ?: error("Star failed")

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

    // SSE Streaming Send / Regenerate / Continue (Post-Quantum encrypted)
    suspend fun streamSend(
        charId: String,
        mode: String,
        content: String,
        directorNote: String = "",
        onCallCreated: (Call) -> Unit,
        onMeta: (SseMetaPayload) -> Unit,
        onToken: (String) -> Unit,
        onDone: (SseDonePayload) -> Unit,
        onError: (String) -> Unit,
    ) = withContext(Dispatchers.IO) {
        val sendPath = "/api/chats/${enc(charId)}/send"
        val plainBody = buildJsonObject {
            put("mode", mode)
            put("content", content)
            if (directorNote.isNotBlank()) put("directorNote", directorNote)
        }.toString()
        val pqSess = runCatching { pq.ensureSession(httpClient, baseUrl) }.getOrNull()
        val reqBodyStr = if (pqSess != null) pq.encryptString(pqSess, plainBody, "req|POST|$sendPath") else plainBody
        val rb = reqBuilder(sendPath)
            .header("Accept", "text/event-stream")
            .post(reqBodyStr.toRequestBody(jsonMedia))
        pqSess?.let { rb.header("X-Parlor-PQ", it.sessionId) }
        val call = httpClient.newCall(rb.build())
        onCallCreated(call)
        call.execute().use { res ->
            if (!res.isSuccessful || res.body == null) {
                var raw = res.body?.string().orEmpty()
                if (pqSess != null && res.header("X-Parlor-PQ-Encrypted") == "1" && raw.isNotBlank()) {
                    raw = runCatching { pq.decryptString(pqSess, raw, "res|${res.code}|$sendPath") }.getOrDefault(raw)
                }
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
                            var evName = currentEvent
                            var payload = dataBuf.toString()
                            dataBuf.clear()
                            if (evName == "pq" && pqSess != null) {
                                val dec = runCatching { pq.decryptString(pqSess, payload, "sse|$sendPath") }.getOrNull()
                                if (dec != null) {
                                    runCatching { json.decodeFromString<SsePqWrapper>(dec) }.onSuccess { wrap ->
                                        evName = wrap.event
                                        payload = wrap.data?.toString().orEmpty()
                                    }
                                }
                            }
                            when (evName) {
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
