package com.example.ui.components

import android.annotation.SuppressLint
import android.graphics.Color as AndroidColor
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView

/**
 * Three.js-powered 3D Wolfie renderer for the Android app.
 *
 * The existing Compose character remains visible until the WebGL scene reports
 * that it has initialized successfully, which also provides an offline fallback.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WolfieThreeDCharacter(
    emotion: WolfieEmotion = WolfieEmotion.LISTENING,
    size: WolfieSize = WolfieSize.MEDIUM,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    var rendererReady by remember { mutableStateOf(false) }
    val stateName = when (emotion) {
        WolfieEmotion.LISTENING -> "listening"
        WolfieEmotion.THINKING -> "thinking"
        WolfieEmotion.HAPPY -> "happy"
        WolfieEmotion.CELEBRATING -> "celebrating"
        WolfieEmotion.MEDITATING -> "meditating"
        WolfieEmotion.SLEEPING -> "sleeping"
        WolfieEmotion.TYPING -> "typing"
        WolfieEmotion.SUPPORTIVE -> "supportive"
    }

    Box(modifier = modifier, contentAlignment = Alignment.Center) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = {
                WebView(context).apply {
                    setBackgroundColor(AndroidColor.TRANSPARENT)
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = false
                    settings.allowFileAccess = true
                    settings.allowContentAccess = false
                    settings.allowFileAccessFromFileURLs = false
                    settings.allowUniversalAccessFromFileURLs = false
                    settings.javaScriptCanOpenWindowsAutomatically = false
                    webChromeClient = WebChromeClient()
                    webViewClient = WebViewClient()
                    addJavascriptInterface(object {
                        @JavascriptInterface
                        fun onReady() {
                            post { rendererReady = true }
                        }
                    }, "SoulTalkBridge")
                    loadUrl("file:///android_asset/wolfie/index.html")
                }
            },
            update = { webView ->
                webView.evaluateJavascript(
                    "window.setWolfieState && window.setWolfieState('$stateName')",
                    null
                )
            },
            onRelease = { webView ->
                webView.stopLoading()
                webView.removeJavascriptInterface("SoulTalkBridge")
                webView.destroy()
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
