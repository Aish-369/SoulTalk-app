package com.example.ui.components

import android.annotation.SuppressLint
import android.graphics.Color as AndroidColor
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat

/**
 * Offline-capable Three.js renderer hosted in a restricted Android WebView.
 *
 * All JavaScript and Three.js modules are packaged under app assets and served
 * through WebViewAssetLoader, giving ES modules a stable HTTPS origin without
 * granting broad file-URL access. The Compose character remains the fallback.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WolfieThreeDCharacter(
    emotion: WolfieEmotion = WolfieEmotion.LISTENING,
    size: WolfieSize = WolfieSize.MEDIUM,
    isSpeaking: Boolean = false,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var rendererReady by remember { mutableStateOf(false) }
    val webViewRef = remember { mutableStateOf<WebView?>(null) }
    val assetLoader = remember(context) {
        WebViewAssetLoader.Builder()
            .addPathHandler(
                "/assets/",
                WebViewAssetLoader.AssetsPathHandler(context)
            )
            .build()
    }

    val stateName = if (isSpeaking) {
        "speaking"
    } else {
        when (emotion) {
            WolfieEmotion.LISTENING -> "listening"
            WolfieEmotion.THINKING -> "thinking"
            WolfieEmotion.HAPPY -> "happy"
            WolfieEmotion.CELEBRATING -> "celebrating"
            WolfieEmotion.MEDITATING -> "meditating"
            WolfieEmotion.SLEEPING -> "sleeping"
            WolfieEmotion.TYPING -> "typing"
            WolfieEmotion.SUPPORTIVE -> "supportive"
        }
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> webViewRef.value?.onResume()
                Lifecycle.Event.ON_PAUSE -> webViewRef.value?.onPause()
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            webViewRef.value?.onPause()
        }
    }

    Box(modifier = modifier, contentAlignment = Alignment.Center) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = {
                val view = WebView(context)
                view.setBackgroundColor(AndroidColor.TRANSPARENT)
                view.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = false
                    allowFileAccess = false
                    allowContentAccess = false
                    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    javaScriptCanOpenWindowsAutomatically = false
                    setSupportMultipleWindows(false)
                }
                view.webViewClient = object : WebViewClientCompat() {
                    override fun shouldOverrideUrlLoading(
                        view: WebView,
                        request: android.webkit.WebResourceRequest
                    ): Boolean {
                        return request.url.host != "appassets.androidplatform.net"
                    }

                    override fun shouldInterceptRequest(
                        view: WebView,
                        request: android.webkit.WebResourceRequest
                    ): android.webkit.WebResourceResponse? {
                        return assetLoader.shouldInterceptRequest(request.url)
                    }

                    override fun onRenderProcessGone(
                        view: WebView,
                        detail: android.webkit.RenderProcessGoneDetail
                    ): Boolean {
                        view.post { if (webViewRef.value === view) rendererReady = false }
                        return true
                    }
                }

                view.addJavascriptInterface(object {
                    @JavascriptInterface
                    fun onReady() {
                        view.post { if (webViewRef.value === view) rendererReady = true }
                    }
                }, "SoulTalkBridge")

                webViewRef.value = view
                view.loadUrl("https://appassets.androidplatform.net/assets/wolfie/index.html")
                view
            },
            update = { view ->
                view.evaluateJavascript(
                    "window.setWolfieState && window.setWolfieState('$stateName')",
                    null
                )
            },
            onRelease = { view ->
                if (webViewRef.value === view) {
                    webViewRef.value = null
                }
                rendererReady = false
                view.removeJavascriptInterface("SoulTalkBridge")
                view.stopLoading()
                view.loadUrl("about:blank")
                view.destroy()
            }
        )

        if (!rendererReady) {
            WolfieCharacter(
                emotion = emotion,
                size = size,
                modifier = Modifier.fillMaxSize()
            )
        }
    }
}
