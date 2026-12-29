package org.kardani.parlor.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.kardani.parlor.ui.theme.ParlorColors
import org.kardani.parlor.ui.ultra.UltraHaptic
import org.kardani.parlor.ui.ultra.rememberUltraHaptics

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MemorySheet(
    vm: ParlorViewModel,
    state: ParlorUiState,
    onDismiss: () -> Unit,
) {
    var tab by remember { mutableIntStateOf(0) }
    val haptic = rememberUltraHaptics()
    val tabs = listOf("Stored", "Search", "Prompt")

    LaunchedEffect(tab) {
        if (tab == 2) vm.inspectPrompt()
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = ParlorColors.BgDeep,
        contentColor = ParlorColors.TextPrimary,
    ) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.86f)) {
            Text(
                "Memories",
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
            TabRow(
                selectedTabIndex = tab,
                containerColor = ParlorColors.BgDeep,
                contentColor = ParlorColors.TextPrimary,
            ) {
                tabs.forEachIndexed { idx, label ->
                    Tab(selected = tab == idx, onClick = { haptic(UltraHaptic.Tick); tab = idx }, text = { Text(label, fontSize = 13.sp) })
                }
            }

            when (tab) {
                0 -> StoredTab(vm, state)
                1 -> SearchTab(vm, state)
                else -> PromptTab(vm, state)
            }
        }
    }
}

@Composable
private fun StoredTab(vm: ParlorViewModel, state: ParlorUiState) {
    val haptic = rememberUltraHaptics()
    var topic by remember { mutableStateOf("") }
    var fact by remember { mutableStateOf("") }
    var pin by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("${state.memory.memories.size} memories", fontSize = 12.sp, color = ParlorColors.TextSecondary)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                TextButton(onClick = { vm.mergeMemories() }, enabled = !state.busyMemory) {
                    Text("Merge", fontSize = 12.sp, color = ParlorColors.TextSecondary)
                }
                Button(
                    onClick = { vm.extractMemories() },
                    enabled = !state.busyMemory,
                    shape = RoundedCornerShape(8.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = ParlorColors.Raised, contentColor = ParlorColors.TextPrimary),
                ) { Text(if (state.busyMemory) "Working..." else "Extract", fontSize = 12.sp) }
            }
        }

        Column(
            Modifier
                .fillMaxWidth()
                .background(ParlorColors.Surface, RoundedCornerShape(10.dp))
                .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(10.dp))
                .padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            OutlinedTextField(topic, { topic = it }, placeholder = { Text("Topic tag", fontSize = 12.sp) }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(fact, { fact = it }, placeholder = { Text("Add permanent fact", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth(), maxLines = 3)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = pin, onCheckedChange = { pin = it })
                    Text("Pin canon", fontSize = 12.sp, color = ParlorColors.TextSecondary)
                }
                TextButton(onClick = {
                    if (fact.isNotBlank()) {
                        vm.addMemory(topic.trim(), fact.trim(), pin)
                        topic = ""; fact = ""; pin = false
                    }
                }) { Text("Add", color = ParlorColors.Accent, fontSize = 12.sp) }
            }
        }

        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(state.memory.memories.sortedByDescending { it.pinned }, key = { it.id }) { m ->
                Column(
                    Modifier
                        .fillMaxWidth()
                        .background(ParlorColors.Surface, RoundedCornerShape(10.dp))
                        .border(1.dp, if (m.pinned) ParlorColors.AccentRule else ParlorColors.Hairline, RoundedCornerShape(10.dp))
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(m.topic, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ParlorColors.Accent)
                        Row {
                            IconButton(onClick = { haptic(if (!m.pinned) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff); vm.togglePinMemory(m.id, !m.pinned) }, modifier = Modifier.size(28.dp)) {
                                Icon(Icons.Outlined.PushPin, contentDescription = "Pin", tint = if (m.pinned) ParlorColors.Accent else ParlorColors.TextMuted, modifier = Modifier.size(16.dp))
                            }
                            IconButton(onClick = { haptic(UltraHaptic.Reject); vm.deleteMemory(m.id) }, modifier = Modifier.size(28.dp)) {
                                Icon(Icons.Outlined.Delete, contentDescription = "Delete", tint = ParlorColors.TextMuted, modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                    Text(m.fact, fontSize = 12.sp, color = ParlorColors.TextSecondary)
                }
            }
        }
    }
}

