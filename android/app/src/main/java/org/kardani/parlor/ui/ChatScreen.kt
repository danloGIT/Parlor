package org.kardani.parlor.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import kotlinx.coroutines.launch
import org.kardani.parlor.data.ChatMessage
import org.kardani.parlor.ui.glass.Backdrop
import org.kardani.parlor.ui.glass.EdgeSpecular
import org.kardani.parlor.ui.glass.LocalBackdrop
import org.kardani.parlor.ui.glass.layerBackdrop
import org.kardani.parlor.ui.glass.rememberLayerBackdrop
import org.kardani.parlor.ui.glass.ultraFrostedBar
import org.kardani.parlor.ui.glass.ultraLiquidGlass
import org.kardani.parlor.ui.theme.ParlorColors
import org.kardani.parlor.ui.ultra.SquircleShape
import org.kardani.parlor.ui.ultra.UltraHaptic
import org.kardani.parlor.ui.ultra.UltraToastController
import org.kardani.parlor.ui.ultra.UltraToastHost
import org.kardani.parlor.ui.ultra.rememberUltraHaptics
import org.kardani.parlor.ui.ultra.ultraEntrance
import org.kardani.parlor.ui.ultra.ultraPressBounce

private data class Beat(val isNarration: Boolean, val text: String)

