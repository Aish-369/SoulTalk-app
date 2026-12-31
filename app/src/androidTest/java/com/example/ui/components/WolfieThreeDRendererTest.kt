package com.example.ui.components

import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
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
import java.util.concurrent.atomic.AtomicReference

/**
 * Verifies that the packaged Three.js modules and Wolfie scene initialize
 * through the same offline asset origin used by the production Compose host.
 *
 * Console and resource errors are retained so a WebView/WebGL failure is
 * actionable in CI rather than appearing as an unexplained timeout.
 */
@RunWith(AndroidJUnit4::class)
class WolfieThreeDRendererTest {
    @Test
    fun bundledThreeJsSceneInitializesInAndroidWebView() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val rendererReady = CountDownLatch(1)
        val diagnostic = AtomicReference("No renderer-ready callback received")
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
            view.webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(message: android.webkit.ConsoleMessage): Boolean {
                    if (message.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.ERROR) {
                        diagnostic.set(
                            "JavaScript console error at ${message.sourceId()}:${message.lineNumber()}: ${message.message()}"
                        )
                    }
                    return true
                }
            }
            view.webViewClient = object : WebViewClientCompat() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: android.webkit.WebResourceRequest
                ): android.webkit.WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun onReceivedError(
                    view: WebView,
                    request: android.webkit.WebResourceRequest,
                    error: android.webkit.WebResourceError
                ) {
                    if (request.isForMainFrame) {
                        diagnostic.set("Main document load failed: ${error.description}")
                    }
                }
            }
            view.addJavascriptInterface(object {
                @JavascriptInterface
                fun onReady() {
                    diagnostic.set("Renderer initialized successfully")
                    rendererReady.countDown()
                }
            }, "SoulTalkBridge")
            webView = view
            view.loadUrl("https://appassets.androidplatform.net/assets/wolfie/index.html")
        }

        try {
            assertTrue(
                "Bundled Three.js Wolfie scene did not initialize within 60 seconds. ${diagnostic.get()}",
                rendererReady.await(60, TimeUnit.SECONDS)
            )
        } finally {
            instrumentation.runOnMainSync {
                webView?.apply {
                    stopLoading()
                    removeJavascriptInterface("SoulTalkBridge")
                    webChromeClient = null
                    webViewClient = null
                    destroy()
                }
                webView = null
            }
        }
    }
}
