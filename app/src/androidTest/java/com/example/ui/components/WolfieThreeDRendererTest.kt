package com.example.ui.components

import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Verifies that the packaged Three.js modules and Wolfie scene initialize
 * through the same offline asset origin used by the production Compose host.
 */
@RunWith(AndroidJUnit4::class)
class WolfieThreeDRendererTest {
    @Test
    fun bundledThreeJsSceneInitializesInAndroidWebView() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val rendererReady = CountDownLatch(1)
        var webView: WebView? = null

        instrumentation.runOnMainSync {
            val assetLoader = WebViewAssetLoader.Builder()
                .addPathHandler(
                    "/assets/",
                    WebViewAssetLoader.AssetsPathHandler(context)
                )
                .build()

            val view = WebView(context)
            view.settings.apply {
                javaScriptEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
            view.webViewClient = object : WebViewClientCompat() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: android.webkit.WebResourceRequest
                ): android.webkit.WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }
            }
            view.addJavascriptInterface(object {
                @JavascriptInterface
                fun onReady() {
                    rendererReady.countDown()
                }
            }, "SoulTalkBridge")
            webView = view
            view.loadUrl("https://appassets.androidplatform.net/assets/wolfie/index.html")
        }

        try {
            assertTrue(
                "Bundled Three.js Wolfie scene did not initialize in 30 seconds",
                rendererReady.await(30, TimeUnit.SECONDS)
            )
        } finally {
            instrumentation.runOnMainSync {
                webView?.apply {
                    stopLoading()
                    removeJavascriptInterface("SoulTalkBridge")
                    destroy()
                }
                webView = null
            }
        }
    }
}
