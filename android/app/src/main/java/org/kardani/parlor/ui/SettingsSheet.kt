package org.kardani.parlor.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.kardani.parlor.ui.theme.ParlorColors
import org.kardani.parlor.ui.ultra.SquircleShape
import org.kardani.parlor.ui.ultra.UltraHaptic
import org.kardani.parlor.ui.ultra.rememberUltraHaptics

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsSheet(
    vm: ParlorViewModel,
    state: ParlorUiState,
    onDismiss: () -> Unit,
) {
    val s = state.settings
    val haptic = rememberUltraHaptics()
    var tab by remember { mutableIntStateOf(0) }
    val tabs = listOf("Persona", "Model", "Memory")

    var userName by remember(s.userName) { mutableStateOf(s.userName) }
    var userDesc by remember(s.userDescription) { mutableStateOf(s.userDescription) }
    var authorsNote by remember(s.authorsNote) { mutableStateOf(s.authorsNote) }
    var compact by remember(s.bubbleStyle) { mutableStateOf(s.bubbleStyle == "compact") }
    var showThoughts by remember(s.showThoughts) { mutableStateOf(s.showThoughts) }

    var llmBase by remember(s.llmBaseUrl) { mutableStateOf(s.llmBaseUrl) }
    var llmModel by remember(s.llmModel) { mutableStateOf(s.llmModel) }
    var temp by remember(s.temperature) { mutableStateOf(s.temperature.toString()) }
    var maxTok by remember(s.maxTokens) { mutableStateOf(s.maxTokens.toString()) }
    var ctxLim by remember(s.contextLimit) { mutableStateOf(s.contextLimit.toString()) }
    var globalSys by remember(s.globalSystemPrompt) { mutableStateOf(s.globalSystemPrompt) }

    var embedBase by remember(s.embedBaseUrl) { mutableStateOf(s.embedBaseUrl) }
    var embedModel by remember(s.embedModel) { mutableStateOf(s.embedModel) }
    var memEnabled by remember(s.memoryEnabled) { mutableStateOf(s.memoryEnabled) }
    var memInt by remember(s.memoryInterval) { mutableStateOf(s.memoryInterval.toString()) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = ParlorColors.bgDeep(state.oledBlack),
        contentColor = ParlorColors.TextPrimary,
    ) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.88f)) {
            Text(
                "Settings",
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
            TabRow(
                selectedTabIndex = tab,
                containerColor = ParlorColors.bgDeep(state.oledBlack),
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

            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                when (tab) {
                    0 -> {
                        OutlinedTextField(userName, { userName = it }, label = { Text("Your name") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                        OutlinedTextField(userDesc, { userDesc = it }, label = { Text("Your persona") }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                        OutlinedTextField(authorsNote, { authorsNote = it }, label = { Text("Author's note") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                        ToggleRow("Compact mixed bubbles", compact) {
                            haptic(if (it) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff)
                            compact = it
                        }
                        ToggleRow("Show model reasoning", showThoughts) {
                            haptic(if (it) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff)
                            showThoughts = it
                        }

                        HorizontalDivider(color = ParlorColors.Hairline, modifier = Modifier.padding(vertical = 4.dp))
                        Text("Display and haptics (Ultra)", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = ParlorColors.Accent)
                        ToggleRow("UltraGlass liquid refraction", state.glassEnabled) {
                            haptic(if (it) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff)
                            vm.setGlassEnabled(it)
                        }
                        if (state.glassEnabled) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("Glass blur intensity", fontSize = 12.sp, color = ParlorColors.TextSecondary)
                                Text("${state.glassBlurDp.toInt()} dp", fontSize = 12.sp, color = ParlorColors.TextMuted)
                            }
                            Slider(
                                value = state.glassBlurDp,
                                onValueChange = { vm.setGlassBlurDp(it) },
                                valueRange = 0f..22f,
                            )
                        }
                        ToggleRow("OLED pitch black", state.oledBlack) {
                            haptic(if (it) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff)
                            vm.setOledBlack(it)
                        }
                        ToggleRow("UltraHaptics feedback", state.hapticsEnabled) {
                            vm.setHapticsEnabled(it)
                            if (it) haptic(UltraHaptic.ToggleOn)
                        }
                        ToggleRow("Faster animations (0.7×)", state.fastAnimations) {
                            haptic(if (it) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff)
                            vm.setFastAnimations(it)
                        }
                    }
                    1 -> {
                        OutlinedTextField(llmBase, { llmBase = it }, label = { Text("LLM endpoint URL") }, placeholder = { Text("http://127.0.0.1:9931") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                        OutlinedTextField(llmModel, { llmModel = it }, label = { Text("Model override (optional)") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(temp, { temp = it }, label = { Text("Temp") }, modifier = Modifier.weight(1f), singleLine = true)
                            OutlinedTextField(maxTok, { maxTok = it }, label = { Text("Max tokens") }, modifier = Modifier.weight(1f), singleLine = true)
                        }
                        OutlinedTextField(ctxLim, { ctxLim = it }, label = { Text("Context limit") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                        OutlinedTextField(globalSys, { globalSys = it }, label = { Text("Global system prompt") }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                    }
                    else -> {
                        OutlinedTextField(embedBase, { embedBase = it }, label = { Text("Embeddings endpoint URL") }, placeholder = { Text("http://127.0.0.1:9932") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                        OutlinedTextField(embedModel, { embedModel = it }, label = { Text("Embedding model (optional)") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                        ToggleRow("Auto memory extraction", memEnabled) {
                            haptic(if (it) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff)
                            memEnabled = it
                        }
                        OutlinedTextField(memInt, { memInt = it }, label = { Text("Extract every N messages") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                    }
                }
            }

            Button(
                onClick = {
                    haptic(UltraHaptic.Confirm)
                    vm.patchSettings(
                        buildJsonObject {
                            put("userName", userName.trim().ifBlank { "You" })
                            put("userDescription", userDesc.trim())
                            put("authorsNote", authorsNote.trim())
                            put("bubbleStyle", if (compact) "compact" else "separate")
                            put("showThoughts", showThoughts)
                            put("llmBaseUrl", llmBase.trim())
                            put("llmModel", llmModel.trim())
                            put("temperature", temp.toDoubleOrNull() ?: 1.0)
                            put("max_tokens", maxTok.toIntOrNull() ?: 1024)
                            put("context_limit", ctxLim.toIntOrNull() ?: 65536)
                            put("globalSystemPrompt", globalSys.trim())
                            put("embedBaseUrl", embedBase.trim())
                            put("embedModel", embedModel.trim())
                            put("memoryEnabled", memEnabled)
                            put("memoryInterval", memInt.toIntOrNull() ?: 10)
                        },
                    )
                    vm.refreshStatus()
                    onDismiss()
                },
                modifier = Modifier.fillMaxWidth().padding(16.dp).height(44.dp),
                shape = SquircleShape(10.dp),
                colors = ButtonDefaults.buttonColors(containerColor = ParlorColors.TextPrimary, contentColor = ParlorColors.Bg),
            ) { Text("Save settings") }
        }
    }
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, fontSize = 13.sp, color = ParlorColors.TextPrimary)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
