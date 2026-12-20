package com.example.data.repository

import android.content.Context
import android.util.Log
import com.example.data.api.AuthApiService
import com.example.data.api.AuthResponse
import com.example.data.api.GoogleAuthRequest
import com.example.data.api.GuestAuthRequest
import com.example.data.api.LoginRequest
import com.example.data.api.RegisterRequest
import com.example.data.database.CompanionDao
import com.example.data.database.UserEntity
import com.example.security.SecureStorage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.security.MessageDigest

class AuthRepository(
  private val companionDao: CompanionDao,
  private val apiService: AuthApiService,
  private val context: Context
) {
  init {
    SecureStorage.initialize(context.applicationContext)
  }

  val accessToken: String?
    get() = SecureStorage.getAccessToken()

  val refreshToken: String?
    get() = SecureStorage.getRefreshToken()

  val isLoggedIn: Boolean
    get() = SecureStorage.isAuthenticated()

  /**
   * The API currently accepts a client-side SHA-256 credential digest and applies
   * its own salted PBKDF2 hash before persistence. Never persist the raw password.
   */
  fun hashPassword(password: String): String {
    val digest = MessageDigest.getInstance("SHA-256")
    return digest.digest(password.toByteArray(Charsets.UTF_8))
      .joinToString("") { "%02x".format(it) }
  }

  private suspend fun clearLocalUserData() {
    companionDao.clearUsers()
    companionDao.clearProgress()
    companionDao.clearVoiceMemories()
    companionDao.clearBreathingSessions()
    companionDao.clearCompanionMemories()
    companionDao.clearAchievements()
    companionDao.clearCompanionCustomization()
    companionDao.clearAllTimelineEvents()
    companionDao.clearUserPreferences()
  }

  private suspend fun persistAuthenticatedResponse(response: AuthResponse): Boolean {
    if (!response.success || response.access_token.isBlank() || response.refresh_token.isBlank()) {
      Log.w("AuthRepository", "Authentication rejected or returned incomplete session data.")
      return false
    }

    val userDto = response.user
    if (userDto == null) {
      Log.e("AuthRepository", "Authentication response did not include a user profile.")
      return false
    }

    val existingUser = companionDao.getUserSync()
    if (existingUser != null && !existingUser.email.equals(userDto.email, ignoreCase = true)) {
      // The local schema uses a single active profile key. Remove the previous
      // account's offline cache before associating this installation with a new user.
      clearLocalUserData()
    }

    val localUser = UserEntity(
      id = 1,
      name = userDto.name,
      email = userDto.email,
      language = userDto.language,
      companion_type = userDto.companion_type,
      companion_name = userDto.companion_name,
      personality_type = userDto.personality_type,
      created_at = userDto.created_at
    )
    companionDao.insertUser(localUser)

    SecureStorage.setAccessToken(response.access_token)
    SecureStorage.setRefreshToken(response.refresh_token)
    SecureStorage.setUserId(userDto.id.toString())
    return true
  }

  suspend fun loginAsGuest(): Boolean = withContext(Dispatchers.IO) {
    try {
      val response = apiService.createGuestSession(GuestAuthRequest())
      persistAuthenticatedResponse(response)
    } catch (e: Exception) {
      Log.e("AuthRepository", "Guest session creation failed; no local session was fabricated.", e)
      false
    }
  }

  suspend fun loginWithGoogle(idToken: String): Boolean = withContext(Dispatchers.IO) {
    if (idToken.isBlank()) return@withContext false
    try {
      val currentUser = companionDao.getUserSync()
      val response = apiService.loginWithGoogle(
        GoogleAuthRequest(
          id_token = idToken,
          companion_type = currentUser?.companion_type ?: "wolfie",
          companion_name = currentUser?.companion_name ?: "Wolfie"
        )
      )
      persistAuthenticatedResponse(response)
    } catch (e: Exception) {
      Log.e("AuthRepository", "Google sign-in failed; no local session was created.", e)
      false
    }
  }

  suspend fun registerWithPassword(
    name: String,
    email: String,
    password: String,
    language: String
  ): Boolean = withContext(Dispatchers.IO) {
    if (name.isBlank() || email.isBlank() || password.length < 6) return@withContext false
    try {
      val currentUser = companionDao.getUserSync()
      val response = apiService.register(
        RegisterRequest(
          name = name.trim(),
          email = email.trim(),
          secret_hash = hashPassword(password),
          language = language,
          companion_type = currentUser?.companion_type ?: "wolfie",
          companion_name = currentUser?.companion_name ?: "Wolfie",
          personality_type = currentUser?.personality_type ?: "wise_supportive_emotionally_intelligent"
        )
      )
      persistAuthenticatedResponse(response)
    } catch (e: Exception) {
      Log.e("AuthRepository", "Registration failed; no local account or session was fabricated.", e)
      false
    }
  }

  suspend fun loginWithPassword(email: String, password: String): Boolean = withContext(Dispatchers.IO) {
    if (email.isBlank() || password.isBlank()) return@withContext false
    try {
      val response = apiService.login(
        LoginRequest(
          email = email.trim(),
          secret_hash = hashPassword(password)
        )
      )
      persistAuthenticatedResponse(response)
    } catch (e: Exception) {
      Log.e("AuthRepository", "Sign-in failed; no local session was fabricated.", e)
      false
    }
  }

  suspend fun logout() = withContext(Dispatchers.IO) {
    val currentRefreshToken = SecureStorage.getRefreshToken()
    if (!currentRefreshToken.isNullOrBlank()) {
      try {
        val response = apiService.logout(
          com.example.data.api.RefreshRequest(refresh_token = currentRefreshToken)
        )
        if (!response.success) {
          Log.w("AuthRepository", "Server did not confirm refresh-session revocation.")
        }
      } catch (error: Exception) {
        // Always clear local credentials, even when the device is offline.
        // The server-side refresh token will expire naturally if revocation cannot reach the API.
        Log.w("AuthRepository", "Remote logout could not reach the server; clearing local session.", error)
      }
    }
    SecureStorage.clearAll()
    context.getSharedPreferences("soultalk_secure_prefs", Context.MODE_PRIVATE)
      .edit().remove("is_logged_in").apply()
    clearLocalUserData()
  }
}
