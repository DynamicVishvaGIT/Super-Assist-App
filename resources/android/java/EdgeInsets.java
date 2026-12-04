package in.dynamicvishva.edgeinsets;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.view.View;
import android.view.Window;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.apache.cordova.CallbackContext;
import org.apache.cordova.CordovaPlugin;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * Android 15+ can draw the app behind the status and navigation bars
 * (Android 16 ignores the theme's edge-to-edge opt-out). This pads the root
 * content view by those bars and the keyboard, so no page needs its own fix.
 * When the system already fits the window, every inset arrives as zero.
 */
public class EdgeInsets extends CordovaPlugin {

    private final BarsBackground background = new BarsBackground();

    @Override
    protected void pluginInitialize() {
        if (Build.VERSION.SDK_INT < 35) {
            return;
        }
        cordova.getActivity().runOnUiThread(() -> {
            View content = cordova.getActivity().findViewById(android.R.id.content);
            content.setBackground(background);

            ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
                int barTypes = WindowInsetsCompat.Type.systemBars()
                        | WindowInsetsCompat.Type.displayCutout();
                int keyboardType = WindowInsetsCompat.Type.ime();
                Insets padding = insets.getInsets(barTypes | keyboardType);

                view.setPadding(padding.left, padding.top, padding.right, padding.bottom);
                background.setTopHeight(padding.top);
                background.setBottomHeight(padding.bottom);

                // Handled here: zero them so the WebView does not add the same space again
                return new WindowInsetsCompat.Builder(insets)
                        .setInsets(barTypes, Insets.NONE)
                        .setInsets(keyboardType, Insets.NONE)
                        .build();
            });
            ViewCompat.requestApplyInsets(content);
        });
    }

    @Override
    public boolean execute(String action, JSONArray args, CallbackContext callbackContext) throws JSONException {
        if ("setSystemBars".equals(action)) {
            setSystemBars(args.getString(0), args.getString(1), args.getBoolean(2), callbackContext);
            return true;
        }
        if (!"setStatusBarColor".equals(action)) {
            return false;
        }
        final int color;
        try {
            color = Color.parseColor(args.getString(0));
        } catch (IllegalArgumentException e) {
            callbackContext.error("Invalid color");
            return true;
        }
        cordova.getActivity().runOnUiThread(() -> {
            background.setTopColor(color);
            callbackContext.success();
        });
        return true;
    }

    /** Colours both system bars (used by the call screen) on old and new Android. */
    @SuppressWarnings("deprecation")
    private void setSystemBars(String top, String bottom, boolean darkIcons, CallbackContext callbackContext) {
        final int topColor;
        final int bottomColor;
        try {
            topColor = Color.parseColor(top);
            bottomColor = Color.parseColor(bottom);
        } catch (IllegalArgumentException e) {
            callbackContext.error("Invalid color");
            return;
        }
        cordova.getActivity().runOnUiThread(() -> {
            Window window = cordova.getActivity().getWindow();
            if (Build.VERSION.SDK_INT < 35) {
                window.setStatusBarColor(topColor);
                window.setNavigationBarColor(bottomColor);
            } else {
                background.setTopColor(topColor);
                background.setBottomColor(bottomColor);
            }
            if (Build.VERSION.SDK_INT >= 29) {
                // no grey veil over a dark 3-button navigation bar
                window.setNavigationBarContrastEnforced(darkIcons);
            }
            WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(window, window.getDecorView());
            controller.setAppearanceLightStatusBars(darkIcons);
            controller.setAppearanceLightNavigationBars(darkIcons);
            callbackContext.success();
        });
    }

    /** White behind the system bars, with changeable colours behind the status and navigation bars. */
    private static class BarsBackground extends Drawable {
        private final Paint paint = new Paint();
        private int topColor = Color.WHITE;
        private int topHeight = 0;
        private int bottomColor = Color.WHITE;
        private int bottomHeight = 0;

        void setTopColor(int color) {
            topColor = color;
            invalidateSelf();
        }

        void setTopHeight(int height) {
            topHeight = height;
            invalidateSelf();
        }

        void setBottomColor(int color) {
            bottomColor = color;
            invalidateSelf();
        }

        void setBottomHeight(int height) {
            bottomHeight = height;
            invalidateSelf();
        }

        @Override
        public void draw(Canvas canvas) {
            canvas.drawColor(Color.WHITE);
            paint.setColor(topColor);
            canvas.drawRect(0, 0, getBounds().width(), topHeight, paint);
            paint.setColor(bottomColor);
            canvas.drawRect(0, getBounds().height() - bottomHeight,
                    getBounds().width(), getBounds().height(), paint);
        }

        @Override
        public void setAlpha(int alpha) { }

        @Override
        public void setColorFilter(ColorFilter colorFilter) { }

        @Override
        public int getOpacity() {
            return PixelFormat.OPAQUE;
        }
    }
}
