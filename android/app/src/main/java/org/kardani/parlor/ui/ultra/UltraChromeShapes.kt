package org.kardani.parlor.ui.ultra

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.kardani.parlor.ui.theme.ParlorColors

@Composable
fun Modifier.ultraPressScale(
    interactionSource: MutableInteractionSource,
    pressedScale: Float = 0.96f,
    bouncy: Boolean = true,
): Modifier {
    val pressed by interactionSource.collectIsPressedAsState()
    val speedScale = LocalAnimationSpeedScale.current
    val scale by animateFloatAsState(
        targetValue = if (pressed) pressedScale else 1f,
        animationSpec = if (bouncy) {
            ultraPressSpring(speedScale = speedScale)
        } else {
            ultraNoBounceSpring(baseStiffness = 520f, speedScale = speedScale)
        },
        label = "ultraPressBounce",
    )
    return this.graphicsLayer {
        scaleX = scale
        scaleY = scale
    }
}

fun Modifier.ultraEntrance(
    index: Int = 0,
    distance: Dp = 12.dp,
): Modifier = composed {
    val progress = remember { Animatable(0f) }
    val distPx = with(LocalDensity.current) { distance.toPx() }
    val speedScale = LocalAnimationSpeedScale.current
    LaunchedEffect(Unit) {
        if (index > 0) {
            kotlinx.coroutines.delay((index * ultraDuration(30, speedScale).toLong()).coerceAtMost(280L))
        }
        progress.animateTo(
            targetValue = 1f,
            animationSpec = ultraSmoothSpring(speedScale = speedScale),
        )
    }
    graphicsLayer {
        val p = progress.value
        alpha = p.coerceIn(0f, 1f)
        translationY = (1f - p) * distPx
        val s = 0.985f + 0.015f * p
        scaleX = s
        scaleY = s
    }
}

fun Modifier.ultraPressBounce(
    pressedScale: Float = 0.96f,
    haptic: UltraHaptic? = UltraHaptic.Tap,
    shape: Shape? = null,
    onClick: (() -> Unit)? = null,
): Modifier = composed {
    val performHaptic = rememberUltraHaptics()
    val interactionSource = remember { MutableInteractionSource() }
    this
        .ultraPressScale(interactionSource, pressedScale)
        .then(if (shape != null) Modifier.clip(shape) else Modifier)
        .then(
            if (onClick != null) {
                Modifier.clickable(
                    interactionSource = interactionSource,
                    indication = LocalIndication.current,
                    onClick = {
                        if (haptic != null) performHaptic(haptic)
                        onClick()
                    },
                )
            } else {
                Modifier
            }
        )
}

fun Modifier.ultraShimmer(
    visible: Boolean,
    cornerRadius: Dp = 10.dp,
): Modifier = if (!visible) {
    this
} else {
    composed {
        val transition = rememberInfiniteTransition(label = "ultraShimmer")
        val alpha by transition.animateFloat(
            initialValue = 0.25f,
            targetValue = 0.55f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 900),
                repeatMode = RepeatMode.Reverse,
            ),
            label = "ultraShimmerAlpha",
        )
        this
            .clip(RoundedCornerShape(cornerRadius))
            .background(ParlorColors.Raised.copy(alpha = alpha))
    }
}

/**
 * G2-continuous squircle shape ported from UltraUntis with zero external dependencies.
 */
class SquircleShape(
    val topStart: Dp,
    val topEnd: Dp,
    val bottomEnd: Dp,
    val bottomStart: Dp,
    private val smoothing: Float = 1.28f,
) : Shape {
    constructor(cornerRadius: Dp) : this(cornerRadius, cornerRadius, cornerRadius, cornerRadius)

    fun resolveCornerRadiiPx(
        size: Size,
        layoutDirection: LayoutDirection,
        density: Density,
    ): FloatArray {
        val maxRadius = (minOf(size.width, size.height) / 2f).takeIf { it.isFinite() && it >= 0f } ?: 0f
        val isLtr = layoutDirection == LayoutDirection.Ltr
        val tlDp = if (isLtr) topStart else topEnd
        val trDp = if (isLtr) topEnd else topStart
        val brDp = if (isLtr) bottomEnd else bottomStart
        val blDp = if (isLtr) bottomStart else bottomEnd
        return with(density) {
            floatArrayOf(
                tlDp.toPx().let { if (it.isFinite()) it.coerceIn(0f, maxRadius) else 0f },
                trDp.toPx().let { if (it.isFinite()) it.coerceIn(0f, maxRadius) else 0f },
                brDp.toPx().let { if (it.isFinite()) it.coerceIn(0f, maxRadius) else 0f },
                blDp.toPx().let { if (it.isFinite()) it.coerceIn(0f, maxRadius) else 0f },
            )
        }
    }

    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        if (!size.width.isFinite() || !size.height.isFinite() || size.width <= 0f || size.height <= 0f) {
            return Outline.Rectangle(Rect.Zero)
        }
        val radii = resolveCornerRadiiPx(size, layoutDirection, density)
        val path = Path().apply {
            addPerCornerSquircleRect(
                width = size.width,
                height = size.height,
                topLeft = radii[0],
                topRight = radii[1],
                bottomRight = radii[2],
                bottomLeft = radii[3],
                smoothing = smoothing,
            )
        }
        return Outline.Generic(path)
    }

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is SquircleShape) return false
        return topStart == other.topStart &&
            topEnd == other.topEnd &&
            bottomEnd == other.bottomEnd &&
            bottomStart == other.bottomStart &&
            smoothing == other.smoothing
    }

    override fun hashCode(): Int {
        var result = topStart.hashCode()
        result = 31 * result + topEnd.hashCode()
        result = 31 * result + bottomEnd.hashCode()
        result = 31 * result + bottomStart.hashCode()
        result = 31 * result + smoothing.hashCode()
        return result
    }
}

private fun Path.addPerCornerSquircleRect(
    width: Float,
    height: Float,
    topLeft: Float,
    topRight: Float,
    bottomRight: Float,
    bottomLeft: Float,
    smoothing: Float = 1.28f,
) {
    val halfW = width * 0.5f
    val halfH = height * 0.5f
    val tlExt = (topLeft * smoothing).coerceAtMost(minOf(halfW, halfH))
    val trExt = (topRight * smoothing).coerceAtMost(minOf(halfW, halfH))
    val brExt = (bottomRight * smoothing).coerceAtMost(minOf(halfW, halfH))
    val blExt = (bottomLeft * smoothing).coerceAtMost(minOf(halfW, halfH))
    val handleScale = 0.44f

    moveTo(tlExt, 0f)
    lineTo(width - trExt, 0f)
    if (topRight > 0.5f) {
        val k = topRight * handleScale
        cubicTo(width - trExt + k, 0f, width, trExt - k, width, trExt)
    } else {
        lineTo(width, 0f)
    }

    lineTo(width, height - brExt)
    if (bottomRight > 0.5f) {
        val k = bottomRight * handleScale
        cubicTo(width, height - brExt + k, width - brExt + k, height, width - brExt, height)
    } else {
        lineTo(width, height)
    }

    lineTo(blExt, height)
    if (bottomLeft > 0.5f) {
        val k = bottomLeft * handleScale
        cubicTo(blExt - k, height, 0f, height - blExt + k, 0f, height - blExt)
    } else {
        lineTo(0f, height)
    }

    lineTo(0f, tlExt)
    if (topLeft > 0.5f) {
        val k = topLeft * handleScale
        cubicTo(0f, tlExt - k, tlExt - k, 0f, tlExt, 0f)
    } else {
        lineTo(0f, 0f)
    }
    close()
}
