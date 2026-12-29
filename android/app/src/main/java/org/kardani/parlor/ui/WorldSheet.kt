package org.kardani.parlor.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Favorite
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.kardani.parlor.data.SceneState
import org.kardani.parlor.ui.theme.ParlorColors
import org.kardani.parlor.ui.ultra.SquircleShape
import org.kardani.parlor.ui.ultra.UltraHaptic
import org.kardani.parlor.ui.ultra.rememberUltraHaptics

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorldSheet(
    vm: ParlorViewModel,
    state: ParlorUiState,
    onDismiss: () -> Unit,
) {
    var tab by remember { mutableIntStateOf(0) }
    val haptic = rememberUltraHaptics()
    val tabs = listOf("Feed", "Texts", "Lore")

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = ParlorColors.BgDeep,
        contentColor = ParlorColors.TextPrimary,
    ) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.86f)) {
            Text(
                "World",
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
                    Tab(
                        selected = tab == idx,
                        onClick = { haptic(UltraHaptic.Tick); tab = idx },
                        text = { Text(label, fontSize = 13.sp) },
                    )
                }
            }

            when (tab) {
                0 -> FeedTab(vm, state)
                1 -> TextsTab(vm, state)
                else -> LoreTab(vm, state)
            }
        }
    }
}

@Composable
private fun FeedTab(vm: ParlorViewModel, state: ParlorUiState) {
    val haptic = rememberUltraHaptics()
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                state.world.handle.ifBlank { "Timeline" },
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp,
                color = ParlorColors.TextSecondary,
            )
            Button(
                onClick = { haptic(UltraHaptic.Tap); vm.generateWorldFeed() },
                enabled = !state.busyWorld,
                shape = RoundedCornerShape(8.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                colors = ButtonDefaults.buttonColors(containerColor = ParlorColors.Raised, contentColor = ParlorColors.TextPrimary),
            ) {
                Text(if (state.busyWorld) "Generating..." else "Generate posts", fontSize = 12.sp)
            }
        }

        if (state.world.posts.isEmpty()) {
            Text("No posts yet. Generate in-universe updates from the current story.", fontSize = 12.sp, color = ParlorColors.TextMuted)
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(state.world.posts, key = { it.id }) { post ->
                    var replyText by remember(post.id) { mutableStateOf("") }
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .background(ParlorColors.Surface, RoundedCornerShape(10.dp))
                            .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(10.dp))
                            .padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Top) {
                            Column(Modifier.weight(1f)) {
                                Text(post.author, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                                Text(
                                    listOf(post.handle, post.location, post.time).filter { it.isNotBlank() }.joinToString(" · "),
                                    fontSize = 11.sp,
                                    color = ParlorColors.TextMuted,
                                    fontFamily = FontFamily.Monospace,
                                )
                            }
                            IconButton(onClick = { haptic(UltraHaptic.Reject); vm.deletePost(post.id) }, modifier = Modifier.size(28.dp)) {
                                Icon(Icons.Outlined.Delete, contentDescription = "Delete", tint = ParlorColors.TextMuted, modifier = Modifier.size(16.dp))
                            }
                        }
                        Text(post.body, fontSize = 13.sp, color = ParlorColors.TextPrimary)
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TextButton(
                                onClick = { haptic(if (!post.liked) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff); vm.toggleLikePost(post.id) },
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                            ) {
                                Icon(
                                    if (post.liked) Icons.Outlined.Favorite else Icons.Outlined.FavoriteBorder,
                                    contentDescription = "Like",
                                    tint = if (post.liked) ParlorColors.Accent else ParlorColors.TextSecondary,
                                    modifier = Modifier.size(15.dp),
                                )
                                Spacer(Modifier.width(4.dp))
                                Text("${post.likes}", fontSize = 12.sp, color = if (post.liked) ParlorColors.Accent else ParlorColors.TextSecondary)
                            }
                            Text("${post.comments.size} replies", fontSize = 12.sp, color = ParlorColors.TextMuted)
                        }
                        if (post.comments.isNotEmpty()) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                post.comments.forEach { cm ->
                                    Text(
                                        "${cm.author}: ${cm.text}",
                                        fontSize = 12.sp,
                                        color = ParlorColors.TextSecondary,
                                    )
                                }
                            }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            OutlinedTextField(
                                value = replyText,
                                onValueChange = { replyText = it },
                                placeholder = { Text("Write a reply", fontSize = 12.sp) },
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(8.dp),
                            )
                            TextButton(
                                onClick = {
                                    if (replyText.isNotBlank()) {
                                        vm.commentPost(post.id, replyText.trim())
                                        replyText = ""
                                    }
                                },
                            ) { Text("Reply", color = ParlorColors.Accent, fontSize = 12.sp) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TextsTab(vm: ParlorViewModel, state: ParlorUiState) {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Messages", fontSize = 13.sp, color = ParlorColors.TextSecondary)
            Button(
                onClick = { vm.generateWorldTexts() },
                enabled = !state.busyWorld,
                shape = RoundedCornerShape(8.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                colors = ButtonDefaults.buttonColors(containerColor = ParlorColors.Raised, contentColor = ParlorColors.TextPrimary),
            ) {
                Text(if (state.busyWorld) "Generating..." else "Generate texts", fontSize = 12.sp)
            }
        }

        if (state.world.threads.isEmpty()) {
            Text("No message threads yet. Generate off-screen texts from contacts in this world.", fontSize = 12.sp, color = ParlorColors.TextMuted)
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(state.world.threads, key = { it.id }) { th ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .background(ParlorColors.Surface, RoundedCornerShape(10.dp))
                            .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(10.dp))
                            .padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Column {
                                Text(th.contact, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                                if (th.relation.isNotBlank()) Text(th.relation, fontSize = 11.sp, color = ParlorColors.TextMuted)
                            }
                            IconButton(onClick = { vm.deleteWorldThread(th.id) }, modifier = Modifier.size(28.dp)) {
                                Icon(Icons.Outlined.Delete, contentDescription = "Delete", tint = ParlorColors.TextMuted, modifier = Modifier.size(16.dp))
                            }
                        }
                        th.messages.forEach { m ->
                            val isChar = m.from == "char"
                            Box(Modifier.fillMaxWidth(), contentAlignment = if (isChar) Alignment.CenterEnd else Alignment.CenterStart) {
                                Column(
                                    Modifier
                                        .widthIn(max = 260.dp)
                                        .background(
                                            if (isChar) ParlorColors.Raised else ParlorColors.Bg,
                                            RoundedCornerShape(10.dp),
                                        )
                                        .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(10.dp))
                                        .padding(horizontal = 10.dp, vertical = 6.dp),
                                ) {
                                    Text(m.text, fontSize = 12.sp, color = ParlorColors.TextPrimary)
                                    if (m.time.isNotBlank()) {
                                        Text(m.time, fontSize = 10.sp, color = ParlorColors.TextMuted, fontFamily = FontFamily.Monospace)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LoreTab(vm: ParlorViewModel, state: ParlorUiState) {
    val ss = state.memory.sceneState
    var loc by remember(ss.location) { mutableStateOf(ss.location) }
    var time by remember(ss.time) { mutableStateOf(ss.time) }
    var cloth by remember(ss.clothing) { mutableStateOf(ss.clothing) }
    var mood by remember(ss.mood) { mutableStateOf(ss.mood) }
    var present by remember(ss.present) { mutableStateOf(ss.present) }

    LazyColumn(
        Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Live scene", fontSize = 13.sp, color = ParlorColors.TextSecondary, fontWeight = FontWeight.Medium)
                TextButton(onClick = { vm.saveSceneState(SceneState(loc, time, cloth, mood, present)) }) {
                    Text("Save", color = ParlorColors.Accent, fontSize = 12.sp)
                }
            }
            OutlinedTextField(loc, { loc = it }, label = { Text("Location") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Spacer(Modifier.height(6.dp))
            OutlinedTextField(time, { time = it }, label = { Text("Time") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Spacer(Modifier.height(6.dp))
            OutlinedTextField(cloth, { cloth = it }, label = { Text("Clothing") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Spacer(Modifier.height(6.dp))
            OutlinedTextField(mood, { mood = it }, label = { Text("Mood") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Spacer(Modifier.height(6.dp))
            OutlinedTextField(present, { present = it }, label = { Text("Present") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
        }
        item {
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Lorebook", fontSize = 13.sp, color = ParlorColors.TextSecondary, fontWeight = FontWeight.Medium)
                TextButton(onClick = { vm.generateLore() }, enabled = !state.busyWorld) {
                    Text(if (state.busyWorld) "Scanning..." else "From chat", color = ParlorColors.Accent, fontSize = 12.sp)
                }
            }
        }
        val lore = state.activeChar?.lorebook.orEmpty()
        items(lore, key = { it.id }) { entry ->
            val sticky = state.chat?.stickyLore?.get(entry.id) ?: 0
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(ParlorColors.Surface, RoundedCornerShape(10.dp))
                    .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(10.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(entry.title, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    Text(
                        when {
                            entry.constant -> "Constant"
                            sticky > 0 -> "Latched $sticky"
                            else -> "Idle"
                        },
                        fontSize = 11.sp,
                        color = if (entry.constant || sticky > 0) ParlorColors.Accent else ParlorColors.TextMuted,
                    )
                }
                if (entry.keywords.isNotEmpty()) {
                    Text(entry.keywords.joinToString(", "), fontSize = 11.sp, color = ParlorColors.TextMuted, fontFamily = FontFamily.Monospace)
                }
                Text(entry.content, fontSize = 12.sp, color = ParlorColors.TextSecondary)
            }
        }
    }
}
