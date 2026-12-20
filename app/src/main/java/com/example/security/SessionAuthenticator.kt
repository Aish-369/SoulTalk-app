package com.example.security

import android.util.Base64
import android.util.Log
import org.json.JSONObject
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

        // Never replay a request made by one account using another account's session.
        if (failedAccessToken.isNullOrBlank()) return@synchronized null

        // A concurrent request may already have rotated the same user's session.
        if (currentAccessToken != failedAccessToken) {
            val failedSubject = tokenSubject(failedAccessToken)
            val currentSubject = tokenSubject(currentAccessToken)
            if (failedSubject.isNullOrBlank() || failedSubject != currentSubject) {
                Log.w("SessionAuthenticator", "Session changed to a different account; refusing to replay request.")
                return@synchronized null
            }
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

            SecureStorage.setSessionTokens(body.access_token, body.refresh_token)

            response.request.newBuilder()
                .header("Authorization", "Bearer ${body.access_token}")
                .build()
        } catch (error: Exception) {
            Log.e("SessionAuthenticator", "Automatic session refresh failed.", error)
            null
        }
    }

    private fun tokenSubject(token: String): String? {
        return try {
            val parts = token.split('.')
            if (parts.size != 3) return null
            val payload = Base64.decode(
                parts[1],
                Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
            ).toString(Charsets.UTF_8)
            JSONObject(payload).optString("userId").takeIf { it.isNotBlank() }
        } catch (_: Exception) {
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
