package org.kardani.parlor.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import coil.ImageLoader
import org.kardani.parlor.data.*
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Call

data class ParlorUiState(
    val serverUrl: String = "",
    val password: String = "",
    val connecting: Boolean = false,
    val connected: Boolean = false,
    val connectError: String? = null,
    val status: ServerStatus? = null,
    val settings: SettingsDto = SettingsDto(),
    val characters: List<CharacterSummary> = emptyList(),
    val activeChar: CharacterDetail? = null,
    val chat: ChatThreadView? = null,
    val memory: MemoryStore = MemoryStore(),
    val world: WorldStore = WorldStore(),
    val suggestions: List<ReplySuggestion> = emptyList(),
    val promptInspect: PromptInspectResponse? = null,
    val searchResults: MemorySearchResponse? = null,
    val globalSearchHits: List<SearchHit> = emptyList(),
    val pqActive: Boolean = false,
    val pqLabel: String = "PQ",
    val streaming: Boolean = false,
    val busyThought: Boolean = false,
    val busyWorld: Boolean = false,
    val busyMemory: Boolean = false,
    val busySuggest: Boolean = false,
    val busyRecap: Boolean = false,
    val lastSpeed: String = "",
    val contextLabel: String = "",
    val bannerMessage: String? = null,
    val bannerIsError: Boolean = false,
    val glassEnabled: Boolean = true,
    val glassBlurDp: Float = 8f,
    val hapticsEnabled: Boolean = true,
    val oledBlack: Boolean = false,
    val fastAnimations: Boolean = false,
)

class ParlorViewModel(app: Application) : AndroidViewModel(app) {
    private val prefs = AppPrefs(app)
    val api = ParlorApi()

    val imageLoader: ImageLoader = ImageLoader.Builder(app)
        .okHttpClient {
            api.httpClient.newBuilder()
                .addInterceptor { chain ->
                    val b = chain.request().newBuilder()
                    api.authHeader()?.let { b.header("Authorization", it) }
                    chain.proceed(b.build())
                }
                .build()
        }
        .build()

    private val _state = MutableStateFlow(
        ParlorUiState(
            serverUrl = prefs.serverUrl,
            password = prefs.password,
            glassEnabled = prefs.glassEnabled,
            glassBlurDp = prefs.glassBlurDp,
            hapticsEnabled = prefs.hapticsEnabled,
            oledBlack = prefs.oledBlack,
            fastAnimations = prefs.fastAnimations,
        ),
    )
    val state: StateFlow<ParlorUiState> = _state.asStateFlow()
    private var activeStreamCall: Call? = null

    init {
        if (prefs.serverUrl.isNotBlank()) {
            connect(prefs.serverUrl, prefs.password, silent = true)
        }
    }

    fun avatarUrl(path: String?): String? = api.resolveAvatarUrl(path)
    fun clearBanner() = _state.update { it.copy(bannerMessage = null, bannerIsError = false) }

    fun setGlassEnabled(v: Boolean) { prefs.glassEnabled = v; _state.update { it.copy(glassEnabled = v) } }
    fun setGlassBlurDp(v: Float) { val c = v.coerceIn(0f, 24f); prefs.glassBlurDp = c; _state.update { it.copy(glassBlurDp = c) } }
    fun setHapticsEnabled(v: Boolean) { prefs.hapticsEnabled = v; _state.update { it.copy(hapticsEnabled = v) } }
    fun setOledBlack(v: Boolean) { prefs.oledBlack = v; _state.update { it.copy(oledBlack = v) } }
    fun setFastAnimations(v: Boolean) { prefs.fastAnimations = v; _state.update { it.copy(fastAnimations = v) } }

