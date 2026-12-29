package org.kardani.parlor.data

import android.content.Context

class AppPrefs(context: Context) {
    private val prefs = context.getSharedPreferences("parlor_prefs", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString("server_url", "") ?: ""
        set(value) = prefs.edit().putString("server_url", value.trim().trimEnd('/')).apply()

    var password: String
        get() = prefs.getString("password", "") ?: ""
        set(value) = prefs.edit().putString("password", value).apply()

    var glassEnabled: Boolean
        get() = prefs.getBoolean("glass_enabled", true)
        set(value) = prefs.edit().putBoolean("glass_enabled", value).apply()

    var glassBlurDp: Float
        get() = prefs.getFloat("glass_blur_dp", 8f).coerceIn(0f, 24f)
        set(value) = prefs.edit().putFloat("glass_blur_dp", value.coerceIn(0f, 24f)).apply()

    var hapticsEnabled: Boolean
        get() = prefs.getBoolean("haptics_enabled", true)
        set(value) = prefs.edit().putBoolean("haptics_enabled", value).apply()

    var oledBlack: Boolean
        get() = prefs.getBoolean("oled_black", false)
        set(value) = prefs.edit().putBoolean("oled_black", value).apply()

    var fastAnimations: Boolean
        get() = prefs.getBoolean("fast_animations", false)
        set(value) = prefs.edit().putBoolean("fast_animations", value).apply()

    fun clearAuth() {
        prefs.edit().remove("password").apply()
    }
}
