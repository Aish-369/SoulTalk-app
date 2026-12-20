package com.example.core

import android.content.Context
import com.example.security.SecureStorage

/**
 * Central Android API configuration.
 *
 * Keep one canonical HTTPS endpoint and read the access token from the same
 * preferences store used by the existing authentication repository.
 */
object ApiConfig {
    const val CLOUD_BASE_URL = "https://ais-dev-byrih4kpeyzpyp7htmlzlu-607559042008.asia-east1.run.app/"

    val baseUrl: String
        get() = CLOUD_BASE_URL

    fun getBaseUrl(context: Context): String = baseUrl

    fun getAuthHeader(context: Context): String {
        SecureStorage.initialize(context.applicationContext)
        val token = SecureStorage.getAccessToken()?.trim().orEmpty()

        if (token.isBlank()) return ""
        return if (token.startsWith("Bearer ", ignoreCase = true)) token else "Bearer $token"
    }

    object Endpoints {
        const val CHAT_SEND = "/chat/send"
        const val MOOD_LOG = "/mood/log"
        const val JOURNAL_CREATE = "/journal/create"
        const val VOICE_SAVE = "/voice/process"
        const val COMPANION_UPDATE = "/companion/update"
        const val COMPANION_STATUS = "/companion/status"
        const val SETTINGS = "/settings"
    }

    const val CONNECT_TIMEOUT_SECONDS = 30L
    const val READ_TIMEOUT_SECONDS = 30L
    const val WRITE_TIMEOUT_SECONDS = 30L
    const val MAX_RETRIES = 3
    const val RETRY_DELAY_MS = 1000L
}