    fun connect(rawUrl: String, password: String, silent: Boolean = false) {
        val cleanUrl = rawUrl.trim().trimEnd('/').let {
            if (it.startsWith("http://") || it.startsWith("https://")) it else "http://$it"
        }
        api.baseUrl = cleanUrl
        api.password = password.trim()
        _state.update { it.copy(connecting = true, connectError = null, serverUrl = cleanUrl, password = password.trim()) }
        viewModelScope.launch {
            runCatching {
                val ok = api.checkHealth()
                if (!ok) error("Could not reach server at $cleanUrl")
                val auth = api.getAuthStatus()
                if (auth.passwordRequired && !auth.authenticated) {
                    error("Incorrect password")
                }
                val settings = api.getSettings()
                val chars = api.getCharacters()
                val status = runCatching { api.getStatus() }.getOrNull()
                Triple(settings, chars, status)
            }.onSuccess { (settings, chars, status) ->
                prefs.serverUrl = cleanUrl
                prefs.password = password.trim()
                val pqSess = api.pqInfo()
                _state.update {
                    it.copy(
                        connecting = false,
                        connected = true,
                        settings = settings,
                        characters = chars,
                        status = status,
                        pqActive = pqSess != null,
                        pqLabel = if (pqSess != null) "PQ · Hybrid" else "PQ",
                        contextLabel = "${settings.contextLimit / 1024}k context",
                    )
                }
                if (chars.isNotEmpty()) selectCharacter(chars.first().id)
            }.onFailure { err ->
                _state.update {
                    it.copy(
                        connecting = false,
                        connected = false,
                        connectError = if (silent) null else (err.message ?: "Connection failed"),
                    )
                }
            }
        }
    }

    fun disconnect() {
        activeStreamCall?.cancel()
        prefs.clearAuth()
        api.password = ""
        _state.update { ParlorUiState(serverUrl = prefs.serverUrl) }
    }

    fun refreshStatus() {
        viewModelScope.launch {
            runCatching { api.getStatus() }.onSuccess { s ->
                _state.update { it.copy(status = s) }
            }
        }
    }