private fun splitIntoBeats(raw: String): List<Beat> {
    val cleaned = raw
        .replace(Regex("<\\|channel>thought[\\s\\S]*?<channel\\|>", RegexOption.IGNORE_CASE), "")
        .replace(Regex("<think>[\\s\\S]*?</think>", RegexOption.IGNORE_CASE), "")
        .trim()
    if (cleaned.isEmpty()) return emptyList()
    val out = mutableListOf<Beat>()
    val regex = Regex("(\\*[^*]+\\*|[“\"][^”\"]+[”\"])")
    for (para in cleaned.split(Regex("\\n{2,}")).map { it.trim() }.filter { it.isNotEmpty() }) {
        var last = 0
        val parts = mutableListOf<Beat>()
        for (m in regex.findAll(para)) {
            if (m.range.first > last) {
                val mid = para.substring(last, m.range.first).trim()
                if (mid.isNotEmpty()) parts.add(Beat(true, mid))
            }
            val tok = m.value.trim()
            if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
                parts.add(Beat(true, tok.substring(1, tok.length - 1).trim()))
            } else {
                parts.add(Beat(false, tok))
            }
            last = m.range.last + 1
        }
        if (last < para.length) {
            val tail = para.substring(last).trim()
            if (tail.isNotEmpty()) parts.add(Beat(true, tail))
        }
        if (parts.isEmpty()) out.add(Beat(false, para)) else out.addAll(parts)
    }
    return out
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    vm: ParlorViewModel,
    state: ParlorUiState,
    toastController: UltraToastController,
) {
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val haptic = rememberUltraHaptics()
    val stageBg = ParlorColors.bg(state.oledBlack)
    val backdrop = rememberLayerBackdrop {
        drawRect(stageBg)
        drawContent()
    }

    var composer by remember { mutableStateOf("") }
    var charSearch by remember { mutableStateOf("") }
    var activeTag by remember { mutableStateOf("") }
    var directorOpen by remember { mutableStateOf(false) }
    var directorNote by remember { mutableStateOf("") }
    var recapExpanded by remember { mutableStateOf(true) }
    var showWorld by remember { mutableStateOf(false) }
    var showMemory by remember { mutableStateOf(false) }
    var showNsfw by remember { mutableStateOf(false) }
    var showSettings by remember { mutableStateOf(false) }
    var showCreateChar by remember { mutableStateOf(false) }
    var showThreadsSheet by remember { mutableStateOf(false) }
    var showSearchSheet by remember { mutableStateOf(false) }
    var showAffinityDialog by remember { mutableStateOf(false) }
    var editingMsg by remember { mutableStateOf<ChatMessage?>(null) }

    val messages = state.chat?.messages.orEmpty()
    LaunchedEffect(messages.size, messages.lastOrNull()?.content?.length) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem(messages.size)
        }
    }

    val allTags = remember(state.characters) {
        state.characters.flatMap { it.tags }.map { it.trim() }.filter { it.isNotBlank() }.distinct().take(10)
    }
    val filteredChars = remember(state.characters, charSearch, activeTag) {
        val q = charSearch.trim().lowercase()
        state.characters.filter { c ->
            (activeTag.isBlank() || c.tags.contains(activeTag)) &&
                (q.isBlank() || c.name.lowercase().contains(q) || c.tags.any { it.lowercase().contains(q) } || c.lastMessagePreview.lowercase().contains(q))
        }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet(
                drawerContainerColor = ParlorColors.bgDeep(state.oledBlack),
                drawerContentColor = ParlorColors.TextPrimary,
                modifier = Modifier.width(290.dp),
            ) {
                Column(Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(4.dp)) {
                        ParlorMark(sizeDp = 26)
                        Text("Parlor", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    }
                    OutlinedTextField(
                        value = charSearch,
                        onValueChange = { charSearch = it },
                        placeholder = { Text("Search characters", fontSize = 12.sp) },
                        singleLine = true,
                        leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null, modifier = Modifier.size(16.dp)) },
                        trailingIcon = {
                            if (charSearch.isNotEmpty()) {
                                IconButton(onClick = { charSearch = "" }, modifier = Modifier.size(28.dp)) {
                                    Icon(Icons.Outlined.Close, contentDescription = "Clear", modifier = Modifier.size(14.dp))
                                }
                            }
                        },
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (allTags.isNotEmpty()) {
                        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            FilterChipPill("All", activeTag.isBlank()) { activeTag = "" }
                            allTags.forEach { t ->
                                FilterChipPill(t, activeTag == t) { activeTag = if (activeTag == t) "" else t }
                            }
                        }
                    }
                    HorizontalDivider(color = ParlorColors.Hairline)
                    Text("Characters", fontSize = 12.sp, color = ParlorColors.TextMuted, modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp))
                    LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        itemsIndexed(filteredChars, key = { _, c -> c.id }) { _, c ->
                            val active = c.id == state.activeChar?.id
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .background(if (active) ParlorColors.Raised else ParlorColors.BgDeep, RoundedCornerShape(8.dp))
                                    .border(1.dp, if (active) ParlorColors.Hairline else ParlorColors.BgDeep, RoundedCornerShape(8.dp))
                                    .clickable {
                                        vm.selectCharacter(c.id)
                                        scope.launch { drawerState.close() }
                                    }
                                    .padding(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                AvatarBox(vm, c.avatarUrl, c.name, 36)
                                Column(Modifier.weight(1f)) {
                                    Text(c.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1)
                                    Text(c.lastMessagePreview.ifBlank { "Start a chat" }, fontSize = 12.sp, color = ParlorColors.TextMuted, maxLines = 1)
                                }
                            }
                        }
                    }
                    HorizontalDivider(color = ParlorColors.Hairline)
                    DrawerActionRow(Icons.Outlined.Add, "New character") {
                        scope.launch { drawerState.close() }
                        showCreateChar = true
                    }
                    DrawerActionRow(Icons.Outlined.Settings, "Settings") {
                        scope.launch { drawerState.close() }
                        showSettings = true
                    }
                    DrawerActionRow(Icons.AutoMirrored.Outlined.Logout, "Disconnect") {
                        vm.disconnect()
                    }
                }
            }
        },
    ) {
        CompositionLocalProvider(LocalBackdrop provides backdrop) {
            Box(Modifier.fillMaxSize().background(stageBg)) {
                // Backdrop layer captured by UltraGlass (faded character art + scrolling chat)
                Box(Modifier.fillMaxSize().layerBackdrop(backdrop)) {
                    state.activeChar?.avatarUrl?.let { path ->
                        if (state.settings.showBackdrop) {
                            Box(Modifier.fillMaxWidth().height(340.dp)) {
                                AsyncImage(
                                    model = vm.avatarUrl(path),
                                    imageLoader = vm.imageLoader,
                                    contentDescription = null,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize().alpha(0.14f),
                                )
                                Box(
                                    Modifier
                                        .fillMaxSize()
                                        .background(
                                            Brush.verticalGradient(
                                                colors = listOf(Color.Transparent, stageBg),
                                            ),
                                        ),
                                )
                            }
                        }
                    }

                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(
                            start = 14.dp,
                            end = 14.dp,
                            top = 104.dp,
                            bottom = 188.dp,
                        ),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        val intro = state.activeChar?.let { it.intro.ifBlank { it.scenario.ifBlank { it.creatorNotes } } }.orEmpty()
                        item(key = "intro") {
                            if (intro.isNotBlank()) {
                                val introShape = remember { SquircleShape(14.dp) }
                                Column(
                                    Modifier
                                        .fillMaxWidth()
                                        .ultraEntrance(index = 0, distance = 10.dp)
                                        .background(ParlorColors.surface(state.oledBlack).copy(alpha = 0.88f), introShape)
                                        .border(1.dp, ParlorColors.Hairline, introShape)
                                        .padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Text("Introduction", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ParlorColors.TextSecondary)
                                    Text(resolve(intro, state), fontSize = 13.sp, color = ParlorColors.TextPrimary)
                                }
                            }
                        }

                        val recap = state.chat?.recap
                        if (recap != null && recap.summary.isNotBlank()) {
                            item(key = "recap") {
                                val recapShape = remember { SquircleShape(12.dp) }
                                Column(
                                    Modifier
                                        .fillMaxWidth()
                                        .background(ParlorColors.surface(state.oledBlack), recapShape)
                                        .border(1.dp, ParlorColors.ThoughtBorder, recapShape)
                                        .ultraPressBounce(pressedScale = 0.99f, haptic = UltraHaptic.Tick, shape = recapShape) { recapExpanded = !recapExpanded }
                                        .padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                        Text("Story recap", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ParlorColors.Accent)
                                        Text(if (recapExpanded) "Hide" else "Show", fontSize = 11.sp, color = ParlorColors.TextMuted)
                                    }
                                    if (recapExpanded) {
                                        Text(recap.summary, fontSize = 12.sp, color = ParlorColors.TextSecondary)
                                        recap.beats.forEach { b ->
                                            Text("• $b", fontSize = 12.sp, color = ParlorColors.TextSecondary)
                                        }
                                    }
                                }
                            }
                        }

                        itemsIndexed(messages, key = { _, m -> m.id }) { idx, msg ->
                            val isLast = idx == messages.lastIndex
                            if (msg.role == "assistant") {
                                AssistantTurn(
                                    vm = vm,
                                    state = state,
                                    msg = msg,
                                    isLast = isLast,
                                    onEdit = { editingMsg = msg },
                                )
                            } else {
                                UserTurn(
                                    state = state,
                                    msg = msg,
                                    onStar = { haptic(if (!msg.starred) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff); vm.toggleStar(msg.id, !msg.starred) },
                                    onFork = { haptic(UltraHaptic.Confirm); vm.forkMessage(msg.id) },
                                    onEdit = { haptic(UltraHaptic.Tap); editingMsg = msg },
                                    onDelete = { haptic(UltraHaptic.Reject); vm.deleteMessage(msg.id) },
                                )
                            }
                        }
                    }
                }

                // Floating progressive UltraGlass Top Bar
                Row(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxWidth()
                        .ultraFrostedBar(backdrop = backdrop, blurRadius = 16.dp, edge = EdgeSpecular.Bottom)
                        .statusBarsPadding()
                        .height(58.dp)
                        .padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        IconButton(onClick = { haptic(UltraHaptic.Tap); scope.launch { drawerState.open() } }) {
                            Icon(Icons.Outlined.Menu, contentDescription = "Characters", tint = ParlorColors.TextPrimary)
                        }
                        state.activeChar?.let { AvatarBox(vm, it.avatarUrl, it.name, 30) }
                        Spacer(Modifier.width(10.dp))
                        Column {
                            Text(state.activeChar?.name ?: "Select character", fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, color = ParlorColors.TextPrimary)
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    if (state.status?.llmOnline == true) {
                                        "${(state.status.model ?: "Model").substringAfterLast('/').removeSuffix(".gguf").take(14)} · ${state.settings.contextLimit / 1024}k"
                                    } else "Connecting",
                                    fontSize = 11.sp,
                                    color = if (state.status?.llmOnline == true) ParlorColors.TextMuted else ParlorColors.Err,
                                    fontFamily = FontFamily.Monospace,
                                )
                                if (state.pqActive) {
                                    Text("PQ", fontSize = 10.sp, color = ParlorColors.Ok, fontFamily = FontFamily.Monospace)
                                }
                            }
                        }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { haptic(UltraHaptic.Tap); showSearchSheet = true }) {
                            Icon(Icons.Outlined.Search, contentDescription = "Search", tint = ParlorColors.TextPrimary)
                        }
                        Row(
                            Modifier
                                .ultraPressBounce(pressedScale = 0.94f, haptic = UltraHaptic.Tick, shape = CircleShape) { showAffinityDialog = true }
                                .ultraLiquidGlass(
                                    backdrop = backdrop,
                                    shape = CircleShape,
                                    blurRadius = 10.dp,
                                    refractionHeight = 10.dp,
                                    refractionAmount = 14.dp,
                                    fallbackColor = ParlorColors.Surface.copy(alpha = 0.88f),
                                )
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(Icons.Outlined.FavoriteBorder, contentDescription = null, tint = ParlorColors.Accent, modifier = Modifier.size(13.dp))
                            Text("${state.memory.affinity.score}", fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = ParlorColors.TextPrimary)
                        }
                        IconButton(onClick = { haptic(UltraHaptic.Tap); showThreadsSheet = true }) {
                            Icon(Icons.Outlined.AccountTree, contentDescription = "Chats and branches", tint = ParlorColors.TextPrimary)
                        }
                    }
                }

                // Floating progressive UltraGlass Bottom Chrome + Liquid Glass Pills & Composer
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .ultraFrostedBar(backdrop = backdrop, blurRadius = 16.dp, edge = EdgeSpecular.Top)
                        .navigationBarsPadding()
                        .imePadding()
                        .padding(top = 10.dp),
                ) {
                    // Reply Suggestions
                    if (state.suggestions.isNotEmpty()) {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState())
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            state.suggestions.forEach { sug ->
                                val sShape = remember { SquircleShape(12.dp) }
                                Column(
                                    Modifier
                                        .widthIn(max = 260.dp)
                                        .ultraPressBounce(pressedScale = 0.96f, haptic = UltraHaptic.Tick, shape = sShape) { composer = sug.text; vm.clearSuggestions() }
                                        .ultraLiquidGlass(backdrop = backdrop, shape = sShape, blurRadius = 10.dp, fallbackColor = ParlorColors.Surface.copy(alpha = 0.9f))
                                        .padding(10.dp),
                                ) {
                                    Text(sug.label, fontSize = 11.sp, fontWeight = FontWeight.Medium, color = ParlorColors.Accent)
                                    Text(sug.text, fontSize = 12.sp, color = ParlorColors.TextSecondary, maxLines = 3)
                                }
                            }
                        }
                    }

                    // One-Turn Scene Director
                    if (directorOpen) {
                        val dirShape = remember { SquircleShape(14.dp) }
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 4.dp)
                                .ultraLiquidGlass(backdrop = backdrop, shape = dirShape, blurRadius = 12.dp, fallbackColor = ParlorColors.Surface.copy(alpha = 0.92f))
                                .padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(
                                    "Twist" to "Introduce an unexpected twist or interruption right now.",
                                    "Time skip" to "Time skip slightly forward to the next quiet beat or setting.",
                                    "Tension" to "Raise emotional tension and unspoken stakes in this reply.",
                                    "Quiet beat" to "Slow down the pace and focus on sensory detail.",
                                ).forEach { (lbl, dir) ->
                                    FilterChipPill(lbl, directorNote == dir) { haptic(UltraHaptic.Tick); directorNote = dir }
                                }
                            }
                            OutlinedTextField(
                                value = directorNote,
                                onValueChange = { directorNote = it },
                                placeholder = { Text("One-turn direction", fontSize = 12.sp) },
                                singleLine = true,
                                trailingIcon = {
                                    if (directorNote.isNotEmpty()) {
                                        IconButton(onClick = { haptic(UltraHaptic.Tap); directorNote = ""; directorOpen = false }, modifier = Modifier.size(28.dp)) {
                                            Icon(Icons.Outlined.Close, contentDescription = "Clear", modifier = Modifier.size(14.dp))
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }

                    // 5 UltraGlass Action Pills
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState())
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        ActionPill(backdrop, Icons.Outlined.ChatBubbleOutline, if (state.busyThought) "Thinking..." else "Inner thought", false) {
                            if (!state.busyThought) vm.generateInnerThought()
                        }
                        ActionPill(backdrop, Icons.Outlined.Public, "World", showWorld) { showWorld = true }
                        ActionPill(backdrop, Icons.AutoMirrored.Outlined.MenuBook, "Memories", showMemory) { showMemory = true }
                        ActionPill(backdrop, Icons.Outlined.Explore, "Direct", directorOpen || directorNote.isNotBlank()) { directorOpen = !directorOpen }
                        val nsfwLabel = if (!state.settings.nsfwEnabled) "NSFW · Off" else "NSFW · ${state.settings.nsfwLevel.replaceFirstChar { it.uppercase() }}"
                        ActionPill(backdrop, Icons.Outlined.LocalFireDepartment, nsfwLabel, state.settings.nsfwEnabled) { showNsfw = true }
                    }

                    // UltraGlass Composer Pill
                    val compShape = remember { SquircleShape(18.dp) }
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp)
                            .ultraLiquidGlass(
                                backdrop = backdrop,
                                shape = compShape,
                                blurRadius = 12.dp,
                                refractionHeight = 16.dp,
                                refractionAmount = 24.dp,
                                tintColor = ParlorColors.Raised.copy(alpha = 0.35f),
                                fallbackColor = ParlorColors.Raised.copy(alpha = 0.94f),
                            )
                            .padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                        verticalAlignment = Alignment.Bottom,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        androidx.compose.foundation.text.BasicTextField(
                            value = composer,
                            onValueChange = { composer = it },
                            textStyle = androidx.compose.ui.text.TextStyle(color = ParlorColors.TextPrimary, fontSize = 14.sp),
                            modifier = Modifier.weight(1f).padding(vertical = 8.dp),
                            maxLines = 5,
                            decorationBox = { inner ->
                                if (composer.isEmpty()) Text("Write a reply", color = ParlorColors.TextMuted, fontSize = 14.sp)
                                inner()
                            },
                        )
                        IconButton(onClick = { haptic(UltraHaptic.Tap); if (!state.busySuggest) vm.suggestReplies() }, modifier = Modifier.size(36.dp)) {
                            Icon(Icons.Outlined.Lightbulb, contentDescription = "Reply ideas", tint = ParlorColors.TextSecondary, modifier = Modifier.size(18.dp))
                        }
                        val btnShape = remember { SquircleShape(10.dp) }
                        Box(
                            Modifier
                                .size(36.dp)
                                .ultraPressBounce(
                                    pressedScale = 0.92f,
                                    haptic = if (state.streaming) UltraHaptic.Tick else UltraHaptic.Confirm,
                                    shape = btnShape,
                                ) {
                                    if (state.streaming) vm.stopStream()
                                    else if (composer.isNotBlank()) {
                                        val t = composer
                                        val d = directorNote
                                        composer = ""
                                        directorNote = ""
                                        directorOpen = false
                                        vm.sendTurn("send", t, d)
                                    }
                                }
                                .background(ParlorColors.TextPrimary, btnShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                if (state.streaming) Icons.Outlined.Stop else Icons.AutoMirrored.Outlined.ArrowForward,
                                contentDescription = if (state.streaming) "Stop" else "Send",
                                tint = ParlorColors.Bg,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(state.contextLabel, fontSize = 11.sp, color = ParlorColors.TextMuted, fontFamily = FontFamily.Monospace)
                        Text(state.lastSpeed, fontSize = 11.sp, color = ParlorColors.TextMuted, fontFamily = FontFamily.Monospace)
                    }
                }

                // Floating UltraGlass Toast Pill (with swipe-up dismiss + haptics)
                UltraToastHost(
                    controller = toastController,
                    backdrop = backdrop,
                    modifier = Modifier.align(Alignment.TopCenter),
                )
            }
        }
    }

    if (showWorld) WorldSheet(vm, state) { showWorld = false }
    if (showMemory) MemorySheet(vm, state) { showMemory = false }
    if (showNsfw) NsfwSheet(vm, state) { showNsfw = false }
    if (showSettings) SettingsSheet(vm, state) { showSettings = false }
    if (showThreadsSheet) ThreadsSheet(vm, state) { showThreadsSheet = false }
    if (showSearchSheet) {
        SearchSheet(vm, state, onDismiss = { showSearchSheet = false }) { hit ->
            showSearchSheet = false
            when (hit.kind) {
                "chat" -> {
                    val tid = hit.threadId
                    if (tid != null && tid != state.chat?.activeThreadId) vm.switchThread(tid)
                    val idx = state.chat?.messages?.indexOfFirst { it.id == hit.messageId } ?: -1
                    if (idx >= 0) scope.launch { listState.animateScrollToItem(idx + 1) }
                }
                "memory", "lore" -> showMemory = true
                else -> showWorld = true
            }
        }
    }

    if (showCreateChar) {
        CreateCharacterDialog(
            onDismiss = { showCreateChar = false },
            onCreate = { n, i, t, d, p, s, f ->
                vm.createCharacter(n, i, t, d, p, s, f)
                showCreateChar = false
            },
        )
    }

    if (showAffinityDialog) {
        var score by remember(state.memory.affinity.score) { mutableFloatStateOf(state.memory.affinity.score.toFloat()) }
        var stage by remember(state.memory.affinity.stage) { mutableStateOf(state.memory.affinity.stage) }
        var note by remember(state.memory.affinity.note) { mutableStateOf(state.memory.affinity.note) }
        AlertDialog(
            onDismissRequest = { showAffinityDialog = false },
            containerColor = ParlorColors.Surface,
            title = { Text("Relationship (${score.toInt()}/100)") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Slider(value = score, onValueChange = { score = it }, valueRange = 0f..100f)
                    OutlinedTextField(stage, { stage = it }, label = { Text("Stage") }, singleLine = true)
                    OutlinedTextField(note, { note = it }, label = { Text("Note") }, singleLine = true)
                }
            },
            confirmButton = {
                TextButton(onClick = { vm.saveAffinity(score.toInt(), stage.trim(), note.trim()); showAffinityDialog = false }) {
                    Text("Save", color = ParlorColors.Accent)
                }
            },
            dismissButton = {
                TextButton(onClick = { showAffinityDialog = false }) { Text("Cancel") }
            },
        )
    }

    editingMsg?.let { m ->
        var draft by remember(m.id) { mutableStateOf(m.content) }
        AlertDialog(
            onDismissRequest = { editingMsg = null },
            containerColor = ParlorColors.Surface,
            title = { Text("Edit message") },
            text = { OutlinedTextField(draft, { draft = it }, modifier = Modifier.fillMaxWidth(), minLines = 5) },
            confirmButton = {
                TextButton(onClick = { vm.editMessage(m.id, draft); editingMsg = null }) { Text("Save", color = ParlorColors.Accent) }
            },
            dismissButton = { TextButton(onClick = { editingMsg = null }) { Text("Cancel") } },
        )
    }
}

