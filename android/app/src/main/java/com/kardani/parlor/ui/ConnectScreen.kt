package com.kardani.parlor.ui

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
import com.kardani.parlor.ui.theme.ParlorColors

@Composable
fun ConnectScreen(
    state: ParlorUiState,
    onConnect: (String, String) -> Unit,
) {
    var url by remember(state.serverUrl) { mutableStateOf(state.serverUrl) }
    var password by remember(state.password) { mutableStateOf(state.password) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ParlorColors.Bg)
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 380.dp)
                .background(ParlorColors.Surface, RoundedCornerShape(14.dp))
                .border(1.dp, ParlorColors.Hairline, RoundedCornerShape(14.dp))
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(
                    Modifier
                        .width(3.dp)
                        .height(18.dp)
                        .background(ParlorColors.Accent, RoundedCornerShape(2.dp)),
                )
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
                shape = RoundedCornerShape(8.dp),
            )

            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text("Password (optional)") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(8.dp),
            )

            if (!state.connectError.isNullOrBlank()) {
                Text(
                    state.connectError,
                    color = ParlorColors.Err,
                    fontSize = 12.sp,
                )
            }

            Button(
                onClick = { onConnect(url, password) },
                enabled = url.isNotBlank() && !state.connecting,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(42.dp),
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = ParlorColors.TextPrimary,
                    contentColor = ParlorColors.Bg,
                ),
            ) {
                if (state.connecting) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = ParlorColors.Bg,
                    )
                } else {
                    Text("Connect", fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}
