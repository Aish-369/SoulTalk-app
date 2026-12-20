package com.example.security

import android.util.Log
import com.example.core.ApiConfig
import com.example.data.api.AuthApiService
import com.example.data.api.RefreshRequest
import okhttp3.Authenticator
import okhttp3.Request
import okhttp3.Response
import okhttp3.Route

/**
 * Renews expired access tokens once and retries the original API request.
 * Refresh calls use a separate client to prevent recursive authentication.
 */
class SessionAuthenticator : Authenticator {
    private val refreshLock = Any()

    override fun authenticate(route: Route?, response: Response): Request? = synchronized(refreshLock) {
        if (responseCount(response) >= 2) return@synchronized null

        val currentAccessToken = SecureStorage.getAccessToken()
        if (currentAccessToken.isNullOrBlank()) return@synchronized null

        val failedAccessToken = response.request.header("Authorization")
            ?.removePrefix("Bearer ")
            ?.trim()

        // A concurrent request may already have rotated the session.
        if (currentAccessToken != failedAccessToken) {
            return@synchronized response.request.newBuilder()
                .header("Authorization", "Bearer $currentAccessToken")
                .build()
        }

        val refreshToken = SecureStorage.getRefreshToken()
        if (refreshToken.isNullOrBlank()) return@synchronized null

        try {
            val refreshResponse = AuthApiService.create(ApiConfig.baseUrl)
                .refreshTokensCall(RefreshRequest(refresh_token = refreshToken))
                .execute()

            if (!refreshResponse.isSuccessful) {
                if (refreshResponse.code() == 401 || refreshResponse.code() == 403) {
                    SecureStorage.clearAll()
                }
                Log.w("SessionAuthenticator", "Token refresh rejected with HTTP ${refreshResponse.code()}.")
                return@synchronized null
            }

            val body = refreshResponse.body()
            if (body == null || !body.success ||
                body.access_token.isBlank() || body.refresh_token.isBlank()
            ) {
                Log.w("SessionAuthenticator", "Token refresh returned an incomplete session.")
                return@synchronized null
            }

            SecureStorage.setAccessToken(body.access_token)
            SecureStorage.setRefreshToken(body.refresh_token)

            response.request.newBuilder()
                .header("Authorization", "Bearer ${body.access_token}")
                .build()
        } catch (error: Exception) {
            Log.e("SessionAuthenticator", "Automatic session refresh failed.", error)
            null
        }
    }

    private fun responseCount(response: Response): Int {
        var count = 1
        var prior = response.priorResponse
        while (prior != null) {
            count++
            prior = prior.priorResponse
        }
        return count
    }
}