private fun resolve(text: String, state: ParlorUiState): String {
    val cn = state.activeChar?.name ?: "Character"
    val un = state.settings.userName.ifBlank { "You" }
    return text.replace(Regex("\\{\\{\\s*char\\s*\\}\\}", RegexOption.IGNORE_CASE), cn)
        .replace(Regex("\\{\\{\\s*user\\s*\\}\\}", RegexOption.IGNORE_CASE), un)
}

@Composable
private fun AssistantTurn(
    vm: ParlorViewModel,
    state: ParlorUiState,
    msg: ChatMessage,
    isLast: Boolean,
    onEdit: () -> Unit,
) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
        AvatarBox(vm, state.activeChar?.avatarUrl, state.activeChar?.name ?: "?", 30)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(state.activeChar?.name ?: "Character", fontSize = 12.sp, color = ParlorColors.TextMuted, fontWeight = FontWeight.Medium)
            val resolved = resolve(msg.content, state)
            if (state.settings.bubbleStyle == "compact") {
                Box(
                    Modifier
                        .background(ParlorColors.Surface, RoundedCornerShape(14.dp))
                        .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(14.dp))
                        .padding(12.dp),
                ) { Text(resolved.ifBlank { "..." }, fontSize = 14.sp, lineHeight = 22.sp, color = ParlorColors.TextPrimary) }
            } else {
                val beats = splitIntoBeats(resolved)
                if (beats.isEmpty()) {
                    Text("...", fontSize = 14.sp, color = ParlorColors.TextMuted)
                } else {
                    beats.forEach { b ->
                        if (b.isNarration) {
                            Box(
                                Modifier
                                    .border(0.dp, ParlorColors.Bg)
                                    .padding(start = 2.dp),
                            ) {
                                Row {
                                    Box(Modifier.width(2.dp).heightIn(min = 20.dp).background(ParlorColors.AccentRule))
                                    Spacer(Modifier.width(10.dp))
                                    Text(b.text, fontSize = 14.sp, lineHeight = 22.sp, color = ParlorColors.TextSecondary)
                                }
                            }
                        } else {
                            val bubShape = remember { SquircleShape(topStart = 6.dp, topEnd = 16.dp, bottomEnd = 16.dp, bottomStart = 16.dp) }
                            Box(
                                Modifier
                                    .background(ParlorColors.surface(state.oledBlack), bubShape)
                                    .border(1.dp, ParlorColors.Hairline, bubShape)
                                    .padding(horizontal = 12.dp, vertical = 9.dp),
                            ) {
                                Text(b.text, fontSize = 14.sp, lineHeight = 21.sp, color = ParlorColors.TextPrimary)
                            }
                        }
                    }
                }
            }

            msg.innerThought?.takeIf { it.thought.isNotBlank() }?.let { th ->
                val thShape = remember { SquircleShape(12.dp) }
                Column(
                    Modifier
                        .fillMaxWidth()
                        .ultraEntrance(index = 0, distance = 6.dp)
                        .background(ParlorColors.ThoughtBg, thShape)
                        .border(1.dp, ParlorColors.ThoughtBorder, thShape)
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Inner thought", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ParlorColors.Accent)
                        Text(th.feeling, fontSize = 11.sp, color = ParlorColors.Accent)
                    }
                    Text(th.thought, fontSize = 13.sp, color = ParlorColors.TextSecondary)
                    if (th.unspoken.isNotBlank()) {
                        HorizontalDivider(color = ParlorColors.ThoughtBorder, modifier = Modifier.padding(vertical = 2.dp))
                        Text("Unspoken: ${th.unspoken}", fontSize = 12.sp, color = ParlorColors.TextSecondary)
                    }
                    if (th.impulse.isNotBlank()) {
                        Text(th.impulse, fontSize = 11.sp, color = ParlorColors.TextMuted)
                    }
                }
            }

            // Action row
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (msg.swipes.size > 1) {
                    SmallAction("‹") { if (msg.swipeIndex > 0) vm.swipe(msg.id, msg.swipeIndex - 1) }
                    Text("${msg.swipeIndex + 1}/${msg.swipes.size}", fontSize = 11.sp, color = ParlorColors.TextMuted, fontFamily = FontFamily.Monospace)
                    SmallAction("›") { if (msg.swipeIndex < msg.swipes.lastIndex) vm.swipe(msg.id, msg.swipeIndex + 1) }
                }
                if (isLast) SmallAction("Regenerate") { vm.sendTurn("regenerate") }
                SmallAction(if (msg.starred) "Starred" else "Star") { vm.toggleStar(msg.id, !msg.starred) }
                SmallAction("Fork") { vm.forkMessage(msg.id) }
                SmallAction("Edit", onEdit)
                SmallAction("Delete") { vm.deleteMessage(msg.id) }
                msg.meta?.tps?.let {
                    Text("$it t/s", fontSize = 11.sp, color = ParlorColors.TextMuted, fontFamily = FontFamily.Monospace)
                }
            }

            if (isLast && !state.streaming) {
                Surface(
                    color = ParlorColors.Surface,
                    shape = RoundedCornerShape(8.dp),
                    border = androidx.compose.foundation.BorderStroke(1.dp, ParlorColors.Hairline),
                    modifier = Modifier.clickable { vm.sendTurn("continue") },
                ) {
                    Text("Continue scene", fontSize = 12.sp, color = ParlorColors.TextSecondary, modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp))
                }
            }
        }
    }
}

