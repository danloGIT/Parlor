package com.kardani.parlor

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.viewmodel.compose.viewModel
import com.kardani.parlor.ui.ChatScreen
import com.kardani.parlor.ui.ConnectScreen
import com.kardani.parlor.ui.ParlorViewModel
import com.kardani.parlor.ui.theme.ParlorTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ParlorTheme {
                val vm: ParlorViewModel = viewModel()
                val state by vm.state.collectAsState()
                if (state.connected) {
                    ChatScreen(vm = vm, state = state)
                } else {
                    ConnectScreen(state = state, onConnect = vm::connect)
                }
            }
        }
    }
}