    fun selectCharacter(id: String) {
        viewModelScope.launch {
            runCatching {
                val cDef = async { api.getCharacter(id) }
                val tDef = async { api.getChat(id) }
                val mDef = async { api.getMemories(id) }
                val wDef = async { runCatching { api.getWorld(id) }.getOrDefault(WorldStore()) }
                listOf(cDef.await(), tDef.await(), mDef.await(), wDef.await())
            }.onSuccess { list ->
                @Suppress("UNCHECKED_CAST")
                _state.update {
                    it.copy(
                        activeChar = list[0] as CharacterDetail,
                        chat = list[1] as ChatThreadView,
                        memory = list[2] as MemoryStore,
                        world = list[3] as WorldStore,
                        suggestions = emptyList(),
                        promptInspect = null,
                        searchResults = null,
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(bannerMessage = err.message) }
            }
        }
    }

    fun createCharacter(name: String, intro: String, tags: String, desc: String, pers: String, scen: String, firstMes: String) {
        viewModelScope.launch {
            runCatching {
                val created = api.createCharacter(name, intro, tags, desc, pers, scen, firstMes)
                val chars = api.getCharacters()
                created to chars
            }.onSuccess { (created, chars) ->
                _state.update { it.copy(characters = chars) }
                selectCharacter(created.id)
            }.onFailure { err ->
                _state.update { it.copy(bannerMessage = err.message) }
            }
        }
    }

    fun newThread(title: String? = null) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.createThread(cid, title?.trim()?.ifBlank { null }) }
                .onSuccess { view -> _state.update { it.copy(chat = view) } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun renameThread(tid: String, title: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.renameThread(cid, tid, title.trim()) }
                .onSuccess { view -> _state.update { it.copy(chat = view) } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun deleteThread(tid: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.deleteThread(cid, tid) }
                .onSuccess { view -> _state.update { it.copy(chat = view, bannerMessage = "Branch deleted") } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun resetChat() {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.resetChat(cid) }
                .onSuccess { view -> _state.update { it.copy(chat = view, bannerMessage = "Chat reset") } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun toggleStar(mid: String, starred: Boolean) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.toggleStar(cid, mid, starred) }.onSuccess { updated ->
                _state.update { s ->
                    val chat = s.chat ?: return@update s
                    s.copy(chat = chat.copy(messages = chat.messages.map { if (it.id == mid) updated else it }))
                }
            }
        }
    }

    fun generateRecap() {
        val cid = _state.value.activeChar?.id ?: return
        _state.update { it.copy(busyRecap = true) }
        viewModelScope.launch {
            runCatching { api.generateRecap(cid) }
                .onSuccess { recap ->
                    _state.update { s ->
                        s.copy(chat = s.chat?.copy(recap = recap), busyRecap = false, bannerMessage = "Recap updated")
                    }
                }
                .onFailure { err -> _state.update { it.copy(busyRecap = false, bannerMessage = err.message) } }
        }
    }

    fun runGlobalSearch(query: String, scope: String) {
        val cid = _state.value.activeChar?.id ?: return
        if (query.isBlank() && scope != "starred") {
            _state.update { it.copy(globalSearchHits = emptyList()) }
            return
        }
        viewModelScope.launch {
            runCatching { api.searchAll(cid, query.trim(), scope) }
                .onSuccess { hits -> _state.update { it.copy(globalSearchHits = hits) } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun switchThread(tid: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.selectThread(cid, tid) }
                .onSuccess { view -> _state.update { it.copy(chat = view) } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun forkMessage(mid: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.forkChat(cid, mid) }
                .onSuccess { view -> _state.update { it.copy(chat = view, bannerMessage = "Branch created") } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun swipe(mid: String, nextIndex: Int) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.swipeMessage(cid, mid, nextIndex) }.onSuccess { updated ->
                _state.update { s ->
                    val chat = s.chat ?: return@update s
                    s.copy(chat = chat.copy(messages = chat.messages.map { if (it.id == mid) updated else it }))
                }
            }
        }
    }

    fun editMessage(mid: String, content: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.editMessage(cid, mid, content) }.onSuccess { updated ->
                _state.update { s ->
                    val chat = s.chat ?: return@update s
                    s.copy(chat = chat.copy(messages = chat.messages.map { if (it.id == mid) updated else it }))
                }
            }
        }
    }

    fun deleteMessage(mid: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.deleteMessage(cid, mid) }.onSuccess {
                _state.update { s ->
                    val chat = s.chat ?: return@update s
                    s.copy(chat = chat.copy(messages = chat.messages.filterNot { it.id == mid }))
                }
            }
        }
    }

    fun stopStream() {
        activeStreamCall?.cancel()
        activeStreamCall = null
        _state.update { it.copy(streaming = false) }
    }

    fun sendTurn(mode: String = "send", content: String = "", directorNote: String = "") {
        val cid = _state.value.activeChar?.id ?: return
        if (_state.value.streaming) { stopStream(); return }
        if (mode == "send" && content.isBlank()) return

        val tempId = "streaming-${System.currentTimeMillis()}"
        val baseText = if (mode == "continue") (_state.value.chat?.messages?.lastOrNull()?.content ?: "") else ""
        _state.update { s ->
            val chat = s.chat ?: return@update s
            val updated = when (mode) {
                "send" -> chat.messages + listOf(
                    ChatMessage(id = "tmp-u", role = "user", content = content.trim()),
                    ChatMessage(id = tempId, role = "assistant", content = "", swipes = listOf("")),
                )
                "regenerate" -> chat.messages.dropLast(1) + ChatMessage(id = tempId, role = "assistant", content = "")
                else -> chat.messages
            }
            s.copy(streaming = true, suggestions = emptyList(), chat = chat.copy(messages = updated))
        }

        viewModelScope.launch {
            runCatching {
                api.streamSend(
                    charId = cid,
                    mode = mode,
                    content = content.trim(),
                    directorNote = directorNote.trim(),
                    onCallCreated = { activeStreamCall = it },
                    onMeta = { meta ->
                        _state.update { s ->
                            val chat = s.chat ?: return@update s
                            val msgs = if (meta.userMessage != null) {
                                chat.messages.map { if (it.id == "tmp-u") meta.userMessage else it }
                            } else chat.messages
                            val label = meta.estimatedTokens?.let { tok ->
                                val lim = s.settings.contextLimit.coerceAtLeast(1)
                                "${"%.1f".format(tok / 1000.0)}k / ${lim / 1024}k (${((tok * 100) / lim).coerceAtMost(100)}%)"
                            } ?: s.contextLabel
                            s.copy(chat = chat.copy(messages = msgs), contextLabel = label)
                        }
                    },
                    onToken = { vis ->
                        _state.update { s ->
                            val chat = s.chat ?: return@update s
                            val msgs = chat.messages.mapIndexed { idx, m ->
                                val target = (mode == "continue" && idx == chat.messages.lastIndex) || m.id == tempId
                                if (!target) m else m.copy(content = if (mode == "continue") "$baseText\n\n$vis" else vis)
                            }
                            s.copy(chat = chat.copy(messages = msgs))
                        }
                    },
                    onDone = { done ->
                        _state.update { s ->
                            val chat = s.chat ?: return@update s
                            val msg = done.message
                            val msgs = if (msg != null) {
                                chat.messages.mapIndexed { idx, m ->
                                    if ((mode == "continue" && idx == chat.messages.lastIndex) || m.id == tempId) msg else m
                                }
                            } else chat.messages
                            val spd = done.timings?.tps?.let { "${it} t/s" } ?: s.lastSpeed
                            s.copy(chat = chat.copy(messages = msgs), lastSpeed = spd, streaming = false)
                        }
                        viewModelScope.launch {
                            runCatching { api.getCharacters() }.onSuccess { list ->
                                _state.update { it.copy(characters = list) }
                            }
                        }
                    },
                    onError = { err -> _state.update { it.copy(bannerMessage = err, streaming = false) } },
                )
            }.onFailure {
                runCatching { api.getChat(cid) }.onSuccess { view ->
                    _state.update { it.copy(chat = view, streaming = false) }
                }.onFailure {
                    _state.update { s -> s.copy(streaming = false) }
                }
            }
            activeStreamCall = null
            _state.update { it.copy(streaming = false) }
        }
    }

    fun generateInnerThought() {
        val cid = _state.value.activeChar?.id ?: return
        _state.update { it.copy(busyThought = true) }
        viewModelScope.launch {
            runCatching { api.generateInnerThought(cid) }.onSuccess { res ->
                val th = res.innerThought
                val mid = res.messageId
                _state.update { s ->
                    val chat = s.chat ?: return@update s
                    val msgs = if (th != null && mid != null) {
                        chat.messages.map { if (it.id == mid) it.copy(innerThought = th) else it }
                    } else chat.messages
                    s.copy(chat = chat.copy(messages = msgs), busyThought = false)
                }
            }.onFailure { err ->
                _state.update { it.copy(busyThought = false, bannerMessage = err.message) }
            }
        }
    }

    fun suggestReplies() {
        val cid = _state.value.activeChar?.id ?: return
        _state.update { it.copy(busySuggest = true) }
        viewModelScope.launch {
            runCatching { api.suggestReplies(cid) }
                .onSuccess { list -> _state.update { it.copy(suggestions = list, busySuggest = false) } }
                .onFailure { err -> _state.update { it.copy(busySuggest = false, bannerMessage = err.message) } }
        }
    }

    fun clearSuggestions() = _state.update { it.copy(suggestions = emptyList()) }

    fun saveAffinity(score: Int, stage: String, note: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            val body = buildJsonObject {
                put("affinity", buildJsonObject { put("score", score); put("stage", stage); put("note", note) })
            }
            runCatching { api.updateMemoryMeta(cid, body) }
                .onSuccess { mem -> _state.update { it.copy(memory = mem) } }
        }
    }

    // World Phone
    fun generateWorldFeed() {
        val cid = _state.value.activeChar?.id ?: return
        _state.update { it.copy(busyWorld = true) }
        viewModelScope.launch {
            runCatching { api.generateWorldFeed(cid) }
                .onSuccess { w -> _state.update { it.copy(world = w, busyWorld = false) } }
                .onFailure { err -> _state.update { it.copy(busyWorld = false, bannerMessage = err.message) } }
        }
    }

    fun toggleLikePost(postId: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.toggleLikePost(cid, postId) }
                .onSuccess { w -> _state.update { it.copy(world = w) } }
        }
    }

    fun commentPost(postId: String, text: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.commentPost(cid, postId, text) }
                .onSuccess { w -> _state.update { it.copy(world = w) } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun deletePost(postId: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.deletePost(cid, postId) }
                .onSuccess { w -> _state.update { it.copy(world = w) } }
        }
    }

    fun generateWorldTexts() {
        val cid = _state.value.activeChar?.id ?: return
        _state.update { it.copy(busyWorld = true) }
        viewModelScope.launch {
            runCatching { api.generateWorldTexts(cid) }
                .onSuccess { w -> _state.update { it.copy(world = w, busyWorld = false) } }
                .onFailure { err -> _state.update { it.copy(busyWorld = false, bannerMessage = err.message) } }
        }
    }

    fun deleteWorldThread(tid: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.deleteWorldThread(cid, tid) }
                .onSuccess { w -> _state.update { it.copy(world = w) } }
        }
    }

    fun saveSceneState(ss: SceneState) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            val body = buildJsonObject {
                put("scene_state", buildJsonObject {
                    put("location", ss.location); put("time", ss.time)
                    put("clothing", ss.clothing); put("mood", ss.mood); put("present", ss.present)
                })
            }
            runCatching { api.updateMemoryMeta(cid, body) }
                .onSuccess { mem -> _state.update { it.copy(memory = mem, bannerMessage = "Scene saved") } }
        }
    }

    fun generateLore() {
        val cid = _state.value.activeChar?.id ?: return
        _state.update { it.copy(busyWorld = true) }
        viewModelScope.launch {
            runCatching { api.generateLoreFromChat(cid) }.onSuccess { res ->
                _state.update { s ->
                    s.copy(
                        activeChar = s.activeChar?.copy(lorebook = res.lorebook),
                        busyWorld = false,
                        bannerMessage = if (res.added.isNotEmpty()) "Added ${res.added.size} lore entries" else "No new lore found",
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(busyWorld = false, bannerMessage = err.message) }
            }
        }
    }

    // Memories
    fun addMemory(topic: String, fact: String, pinned: Boolean) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.addMemory(cid, topic.ifBlank { "Note" }, fact, pinned) }
                .onSuccess { m -> _state.update { it.copy(memory = m) } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }

    fun togglePinMemory(mid: String, pinned: Boolean) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.setMemoryPinned(cid, mid, pinned) }
                .onSuccess { m -> _state.update { it.copy(memory = m) } }
        }
    }

    fun deleteMemory(mid: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.deleteMemory(cid, mid) }.onSuccess {
                _state.update { s -> s.copy(memory = s.memory.copy(memories = s.memory.memories.filterNot { it.id == mid })) }
            }
        }
    }

    fun extractMemories() {
        val cid = _state.value.activeChar?.id ?: return
        _state.update { it.copy(busyMemory = true) }
        viewModelScope.launch {
            runCatching { api.extractMemories(cid) }
                .onSuccess { m -> _state.update { it.copy(memory = m, busyMemory = false, bannerMessage = "Memories updated") } }
                .onFailure { err -> _state.update { it.copy(busyMemory = false, bannerMessage = err.message) } }
        }
    }

    fun mergeMemories() {
        val cid = _state.value.activeChar?.id ?: return
        _state.update { it.copy(busyMemory = true) }
        viewModelScope.launch {
            runCatching { api.consolidateMemories(cid) }
                .onSuccess { m -> _state.update { it.copy(memory = m, busyMemory = false, bannerMessage = "Merged ${m.merged ?: 0} duplicates") } }
                .onFailure { err -> _state.update { it.copy(busyMemory = false, bannerMessage = err.message) } }
        }
    }

    fun searchMemories(query: String) {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.searchMemories(cid, query) }
                .onSuccess { res -> _state.update { it.copy(searchResults = res) } }
        }
    }

    fun inspectPrompt() {
        val cid = _state.value.activeChar?.id ?: return
        viewModelScope.launch {
            runCatching { api.inspectPrompt(cid) }
                .onSuccess { p -> _state.update { it.copy(promptInspect = p) } }
        }
    }

    fun patchSettings(patch: JsonObject) {
        viewModelScope.launch {
            runCatching { api.updateSettings(patch) }
                .onSuccess { s -> _state.update { it.copy(settings = s) } }
                .onFailure { err -> _state.update { it.copy(bannerMessage = err.message) } }
        }
    }
}
