package com.kardani.parlor.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class AuthStatus(
    val authenticated: Boolean = false,
    val passwordRequired: Boolean = false,
)

@Serializable
data class ServerStatus(
    val llmOnline: Boolean = false,
    val model: String? = null,
    val llmBase: String? = null,
    val embedBase: String? = null,
    val embedOnline: Boolean = false,
    val contextLimit: Int = 65536,
)

@Serializable
data class NsfwOption(
    val id: String = "",
    val label: String = "",
    val summary: String = "",
)

@Serializable
data class SettingsDto(
    val userName: String = "You",
    val userDescription: String = "",
    val globalSystemPrompt: String = "",
    val authorsNote: String = "",
    val authorsNoteDepth: Int = 2,
    val bubbleStyle: String = "separate",
    val showBackdrop: Boolean = true,
    val showThoughts: Boolean = false,
    val nsfwEnabled: Boolean = false,
    val nsfwLevel: String = "explicit",
    val nsfwType: String = "natural",
    val nsfwCustom: String = "",
    val llmBaseUrl: String = "",
    val llmModel: String = "",
    val embedBaseUrl: String = "",
    val embedModel: String = "",
    val temperature: Double = 1.0,
    @SerialName("top_p") val topP: Double = 0.95,
    @SerialName("top_k") val topK: Int = 64,
    @SerialName("min_p") val minP: Double = 0.05,
    @SerialName("repetition_penalty") val repetitionPenalty: Double = 1.0,
    @SerialName("max_tokens") val maxTokens: Int = 1024,
    @SerialName("context_limit") val contextLimit: Int = 65536,
    val memoryEnabled: Boolean = true,
    val memoryInterval: Int = 10,
    val recallTopK: Int = 4,
    val recallThreshold: Double = 0.18,
    val extractionPrompt: String = "",
    val defaultExtractionPrompt: String = "",
    val nsfwLevels: List<NsfwOption> = emptyList(),
    val nsfwTypes: List<NsfwOption> = emptyList(),
)

@Serializable
data class CharacterSummary(
    val id: String = "",
    val name: String = "",
    val tags: List<String> = emptyList(),
    val avatarUrl: String? = null,
    val lastMessagePreview: String = "",
    val messageCount: Int = 0,
    val affinityScore: Int = 20,
    val updatedAt: String? = null,
)

@Serializable
data class CharactersResponse(
    val characters: List<CharacterSummary> = emptyList(),
)

@Serializable
data class LoreEntry(
    val id: String = "",
    val title: String = "",
    val keywords: List<String> = emptyList(),
    val content: String = "",
    val constant: Boolean = false,
    val sticky: Int = 6,
    val enabled: Boolean = true,
)

@Serializable
data class CharacterDetail(
    val id: String = "",
    val name: String = "",
    val intro: String = "",
    val tags: List<String> = emptyList(),
    val description: String = "",
    val personality: String = "",
    val scenario: String = "",
    @SerialName("first_mes") val firstMes: String = "",
    @SerialName("creator_notes") val creatorNotes: String = "",
    val avatarUrl: String? = null,
    val lorebook: List<LoreEntry> = emptyList(),
)

@Serializable
data class CharacterMutationResponse(
    val ok: Boolean = false,
    val character: CharacterDetail? = null,
)

@Serializable
data class InnerThought(
    val feeling: String = "",
    val thought: String = "",
    val unspoken: String = "",
    val impulse: String = "",
    val ts: String? = null,
)

@Serializable
data class InnerThoughtResponse(
    val ok: Boolean = false,
    val messageId: String? = null,
    val innerThought: InnerThought? = null,
)

@Serializable
data class MessageMeta(
    val tps: Double? = null,
    val tokens: Int? = null,
)

@Serializable
data class ChatMessage(
    val id: String = "",
    val role: String = "assistant",
    val content: String = "",
    val reasoning: String? = null,
    val innerThought: InnerThought? = null,
    val starred: Boolean = false,
    val swipes: List<String> = emptyList(),
    val swipeIndex: Int = 0,
    val meta: MessageMeta? = null,
    val ts: String? = null,
)

