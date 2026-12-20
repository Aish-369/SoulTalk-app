package com.example.security

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential

/**
 * Obtains a genuine Google ID token through Android Credential Manager.
 * The backend must still verify the token's signature, issuer and audience.
 */
object GoogleSignInHelper {
    suspend fun getIdToken(context: Context, serverClientId: String): String {
        require(serverClientId.isNotBlank() && !serverClientId.equals("NOT_CONFIGURED", ignoreCase = true)) {
            "Google sign-in is not configured for this Android build."
        }

        val googleIdOption = GetGoogleIdOption.Builder()
            .setServerClientId(serverClientId)
            .setFilterByAuthorizedAccounts(false)
            .setAutoSelectEnabled(false)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        val result = CredentialManager.create(context).getCredential(context, request)
        val credential = result.credential

        if (
            credential is CustomCredential &&
            credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
        ) {
            return GoogleIdTokenCredential.createFrom(credential.data).idToken
        }

        throw IllegalStateException("Google did not return a supported ID-token credential.")
    }
}
