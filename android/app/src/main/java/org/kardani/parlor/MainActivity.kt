package org.kardani.parlor

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.viewmodel.compose.viewModel
import org.kardani.parlor.ui.ChatScreen
import org.kardani.parlor.ui.ConnectScreen
import org.kardani.parlor.ui.ParlorViewModel
import org.kardani.parlor.ui.glass.LiquidGlassConfig
import org.kardani.parlor.ui.glass.LocalLiquidGlassConfig
import org.kardani.parlor.ui.theme.LocalIsDarkTheme
import org.kardani.parlor.ui.theme.LocalIsOledTheme
import org.kardani.parlor.ui.theme.ParlorTheme
import org.kardani.parlor.ui.ultra.DEFAULT_ANIMATION_SPEED_SCALE
import org.kardani.parlor.ui.ultra.FAST_ANIMATION_SPEED_SCALE
import org.kardani.parlor.ui.ultra.LocalAnimationSpeedScale
import org.kardani.parlor.ui.ultra.LocalHapticsEnabled
import org.kardani.parlor.ui.ultra.LocalUltraToast
import org.kardani.parlor.ui.ultra.UltraToastController
import org.kardani.parlor.ui.ultra.UltraToastTone

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ParlorTheme {
                val vm: ParlorViewModel = viewModel()
                val state by vm.state.collectAsState()
                val toastController = remember { UltraToastController() }

                LaunchedEffect(state.bannerMessage) {
                    val msg = state.bannerMessage ?: return@LaunchedEffect
                    val lower = msg.lowercase()
                    val tone = when {
                        state.bannerIsError || lower.contains("fail") || lower.contains("error") || lower.contains("offline") || lower.contains("http ") -> UltraToastTone.Error
                        lower.contains("saved") || lower.contains("updated") || lower.contains("created") || lower.contains("added") || lower.contains("merged") -> UltraToastTone.Success
                        else -> UltraToastTone.Info
                    }
                    toastController.show(msg, tone)
                    vm.clearBanner()
                }

                CompositionLocalProvider(
                    LocalIsDarkTheme provides true,
                    LocalIsOledTheme provides state.oledBlack,
                    LocalHapticsEnabled provides state.hapticsEnabled,
                    LocalAnimationSpeedScale provides if (state.fastAnimations) FAST_ANIMATION_SPEED_SCALE else DEFAULT_ANIMATION_SPEED_SCALE,
                    LocalLiquidGlassConfig provides LiquidGlassConfig(
                        enabled = state.glassEnabled,
                        blurDp = state.glassBlurDp,
                        dynamicBlurEnabled = state.glassEnabled,
                        dynamicBlurDp = (state.glassBlurDp * 1.8f).coerceIn(0f, 24f),
                    ),
                    LocalUltraToast provides toastController,
                ) {
                    if (state.connected) {
                        ChatScreen(vm = vm, state = state, toastController = toastController)
                    } else {
                        ConnectScreen(state = state, onConnect = vm::connect)
                    }
                }
            }
        }
    }
}
