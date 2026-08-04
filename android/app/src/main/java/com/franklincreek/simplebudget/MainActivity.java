package com.franklincreek.simplebudget;

import android.os.Bundle;
import android.view.ViewGroup;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // Android 15+ (targetSdk 35+) enforces edge-to-edge rendering — the
    // WebView draws under the status/nav bars regardless of app config, and
    // CSS env(safe-area-inset-*) isn't reliably reported by this WebView
    // engine. WebView.setPadding() also isn't reliably honored by the
    // Chromium compositor, so inset the WebView by adjusting its
    // LayoutParams margins instead — the parent CoordinatorLayout is
    // guaranteed to respect those during layout.
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        ViewCompat.setOnApplyWindowInsetsListener(bridge.getWebView(), (view, insets) -> {
            Insets systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
            params.topMargin = systemBars.top;
            params.bottomMargin = systemBars.bottom;
            params.leftMargin = systemBars.left;
            params.rightMargin = systemBars.right;
            view.setLayoutParams(params);
            return WindowInsetsCompat.CONSUMED;
        });
    }
}
