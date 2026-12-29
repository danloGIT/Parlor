package com.danlogit.parlor.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.danlogit.parlor.ui.theme.ParlorColors
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsSheet(
    vm: ParlorViewModel,
    state: ParlorUiState,
    onDismiss: () -> Unit,
) {
    val s = state.settings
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
        containerColor = ParlorColors.BgDeep,
        contentColor = ParlorColors.TextPrimary,
    ) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.86f)) {
            Text(
                "Settings",
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
            TabRow(selectedTabIndex = tab, containerColor = ParlorColors.BgDeep, contentColor = ParlorColors.TextPrimary) {
                tabs.forEachIndexed { idx, label ->
                    Tab(selected = tab == idx, onClick = { tab = idx }, text = { Text(label, fontSize = 13.sp) })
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
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("Compact mixed bubbles", fontSize = 13.sp)
                            Switch(compact, { compact = it })
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("Show model reasoning", fontSize = 13.sp)
                            Switch(showThoughts, { showThoughts = it })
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
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("Auto memory extraction", fontSize = 13.sp)
                            Switch(memEnabled, { memEnabled = it })
                        }
                        OutlinedTextField(memInt, { memInt = it }, label = { Text("Extract every N messages") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                    }
                }
            }

            Button(
                onClick = {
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
                modifier = Modifier.fillMaxWidth().padding(16.dp).height(42.dp),
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = ParlorColors.TextPrimary, contentColor = ParlorColors.Bg),
            ) { Text("Save settings") }
        }
    }
}