@Composable
private fun UserTurn(
    state: ParlorUiState,
    msg: ChatMessage,
    onStar: () -> Unit,
    onFork: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
) {
    Column(Modifier.fillMaxWidth().ultraEntrance(index = 0, distance = 8.dp), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val userShape = remember { SquircleShape(topStart = 16.dp, topEnd = 6.dp, bottomEnd = 16.dp, bottomStart = 16.dp) }
        Box(
            Modifier
                .widthIn(max = 300.dp)
                .background(ParlorColors.Raised, userShape)
                .border(1.dp, ParlorColors.Hairline, userShape)
                .padding(horizontal = 12.dp, vertical = 9.dp),
        ) {
            Text(resolve(msg.content, state), fontSize = 14.sp, lineHeight = 21.sp, color = ParlorColors.TextPrimary)
        }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SmallAction(if (msg.starred) "Starred" else "Star", onStar)
            SmallAction("Fork", onFork)
            SmallAction("Edit", onEdit)
            SmallAction("Delete", onDelete)
        }
    }
}

@Composable
private fun FilterChipPill(label: String, active: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .height(26.dp)
            .background(if (active) ParlorColors.Raised else ParlorColors.Surface, RoundedCornerShape(6.dp))
            .border(1.dp, if (active) ParlorColors.AccentRule else ParlorColors.Hairline, RoundedCornerShape(6.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = 11.sp, color = if (active) ParlorColors.TextPrimary else ParlorColors.TextMuted)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ThreadsSheet(vm: ParlorViewModel, state: ParlorUiState, onDismiss: () -> Unit) {
    var newTitle by remember { mutableStateOf("") }
    var renameTarget by remember { mutableStateOf<org.kardani.parlor.data.ThreadSummary?>(null) }
    val threads = state.chat?.threads.orEmpty()

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = ParlorColors.BgDeep, contentColor = ParlorColors.TextPrimary) {
        Column(Modifier.fillMaxWidth().padding(16.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Chats and branches", fontSize = 15.sp, fontWeight = FontWeight.Medium)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(newTitle, { newTitle = it }, placeholder = { Text("New chat title (optional)", fontSize = 12.sp) }, singleLine = true, modifier = Modifier.weight(1f))
                Button(
                    onClick = { vm.newThread(newTitle); newTitle = "" },
                    shape = RoundedCornerShape(8.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = ParlorColors.TextPrimary, contentColor = ParlorColors.Bg),
                ) { Text("New chat", fontSize = 12.sp) }
            }
            threads.forEach { t ->
                val active = t.id == state.chat?.activeThreadId
                Row(
                    Modifier
                        .fillMaxWidth()
                        .background(if (active) ParlorColors.Raised else ParlorColors.Surface, RoundedCornerShape(10.dp))
                        .border(1.dp, if (active) ParlorColors.AccentRule else ParlorColors.Hairline, RoundedCornerShape(10.dp))
                        .clickable { vm.switchThread(t.id) }
                        .padding(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(t.title, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        Text("${t.messageCount} msgs${if (active) " · Active" else ""}", fontSize = 11.sp, color = ParlorColors.TextMuted, fontFamily = FontFamily.Monospace)
                    }
                    Row {
                        SmallAction("Rename") { renameTarget = t }
                        if (threads.size > 1) {
                            Text("Delete", fontSize = 12.sp, color = ParlorColors.Err, modifier = Modifier.clickable { vm.deleteThread(t.id) }.padding(horizontal = 6.dp, vertical = 2.dp))
                        }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { vm.generateRecap() }, enabled = !state.busyRecap, shape = RoundedCornerShape(8.dp)) {
                    Text(if (state.busyRecap) "Summarizing..." else "Story recap", fontSize = 12.sp)
                }
                TextButton(onClick = { vm.resetChat() }) {
                    Text("Reset current", fontSize = 12.sp, color = ParlorColors.Err)
                }
            }
        }
    }

    renameTarget?.let { target ->
        var draft by remember(target.id) { mutableStateOf(target.title) }
        AlertDialog(
            onDismissRequest = { renameTarget = null },
            containerColor = ParlorColors.Surface,
            title = { Text("Rename chat") },
            text = { OutlinedTextField(draft, { draft = it }, singleLine = true) },
            confirmButton = {
                TextButton(onClick = { if (draft.isNotBlank()) vm.renameThread(target.id, draft); renameTarget = null }) { Text("Save", color = ParlorColors.Accent) }
            },
            dismissButton = { TextButton(onClick = { renameTarget = null }) { Text("Cancel") } },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SearchSheet(
    vm: ParlorViewModel,
    state: ParlorUiState,
    onDismiss: () -> Unit,
    onSelect: (org.kardani.parlor.data.SearchHit) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    var scope by remember { mutableStateOf("all") }
    val scopes = listOf("all" to "All", "chat" to "Chat", "starred" to "Starred", "memories" to "Memories", "world" to "World")

    LaunchedEffect(query, scope) {
        vm.runGlobalSearch(query, scope)
    }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = ParlorColors.BgDeep, contentColor = ParlorColors.TextPrimary) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.82f).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Search", fontSize = 15.sp, fontWeight = FontWeight.Medium)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                scopes.forEach { (id, label) -> FilterChipPill(label, scope == id) { scope = id } }
            }
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("Search messages, memories, lore, or posts", fontSize = 12.sp) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                itemsIndexed(state.globalSearchHits) { _, hit ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .background(ParlorColors.Surface, RoundedCornerShape(10.dp))
                            .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(10.dp))
                            .clickable { onSelect(hit) }
                            .padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(
                            when (hit.kind) {
                                "chat" -> "${hit.threadTitle} · ${hit.role}"
                                "memory" -> "Memory · ${hit.topic}"
                                "lore" -> "Lore · ${hit.title}"
                                "world_post" -> "Post · ${hit.author}"
                                else -> "Text · ${hit.author}"
                            },
                            fontSize = 11.sp,
                            color = ParlorColors.Accent,
                        )
                        Text(hit.snippet, fontSize = 12.sp, color = ParlorColors.TextSecondary, maxLines = 3)
                    }
                }
            }
        }
    }
}

