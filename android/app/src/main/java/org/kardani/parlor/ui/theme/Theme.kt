package org.kardani.parlor.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.Color

val LocalIsDarkTheme = compositionLocalOf { true }
val LocalIsOledTheme = compositionLocalOf { false }

object ParlorColors {
    val BgDeep = Color(0xFF0F0F10)
    val Bg = Color(0xFF141415)
    val Surface = Color(0xFF19191B)
    val Raised = Color(0xFF232325)
    val Hairline = Color(0x14EDEDED)
    val HairlineStrong = Color(0x24EDEDED)
    val TextPrimary = Color(0xFFEDEDED)
    val TextSecondary = Color(0xFFA1A1A6)
    val TextMuted = Color(0xFF85858B)
    val Accent = Color(0xFFD99B4E)
    val AccentRule = Color(0x8CD99B4E)
    val ThoughtBg = Color(0xFF171514)
    val ThoughtBorder = Color(0x47D99B4E)
    val Ok = Color(0xFF4CC38A)
    val Err = Color(0xFFE5484D)

    fun bg(oled: Boolean): Color = if (oled) Color.Black else Bg
    fun bgDeep(oled: Boolean): Color = if (oled) Color.Black else BgDeep
    fun surface(oled: Boolean): Color = if (oled) Color(0xFF0D0D0E) else Surface
}

private val ParlorScheme = darkColorScheme(
    primary = ParlorColors.TextPrimary,
    onPrimary = ParlorColors.Bg,
    secondary = ParlorColors.Accent,
    onSecondary = ParlorColors.BgDeep,
    background = ParlorColors.Bg,
    onBackground = ParlorColors.TextPrimary,
    surface = ParlorColors.Surface,
    onSurface = ParlorColors.TextPrimary,
    surfaceVariant = ParlorColors.Raised,
    onSurfaceVariant = ParlorColors.TextSecondary,
    outline = ParlorColors.HairlineStrong,
    error = ParlorColors.Err,
)

@Composable
fun ParlorTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ParlorScheme,
        content = content,
    )
}