@Serializable
data class StoryRecap(
    val summary: String = "",
    val beats: List<String> = emptyList(),
    val hooks: List<String> = emptyList(),
    val messageCount: Int = 0,
    val ts: String? = null,
)

@Serializable
data class RecapResponse(
    val ok: Boolean = false,
    val recap: StoryRecap? = null,
)

@Serializable
data class SearchHit(
    val kind: String = "chat",
    val threadId: String? = null,
    val threadTitle: String? = null,
    val messageId: String? = null,
    val role: String? = null,
    val starred: Boolean = false,
    val id: String? = null,
    val topic: String? = null,
    val title: String? = null,
    val author: String? = null,
    val snippet: String = "",
)

@Serializable
data class SearchResponse(
    val ok: Boolean = false,
    val q: String = "",
    val scope: String = "all",
    val results: List<SearchHit> = emptyList(),
)

@Serializable
data class SsePqWrapper(
    val event: String = "",
    val data: kotlinx.serialization.json.JsonElement? = null,
)

@Serializable
data class ThreadSummary(
    val id: String = "",
    val title: String = "Main chat",
    val messageCount: Int = 0,
    val updatedAt: String? = null,
    val active: Boolean = false,
)

@Serializable
data class ChatThreadView(
    val charId: String = "",
    val activeThreadId: String = "",
    val threads: List<ThreadSummary> = emptyList(),
    val messages: List<ChatMessage> = emptyList(),
    val stickyLore: Map<String, Int> = emptyMap(),
    val lastExtractedCount: Int = 0,
    val recap: StoryRecap? = null,
)

@Serializable
data class MessageUpdateResponse(
    val ok: Boolean = false,
    val message: ChatMessage? = null,
)

@Serializable
data class SceneState(
    val location: String = "",
    val time: String = "",
    val clothing: String = "",
    val mood: String = "",
    val present: String = "",
)

@Serializable
data class AffinityState(
    val score: Int = 20,
    val stage: String = "Guarded",
    val note: String = "",
)

@Serializable
data class MemoryItem(
    val id: String = "",
    val topic: String = "Event",
    val fact: String = "",
    val importance: Int = 3,
    val pinned: Boolean = false,
    val hasEmbedding: Boolean = false,
)

@Serializable
data class MemoryStore(
    @SerialName("scene_state") val sceneState: SceneState = SceneState(),
    val affinity: AffinityState = AffinityState(),
    val memories: List<MemoryItem> = emptyList(),
    val merged: Int? = null,
)

@Serializable
data class MemorySearchItem(
    val id: String = "",
    val topic: String = "",
    val fact: String = "",
    val importance: Int = 3,
    val pinned: Boolean = false,
    val score: Double = 0.0,
    val passes: Boolean = false,
)

@Serializable
data class MemorySearchResponse(
    val ok: Boolean = false,
    val usedEmbeddings: Boolean = false,
    val threshold: Double = 0.18,
    val results: List<MemorySearchItem> = emptyList(),
)

@Serializable
data class PromptLayers(
    val staticTokens: Int = 0,
    val loreTokens: Int = 0,
    val chatTokens: Int = 0,
    val tailTokens: Int = 0,
    val totalTokens: Int = 0,
    val contextLimit: Int = 65536,
    val messagesIncluded: Int = 0,
    val messagesTotal: Int = 0,
)

@Serializable
data class ActiveLoreDetail(
    val id: String = "",
    val title: String = "",
    val mode: String = "",
    val stickyLeft: Int? = null,
    val tokens: Int = 0,
)

@Serializable
data class RecalledMemory(
    val id: String = "",
    val topic: String = "",
    val fact: String = "",
    val score: Double = 0.0,
    val pinned: Boolean = false,
)

