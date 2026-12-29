package org.kardani.parlor.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.kardani.parlor.ui.theme.ParlorColors
import org.kardani.parlor.ui.ultra.SquircleShape
import org.kardani.parlor.ui.ultra.UltraHaptic
import org.kardani.parlor.ui.ultra.ultraEntrance
import org.kardani.parlor.ui.ultra.ultraPressBounce

@Composable
fun ConnectScreen(
    state: ParlorUiState,
    onConnect: (String, String) -> Unit,
) {
    var url by remember(state.serverUrl) { mutableStateOf(state.serverUrl) }
    var password by remember(state.password) { mutableStateOf(state.password) }
    val cardShape = remember { SquircleShape(20.dp) }
    val fieldShape = remember { SquircleShape(10.dp) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ParlorColors.bg(state.oledBlack))
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 380.dp)
                .ultraEntrance(index = 0, distance = 16.dp)
                .background(ParlorColors.surface(state.oledBlack), cardShape)
                .border(1.dp, ParlorColors.Hairline, cardShape)
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                ParlorMark(sizeDp = 30)
                Text(
                    "Parlor",
                    color = ParlorColors.TextPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            Text(
                "Connect to your self-hosted Parlor server · Post-Quantum encrypted (ML-KEM-768)",
                color = ParlorColors.TextSecondary,
                fontSize = 13.sp,
            )

            OutlinedTextField(
                value = url,
                onValueChange = { url = it },
                label = { Text("Server URL") },
                placeholder = { Text("http://100.x.y.z:7000") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = fieldShape,
            )

            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text("Password (optional)") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
                shape = fieldShape,
            )

            if (!state.connectError.isNullOrBlank()) {
                Text(
                    state.connectError,
                    color = ParlorColors.Err,
                    fontSize = 12.sp,
                )
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(44.dp)
                    .ultraPressBounce(
                        pressedScale = 0.97f,
                        haptic = UltraHaptic.Confirm,
                        shape = fieldShape,
                        onClick = if (url.isNotBlank() && !state.connecting) { { onConnect(url, password) } } else null,
                    )
                    .background(
                        if (url.isNotBlank() && !state.connecting) ParlorColors.TextPrimary else ParlorColors.Raised,
                        fieldShape,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                if (state.connecting) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = ParlorColors.Bg,
                    )
                } else {
                    Text(
                        "Connect",
                        color = if (url.isNotBlank()) ParlorColors.Bg else ParlorColors.TextMuted,
                        fontWeight = FontWeight.Medium,
                        fontSize = 14.sp,
                    )
                }
            }
        }
    }
}

@Composable
fun ParlorMark(sizeDp: Int = 24) {
    val scale = sizeDp / 24f
    val outer = remember(sizeDp) { SquircleShape((sizeDp * 0.24f).dp) }
    Box(
        modifier = Modifier
            .size(sizeDp.dp)
            .background(ParlorColors.BgDeep, outer)
            .border(1.dp, ParlorColors.HairlineStrong, outer),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            modifier = Modifier.padding(horizontal = (5f * scale).dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy((2.5f * scale).dp),
        ) {
            Box(
                Modifier
                    .width((2.5f * scale).dp)
                    .height((14f * scale).dp)
                    .background(ParlorColors.Accent, RoundedCornerShape(2.dp)),
            )
            Column(verticalArrangement = Arrangement.spacedBy((2f * scale).dp)) {
                Box(Modifier.width((8f * scale).dp).height((2.5f * scale).dp).background(ParlorColors.TextPrimary, RoundedCornerShape(2.dp)))
                Box(Modifier.width((6f * scale).dp).height((2.5f * scale).dp).background(ParlorColors.TextSecondary, RoundedCornerShape(2.dp)))
                Box(Modifier.width((4f * scale).dp).height((2.5f * scale).dp).background(ParlorColors.Accent.copy(alpha = 0.55f), RoundedCornerShape(2.dp)))
            }
        }
    }
}