@Composable
private fun SmallAction(label: String, onClick: () -> Unit) {
    val haptic = rememberUltraHaptics()
    Text(
        label,
        fontSize = 12.sp,
        color = ParlorColors.TextMuted,
        modifier = Modifier
            .clickable { haptic(UltraHaptic.Tick); onClick() }
            .padding(horizontal = 4.dp, vertical = 2.dp),
    )
}

@Composable
private fun ActionPill(
    backdrop: Backdrop,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    active: Boolean,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .height(32.dp)
            .ultraPressBounce(pressedScale = 0.94f, haptic = UltraHaptic.Tap, shape = CircleShape, onClick = onClick)
            .ultraLiquidGlass(
                backdrop = backdrop,
                shape = CircleShape,
                blurRadius = 10.dp,
                refractionHeight = 14.dp,
                refractionAmount = 20.dp,
                tintColor = if (active) ParlorColors.Accent.copy(alpha = 0.16f) else null,
                fallbackColor = ParlorColors.Surface.copy(alpha = 0.90f),
            )
            .then(
                if (active) Modifier.border(1.dp, ParlorColors.AccentRule, CircleShape) else Modifier,
            )
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(icon, contentDescription = null, tint = if (active) ParlorColors.Accent else ParlorColors.TextSecondary, modifier = Modifier.size(14.dp))
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = if (active) ParlorColors.TextPrimary else ParlorColors.TextSecondary)
    }
}

