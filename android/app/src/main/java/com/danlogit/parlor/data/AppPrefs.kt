package com.danlogit.parlor.data

import android.content.Context

class AppPrefs(context: Context) {
    private val prefs = context.getSharedPreferences("parlor_prefs", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString("server_url", "") ?: ""
        set(value) = prefs.edit().putString("server_url", value.trim().trimEnd('/')).apply()

    var password: String
        get() = prefs.getString("password", "") ?: ""
        set(value) = prefs.edit().putString("password", value).apply()

    fun clearAuth() {
        prefs.edit().remove("password").apply()
    }
}
