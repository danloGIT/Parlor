package org.kardani.parlor.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.kardani.parlor.data.DEFAULT_NSFW_LEVELS
import org.kardani.parlor.data.DEFAULT_NSFW_TYPES
import org.kardani.parlor.ui.theme.ParlorColors
import org.kardani.parlor.ui.ultra.SquircleShape
import org.kardani.parlor.ui.ultra.UltraHaptic
import org.kardani.parlor.ui.ultra.rememberUltraHaptics
import org.kardani.parlor.ui.ultra.ultraPressBounce
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun NsfwSheet(
    vm: ParlorViewModel,
    state: ParlorUiState,
    onDismiss: () -> Unit,
) {
    val s = state.settings
    val haptic = rememberUltraHaptics()
    val levels = s.nsfwLevels.ifEmpty { DEFAULT_NSFW_LEVELS }
    val types = s.nsfwTypes.ifEmpty { DEFAULT_NSFW_TYPES }
    var customText by remember(s.nsfwCustom) { mutableStateOf(s.nsfwCustom) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = ParlorColors.Surface,
        contentColor = ParlorColors.TextPrimary,
    ) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("NSFW mode", fontSize = 15.sp, fontWeight = FontWeight.Medium)
                Switch(
                    checked = s.nsfwEnabled,
                    onCheckedChange = {
                        haptic(if (it) UltraHaptic.ToggleOn else UltraHaptic.ToggleOff)
                        vm.patchSettings(buildJsonObject { put("nsfwEnabled", it) })
                    },
                )
            }

            Column(
                Modifier.fillMaxWidth().alpha(if (s.nsfwEnabled) 1f else 0.5f),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("Intensity", fontSize = 12.sp, color = ParlorColors.TextSecondary)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    levels.forEach { lvl ->
                        val active = lvl.id == s.nsfwLevel
                        val chipShape = remember { SquircleShape(10.dp) }
                        Box(
                            Modifier
                                .weight(1f)
                                .height(34.dp)
                                .ultraPressBounce(
                                    pressedScale = 0.95f,
                                    haptic = UltraHaptic.Tick,
                                    shape = chipShape,
                                    onClick = { vm.patchSettings(buildJsonObject { put("nsfwLevel", lvl.id) }) },
                                )
                                .background(if (active) ParlorColors.Raised else ParlorColors.Bg, chipShape)
                                .border(1.dp, if (active) ParlorColors.AccentRule else ParlorColors.Hairline, chipShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(lvl.label, fontSize = 12.sp, color = if (active) ParlorColors.TextPrimary else ParlorColors.TextSecondary)
                        }
                    }
                }
                Text(levels.find { it.id == s.nsfwLevel }?.summary.orEmpty(), fontSize = 12.sp, color = ParlorColors.TextMuted)

                Text("Style", fontSize = 12.sp, color = ParlorColors.TextSecondary)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    types.forEach { t ->
                        val active = t.id == s.nsfwType
                        val chipShape = remember { SquircleShape(9.dp) }
                        Box(
                            Modifier
                                .height(30.dp)
                                .ultraPressBounce(
                                    pressedScale = 0.95f,
                                    haptic = UltraHaptic.Tick,
                                    shape = chipShape,
                                    onClick = { vm.patchSettings(buildJsonObject { put("nsfwType", t.id) }) },
                                )
                                .background(if (active) ParlorColors.Raised else ParlorColors.Bg, chipShape)
                                .border(1.dp, if (active) ParlorColors.AccentRule else ParlorColors.Hairline, chipShape)
                                .padding(horizontal = 10.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(t.label, fontSize = 12.sp, color = if (active) ParlorColors.TextPrimary else ParlorColors.TextSecondary)
                        }
                    }
                }
                Text(types.find { it.id == s.nsfwType }?.summary.orEmpty(), fontSize = 12.sp, color = ParlorColors.TextMuted)

                if (s.nsfwType == "custom") {
                    OutlinedTextField(
                        value = customText,
                        onValueChange = { customText = it },
                        label = { Text("Custom direction") },
                        placeholder = { Text("Describe pacing, tone, or dynamic with {{user}}") },
                        modifier = Modifier.fillMaxWidth(),
                        minLines = 3,
                    )
                    Button(
                        onClick = { vm.patchSettings(buildJsonObject { put("nsfwCustom", customText.trim()) }) },
                        shape = RoundedCornerShape(8.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = ParlorColors.TextPrimary, contentColor = ParlorColors.Bg),
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("Save custom direction") }
                }
            }
        }
    }
}