@Serializable
data class NsfwInspect(
    val enabled: Boolean = false,
    val level: String = "explicit",
    val type: String = "natural",
    val custom: String = "",
    val directive: String = "",
)

@Serializable
data class PromptInspectResponse(
    val layers: PromptLayers = PromptLayers(),
    val activeLore: List<ActiveLoreDetail> = emptyList(),
    val recalledMemories: List<RecalledMemory> = emptyList(),
    val nsfw: NsfwInspect = NsfwInspect(),
    val systemPreview: String = "",
)

@Serializable
data class ReplySuggestion(
    val label: String = "Reply",
    val text: String = "",
)

@Serializable
data class SuggestionsResponse(
    val ok: Boolean = false,
    val suggestions: List<ReplySuggestion> = emptyList(),
)

@Serializable
data class GenerateLoreResponse(
    val ok: Boolean = false,
    val added: List<LoreEntry> = emptyList(),
    val lorebook: List<LoreEntry> = emptyList(),
)

@Serializable
data class WorldComment(
    val id: String = "",
    val author: String = "",
    val text: String = "",
    val isUser: Boolean = false,
)

@Serializable
data class WorldPost(
    val id: String = "",
    val author: String = "",
    val handle: String = "",
    val location: String = "",
    val time: String = "",
    val body: String = "",
    val likes: Int = 0,
    val liked: Boolean = false,
    val comments: List<WorldComment> = emptyList(),
)

@Serializable
data class WorldTextMsg(
    val from: String = "contact",
    val text: String = "",
    val time: String = "",
)

@Serializable
data class WorldTextThread(
    val id: String = "",
    val contact: String = "",
    val relation: String = "",
    val messages: List<WorldTextMsg> = emptyList(),
)

@Serializable
data class WorldStore(
    val handle: String = "",
    val bio: String = "",
    val posts: List<WorldPost> = emptyList(),
    val threads: List<WorldTextThread> = emptyList(),
)

@Serializable
data class SseTimings(
    val tps: Double? = null,
    val promptTokens: Int? = null,
    val predictedTokens: Int? = null,
)

@Serializable
data class SseMetaPayload(
    val userMessage: ChatMessage? = null,
    val estimatedTokens: Int? = null,
)

@Serializable
data class SseTokenPayload(
    val content: String = "",
)

@Serializable
data class SseDonePayload(
    val message: ChatMessage? = null,
    val timings: SseTimings? = null,
    val autoExtract: Boolean = false,
)

@Serializable
data class SseErrorPayload(
    val error: String = "Stream error",
)

val DEFAULT_NSFW_LEVELS = listOf(
    NsfwOption("mild", "Mild", "Romantic tension and suggestive closeness; fade to black before explicit acts."),
    NsfwOption("sensual", "Sensual", "Intimate, tactile slow-burn erotica focused on buildup, breath, and chemistry."),
    NsfwOption("explicit", "Explicit", "Detailed, anatomically explicit adult scenes with unhurried pacing and candid language."),
    NsfwOption("hardcore", "Extreme", "Unfiltered, high-intensity adult roleplay with raw visceral detail and zero restraint."),
)

val DEFAULT_NSFW_TYPES = listOf(
    NsfwOption("natural", "Natural", "Follow the character's own canon and current dynamic."),
    NsfwOption("submissive", "Submissive", "Yielding, eager to please, melts under your lead."),
    NsfwOption("dominant", "Dominant", "Takes firm control of pace and position."),
    NsfwOption("teasing", "Teasing", "Playful banter and push-and-pull provocation."),
    NsfwOption("gentle", "Gentle", "Tender, affectionate closeness and praise."),
    NsfwOption("rough", "Rough", "Urgent, breathless physicality and raw heat."),
    NsfwOption("possessive", "Possessive", "Intense fixation, clinging, and claiming."),
    NsfwOption("slowburn", "Slow-burn", "Prolonged anticipation and lingering tension."),
    NsfwOption("custom", "Custom", "Write your own style, pacing, or dynamic instructions."),
)
