package cn.juniexd.nexttodo.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import cn.juniexd.nexttodo.Palette
import cn.juniexd.nexttodo.widget.Widget

/** The palette in use, for colours Material 3 has no role for. */
val LocalPalette = staticCompositionLocalOf { Palette.light }

/** The app's colours in Material 3's roles, of its theme and theme colour as it last handed them to the
 * widgets, light or dark as the system is, the native parts can't read whether the app is; `dark` on a dark
 * screen. Its text in the system's serif font, should the theme's be a serif one. */
@Composable
fun NextTodoTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val context = LocalContext.current
    val palettes = remember(context) { Widget.palettes(context) }
    val p = palettes.onto(!dark)
    val colors = if (dark) {
        darkColorScheme(
            primary = p.primary, onPrimary = p.onPrimary, secondaryContainer = p.secondaryContainer, onSecondaryContainer = p.onSecondaryContainer,
            surface = p.surface, onSurface = p.onSurface, onSurfaceVariant = p.onSurfaceVariant, surfaceContainer = p.surfaceContainer,
            surfaceContainerHigh = p.surfaceHigh, outline = p.outline, error = p.error,
        )
    } else {
        lightColorScheme(
            primary = p.primary, onPrimary = p.onPrimary, secondaryContainer = p.secondaryContainer, onSecondaryContainer = p.onSecondaryContainer,
            surface = p.surface, onSurface = p.onSurface, onSurfaceVariant = p.onSurfaceVariant, surfaceContainer = p.surfaceContainer,
            surfaceContainerHigh = p.surfaceHigh, outline = p.outline, error = p.error,
        )
    }
    val type = Typography()
    val typography = if (!palettes.serif) type else type.run {
        fun TextStyle.serif() = copy(fontFamily = FontFamily.Serif)
        copy(
            displayLarge = displayLarge.serif(), displayMedium = displayMedium.serif(), displaySmall = displaySmall.serif(),
            headlineLarge = headlineLarge.serif(), headlineMedium = headlineMedium.serif(), headlineSmall = headlineSmall.serif(),
            titleLarge = titleLarge.serif(), titleMedium = titleMedium.serif(), titleSmall = titleSmall.serif(),
            bodyLarge = bodyLarge.serif(), bodyMedium = bodyMedium.serif(), bodySmall = bodySmall.serif(),
            labelLarge = labelLarge.serif(), labelMedium = labelMedium.serif(), labelSmall = labelSmall.serif(),
        )
    }
    CompositionLocalProvider(LocalPalette provides p) { MaterialTheme(colorScheme = colors, typography = typography, content = content) }
}
