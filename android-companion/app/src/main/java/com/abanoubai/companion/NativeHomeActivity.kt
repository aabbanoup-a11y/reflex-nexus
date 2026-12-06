package com.abanoubai.companion

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.ui.graphics.Color

class NativeHomeActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = android.graphics.Color.rgb(13, 13, 16)
        window.navigationBarColor = android.graphics.Color.rgb(13, 13, 16)
        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    primary = Color(0xFFD6A84C),
                    onPrimary = Color(0xFF0D0D10),
                    background = Color(0xFF0D0D10),
                    surface = Color(0xFF17171C),
                    onSurface = Color(0xFFF5F1E8),
                    secondary = Color(0xFFF7DEA0),
                    outline = Color(0xFF34312A)
                )
            ) {
                NativeWorkspaceScreen()
            }
        }
    }
}
