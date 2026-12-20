package com.example.security

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Keystore-backed storage for session credentials.
 *
 * The v2 file avoids opening the legacy plaintext preferences as encrypted data.
 * Legacy credentials are copied only after encrypted persistence succeeds, then
 * removed from the legacy file. Encryption failures fail closed; plaintext
 * fallback storage is intentionally prohibited.
 */
object SecureStorage {
    private const val ENCRYPTED_PREFS_NAME = "soultalk_encrypted_session_v2"
    private const val LEGACY_PREFS_NAME = "soultalk_secure_prefs"
    private const val ACCESS_TOKEN_KEY = "access_token"
    private const val REFRESH_TOKEN_KEY = "refresh_token"
    private const val USER_ID_KEY = "user_id"

    @Volatile
    private var encryptedPrefs: SharedPreferences? = null

    @Synchronized
    fun initialize(context: Context) {
        if (encryptedPrefs != null) return

        try {
            val appContext = context.applicationContext
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            val securePrefs = EncryptedSharedPreferences.create(
                appContext,
                ENCRYPTED_PREFS_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )

            migrateLegacyCredentials(appContext, securePrefs)
            encryptedPrefs = securePrefs
        } catch (error: Exception) {
            throw IllegalStateException(
                "Secure session storage could not be initialized; refusing plaintext fallback.",
                error
            )
        }
    }

    private fun migrateLegacyCredentials(
        context: Context,
        securePrefs: SharedPreferences
    ) {
        val legacy = context.getSharedPreferences(LEGACY_PREFS_NAME, Context.MODE_PRIVATE)
        val accessToken = legacy.getString(ACCESS_TOKEN_KEY, null)
        val refreshToken = legacy.getString(REFRESH_TOKEN_KEY, null)
        val userId = legacy.getString(USER_ID_KEY, null)

        if (accessToken.isNullOrBlank() && refreshToken.isNullOrBlank() && userId.isNullOrBlank()) {
            return
        }

        val editor = securePrefs.edit()
        if (!accessToken.isNullOrBlank() && securePrefs.getString(ACCESS_TOKEN_KEY, null).isNullOrBlank()) {
            editor.putString(ACCESS_TOKEN_KEY, accessToken)
        }
        if (!refreshToken.isNullOrBlank() && securePrefs.getString(REFRESH_TOKEN_KEY, null).isNullOrBlank()) {
            editor.putString(REFRESH_TOKEN_KEY, refreshToken)
        }
        if (!userId.isNullOrBlank() && securePrefs.getString(USER_ID_KEY, null).isNullOrBlank()) {
            editor.putString(USER_ID_KEY, userId)
        }

        check(editor.commit()) { "Could not securely migrate existing session credentials." }
        check(
            legacy.edit()
                .remove(ACCESS_TOKEN_KEY)
                .remove(REFRESH_TOKEN_KEY)
                .remove(USER_ID_KEY)
                .remove("is_logged_in")
                .commit()
        ) { "Could not remove legacy plaintext session credentials." }
    }

    private fun preferences(): SharedPreferences =
        encryptedPrefs ?: throw IllegalStateException("SecureStorage.initialize(context) must be called first.")

    fun setAccessToken(token: String) {
        require(token.isNotBlank()) { "Access token must not be blank." }
        check(preferences().edit().putString(ACCESS_TOKEN_KEY, token).commit()) {
            "Could not persist access token securely."
        }
    }

    fun getAccessToken(): String? = preferences().getString(ACCESS_TOKEN_KEY, null)

    /** Persist a rotated access/refresh token pair as one atomic preferences commit. */
    fun setSessionTokens(accessToken: String, refreshToken: String) {
        require(accessToken.isNotBlank()) { "Access token must not be blank." }
        require(refreshToken.isNotBlank()) { "Refresh token must not be blank." }
        check(
            preferences().edit()
                .putString(ACCESS_TOKEN_KEY, accessToken)
                .putString(REFRESH_TOKEN_KEY, refreshToken)
                .commit()
        ) { "Could not persist the refreshed session securely." }
    }

    /** Persist all credentials for a newly authenticated account atomically. */
    fun setSession(accessToken: String, refreshToken: String, userId: String) {
        require(accessToken.isNotBlank()) { "Access token must not be blank." }
        require(refreshToken.isNotBlank()) { "Refresh token must not be blank." }
        require(userId.isNotBlank()) { "User identifier must not be blank." }
        check(
            preferences().edit()
                .putString(ACCESS_TOKEN_KEY, accessToken)
                .putString(REFRESH_TOKEN_KEY, refreshToken)
                .putString(USER_ID_KEY, userId)
                .commit()
        ) { "Could not persist the authenticated session securely." }
    }

    fun setRefreshToken(token: String) {
        require(token.isNotBlank()) { "Refresh token must not be blank." }
        check(preferences().edit().putString(REFRESH_TOKEN_KEY, token).commit()) {
            "Could not persist refresh token securely."
        }
    }

    fun getRefreshToken(): String? = preferences().getString(REFRESH_TOKEN_KEY, null)

    fun setUserId(userId: String) {
        check(preferences().edit().putString(USER_ID_KEY, userId).commit()) {
            "Could not persist user identifier securely."
        }
    }

    fun getUserId(): String? = preferences().getString(USER_ID_KEY, null)

    fun clearTokens() {
        check(
            preferences().edit()
                .remove(ACCESS_TOKEN_KEY)
                .remove(REFRESH_TOKEN_KEY)
                .commit()
        ) { "Could not clear session credentials." }
    }

    fun clearAll() {
        check(preferences().edit().clear().commit()) { "Could not clear secure storage." }
    }

    fun isAuthenticated(): Boolean = !getAccessToken().isNullOrBlank()
}