@Composable
private fun SearchTab(vm: ParlorViewModel, state: ParlorUiState) {
    var query by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Test semantic similarity against stored memories.", fontSize = 12.sp, color = ParlorColors.TextMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(query, { query = it }, placeholder = { Text("Test phrase") }, singleLine = true, modifier = Modifier.weight(1f))
            Button(
                onClick = { if (query.isNotBlank()) vm.searchMemories(query.trim()) },
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = ParlorColors.TextPrimary, contentColor = ParlorColors.Bg),
            ) { Text("Test", fontSize = 12.sp) }
        }
        state.searchResults?.let { res ->
            Text(
                "${if (res.usedEmbeddings) "Embedding cosine" else "Keyword fallback"} · min ${res.threshold}",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = ParlorColors.TextSecondary,
            )
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(res.results, key = { it.id }) { item ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .background(ParlorColors.Surface, RoundedCornerShape(10.dp))
                            .border(1.dp, if (item.passes) ParlorColors.AccentRule else ParlorColors.Hairline, RoundedCornerShape(10.dp))
                            .padding(10.dp),
                    ) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(item.topic, fontSize = 12.sp, color = ParlorColors.Accent)
                            Text(if (item.pinned) "Pinned" else "${item.score}", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = if (item.passes) ParlorColors.Ok else ParlorColors.TextMuted)
                        }
                        Text(item.fact, fontSize = 12.sp, color = ParlorColors.TextSecondary)
                    }
                }
            }
        }
    }
}

@Composable
private fun PromptTab(vm: ParlorViewModel, state: ParlorUiState) {
    val insp = state.promptInspect
    LazyColumn(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Prompt layers", fontSize = 13.sp, color = ParlorColors.TextSecondary)
                TextButton(onClick = { vm.inspectPrompt() }) { Text("Refresh", color = ParlorColors.Accent, fontSize = 12.sp) }
            }
        }
        if (insp == null) {
            item { Text("Loading prompt breakdown...", fontSize = 12.sp, color = ParlorColors.TextMuted) }
        } else {
            item {
                val l = insp.layers
                val frac = (l.totalTokens.toFloat() / l.contextLimit.coerceAtLeast(1)).coerceIn(0f, 1f)
                LinearProgressIndicator(
                    progress = { frac },
                    modifier = Modifier.fillMaxWidth().height(6.dp),
                    color = ParlorColors.Accent,
                    trackColor = ParlorColors.Surface,
                )
                Spacer(Modifier.height(8.dp))
                LayerRow("Total used", "${l.totalTokens} / ${l.contextLimit}")
                LayerRow("Static prefix", "${l.staticTokens}")
                LayerRow("Active lore (${insp.activeLore.size})", "${l.loreTokens}")
                LayerRow("Chat (${l.messagesIncluded}/${l.messagesTotal})", "${l.chatTokens}")
                LayerRow("Volatile tail", "${l.tailTokens}")
                LayerRow("Content mode", if (insp.nsfw.enabled) "NSFW · ${insp.nsfw.level}" else "SFW")
                if (insp.nsfw.directive.isNotBlank()) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        insp.nsfw.directive,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = ParlorColors.TextSecondary,
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(ParlorColors.Bg, RoundedCornerShape(8.dp))
                            .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(8.dp))
                            .padding(10.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun LayerRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, fontSize = 12.sp, color = ParlorColors.TextSecondary)
        Text(value, fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = ParlorColors.TextPrimary)
    }
}
