package io.github.nighttimeninja.app;

import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.BridgeActivity;

// Replaces the MainActivity that `npx cap add android` generates (see .github/workflows/release.yml).
public class MainActivity extends BridgeActivity {

    // Android 17 (API 37) blocks traffic to the home network unless the app holds this runtime permission,
    // and most Nighttime Ninja servers live on the LAN (http://192.168.x.x:8080). The WebView inherits it.
    private static final String LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK";

    private final ActivityResultLauncher<String> askLocalNetwork = registerForActivityResult(
        new ActivityResultContracts.RequestPermission(),
        granted -> {
            // The launcher may already have tried the saved server and failed; try again now that it's allowed.
            if (granted && bridge != null) bridge.getWebView().reload();
        }
    );

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        if (Build.VERSION.SDK_INT >= 37 && checkSelfPermission(LOCAL_NETWORK) != PackageManager.PERMISSION_GRANTED) {
            askLocalNetwork.launch(LOCAL_NETWORK);
        }
    }
}
