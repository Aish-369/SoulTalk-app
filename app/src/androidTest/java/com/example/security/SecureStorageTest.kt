package com.example.security

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SecureStorageTest {
    @Test
    fun sessionCredentialsAreStoredAndClearedThroughEncryptedStorage() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        SecureStorage.initialize(context)
        SecureStorage.clearAll()

        SecureStorage.setAccessToken("access-test-token")
        SecureStorage.setRefreshToken("refresh-test-token")
        SecureStorage.setUserId("42")

        assertEquals("access-test-token", SecureStorage.getAccessToken())
        assertEquals("refresh-test-token", SecureStorage.getRefreshToken())
        assertEquals("42", SecureStorage.getUserId())
        assertTrue(SecureStorage.isAuthenticated())

        SecureStorage.clearAll()

        assertEquals(null, SecureStorage.getAccessToken())
        assertEquals(null, SecureStorage.getRefreshToken())
        assertEquals(null, SecureStorage.getUserId())
        assertFalse(SecureStorage.isAuthenticated())
    }
}