@Composable
private fun DrawerActionRow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(38.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(icon, contentDescription = null, tint = ParlorColors.TextSecondary, modifier = Modifier.size(16.dp))
        Text(label, fontSize = 13.sp, color = ParlorColors.TextSecondary)
    }
}

@Composable
private fun AvatarBox(vm: ParlorViewModel, avatarPath: String?, name: String, sizeDp: Int) {
    val url = vm.avatarUrl(avatarPath)
    if (url != null) {
        AsyncImage(
            model = url,
            imageLoader = vm.imageLoader,
            contentDescription = name,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(sizeDp.dp).clip(RoundedCornerShape(8.dp)).border(1.dp, ParlorColors.Hairline, RoundedCornerShape(8.dp)),
        )
    } else {
        Box(
            Modifier.size(sizeDp.dp).background(ParlorColors.Surface, RoundedCornerShape(8.dp)).border(1.dp, ParlorColors.Hairline, RoundedCornerShape(8.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Text(name.firstOrNull()?.uppercase() ?: "?", fontSize = 13.sp, color = ParlorColors.TextSecondary)
        }
    }
}

@Composable
private fun CreateCharacterDialog(
    onDismiss: () -> Unit,
    onCreate: (String, String, String, String, String, String, String) -> Unit,
) {
    var name by remember { mutableStateOf("") }
    var intro by remember { mutableStateOf("") }
    var tags by remember { mutableStateOf("") }
    var desc by remember { mutableStateOf("") }
    var pers by remember { mutableStateOf("") }
    var scen by remember { mutableStateOf("") }
    var first by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = ParlorColors.Surface,
        title = { Text("New character") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true)
                OutlinedTextField(intro, { intro = it }, label = { Text("Introduction") }, singleLine = true)
                OutlinedTextField(tags, { tags = it }, label = { Text("Tags") }, singleLine = true)
                OutlinedTextField(desc, { desc = it }, label = { Text("Description") }, minLines = 2)
                OutlinedTextField(pers, { pers = it }, label = { Text("Personality") }, minLines = 2)
                OutlinedTextField(scen, { scen = it }, label = { Text("Scenario") }, minLines = 2)
                OutlinedTextField(first, { first = it }, label = { Text("First message") }, minLines = 2)
            }
        },
        confirmButton = {
            TextButton(
                onClick = { if (name.isNotBlank()) onCreate(name.trim(), intro.trim(), tags.trim(), desc.trim(), pers.trim(), scen.trim(), first.trim()) },
            ) { Text("Create", color = ParlorColors.Accent) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
