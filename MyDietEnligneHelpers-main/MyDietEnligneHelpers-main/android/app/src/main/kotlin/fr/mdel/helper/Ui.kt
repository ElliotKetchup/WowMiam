package fr.mdel.helper

import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/** App colours; the dark set follows the phone's dark mode. */
class Palette(
    val background: Int,
    val surface: Int,
    val primary: Int,
    val onPrimary: Int,
    val primarySoft: Int,
    val text: Int,
    val muted: Int,
    val outline: Int,
    val error: Int,
    val errorSoft: Int,
    val success: Int,
    val successSoft: Int,
    val dark: Boolean,
) {
    companion object {
        fun of(context: Context): Palette {
            val night = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
                Configuration.UI_MODE_NIGHT_YES
            return if (night) {
                Palette(
                    background = 0xFF111513.toInt(), surface = 0xFF1B201D.toInt(),
                    primary = 0xFF6FCF97.toInt(), onPrimary = 0xFF0B2A1A.toInt(), primarySoft = 0xFF22382B.toInt(),
                    text = 0xFFE7ECE9.toInt(), muted = 0xFF9AA59F.toInt(), outline = 0xFF333B36.toInt(),
                    error = 0xFFFF8A80.toInt(), errorSoft = 0xFF3B2220.toInt(),
                    success = 0xFF6FCF97.toInt(), successSoft = 0xFF1F3527.toInt(), dark = true,
                )
            } else {
                Palette(
                    background = 0xFFF4F6F2.toInt(), surface = Color.WHITE,
                    primary = 0xFF2E7D5B.toInt(), onPrimary = Color.WHITE, primarySoft = 0xFFE3F1EA.toInt(),
                    text = 0xFF1C1F1D.toInt(), muted = 0xFF66706A.toInt(), outline = 0xFFD9DED9.toInt(),
                    error = 0xFFB3261E.toInt(), errorSoft = 0xFFFBE9E7.toInt(),
                    success = 0xFF1E6B47.toInt(), successSoft = 0xFFE3F1EA.toInt(), dark = false,
                )
            }
        }
    }
}

/** Tiny view factory: rounded cards, buttons and inputs built from platform widgets only. */
class Ui(val context: Context, val p: Palette) {
    fun dp(value: Int): Int = (value * context.resources.displayMetrics.density).toInt()

    fun rounded(fill: Int, radiusDp: Int = 16, stroke: Int? = null): GradientDrawable =
        GradientDrawable().apply {
            cornerRadius = dp(radiusDp).toFloat()
            setColor(fill)
            if (stroke != null) setStroke(dp(1), stroke)
        }

    private fun ripple(content: Drawable, color: Int = p.primary) =
        RippleDrawable(ColorStateList.valueOf(Color.argb(48, Color.red(color), Color.green(color), Color.blue(color))), content, null)

    fun params(top: Int = 0, width: Int = LinearLayout.LayoutParams.MATCH_PARENT, weight: Float = 0f) =
        LinearLayout.LayoutParams(width, LinearLayout.LayoutParams.WRAP_CONTENT, weight).apply { topMargin = dp(top) }

    fun column(): LinearLayout = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

    fun row(): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }

    fun card(): LinearLayout = column().apply {
        background = rounded(p.surface, 20, if (p.dark) p.outline else null)
        setPadding(dp(18), dp(18), dp(18), dp(18))
        elevation = if (p.dark) 0f else dp(1).toFloat()
    }

    fun text(value: String = "", sizeSp: Float = 15f, color: Int = p.text, bold: Boolean = false) =
        TextView(context).apply {
            text = value
            setTextColor(color)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
            if (bold) typeface = Typeface.DEFAULT_BOLD
            setLineSpacing(0f, 1.15f)
        }

    /** Small uppercase section header, e.g. "1 · RECETTE". */
    fun section(value: String) = text(value.uppercase(), 12f, p.primary, bold = true).apply {
        letterSpacing = 0.08f
    }

    private fun baseButton(label: String, onClick: () -> Unit) = Button(context).apply {
        text = label
        isAllCaps = false
        stateListAnimator = null
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        typeface = Typeface.DEFAULT_BOLD
        minHeight = dp(50)
        setPadding(dp(16), 0, dp(16), 0)
        setOnClickListener { onClick() }
    }

    private fun states(enabled: Int, disabled: Int) = ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_enabled), intArrayOf()), intArrayOf(enabled, disabled),
    )

    fun primaryButton(label: String, onClick: () -> Unit) = baseButton(label, onClick).apply {
        val fill = GradientDrawable().apply {
            cornerRadius = dp(14).toFloat()
            color = states(p.primary, p.outline)
        }
        background = ripple(fill, p.onPrimary)
        setTextColor(states(p.onPrimary, p.muted))
    }

    fun secondaryButton(label: String, onClick: () -> Unit) = baseButton(label, onClick).apply {
        background = ripple(rounded(p.primarySoft, 14))
        setTextColor(states(p.primary, p.muted))
    }

    /** Text-only button for small actions (Coller, Effacer, ✕). */
    fun linkButton(label: String, onClick: () -> Unit) = baseButton(label, onClick).apply {
        background = ripple(rounded(Color.TRANSPARENT, 12))
        setTextColor(p.primary)
        minHeight = dp(40)
        minimumHeight = dp(40)
        minWidth = 0
        minimumWidth = 0
        setPadding(dp(12), 0, dp(12), 0)
    }

    fun input(hint: String, password: Boolean = false, email: Boolean = false, lines: Int = 1) =
        EditText(context).apply {
            this.hint = hint
            setHintTextColor(p.muted)
            setTextColor(p.text)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            background = rounded(if (p.dark) p.background else 0xFFFAFBF9.toInt(), 14, p.outline)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            if (lines > 1) {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                    InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                minLines = lines
                gravity = Gravity.TOP or Gravity.START
            } else {
                isSingleLine = true // before inputType: setSingleLine would undo password masking
                inputType = InputType.TYPE_CLASS_TEXT or when {
                    password -> InputType.TYPE_TEXT_VARIATION_PASSWORD
                    email -> InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                    else -> 0
                }
                typeface = Typeface.DEFAULT // password inputs default to monospace
            }
        }

    fun chip(value: String) = text(value, 13f, p.primary, bold = true).apply {
        background = rounded(p.primarySoft, 999)
        setPadding(dp(12), dp(6), dp(12), dp(6))
    }

    /** Round badge with a step number. */
    fun badge(number: Int) = text(number.toString(), 13f, p.onPrimary, bold = true).apply {
        gravity = Gravity.CENTER
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(p.primary) }
    }

    fun spacer(heightDp: Int) = View(context).apply {
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(heightDp))
    }
}
