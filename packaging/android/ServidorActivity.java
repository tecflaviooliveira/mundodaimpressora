package br.com.mundodaimpressora.bancada;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.inputmethod.EditorInfo;
import android.widget.*;
import java.net.URI;

public class ServidorActivity extends Activity {
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        int pad = (int)(24 * getResources().getDisplayMetrics().density);
        panel.setPadding(pad, pad, pad, pad);
        TextView label = new TextView(this);
        label.setText("Endereço do servidor da assistência");
        panel.addView(label);
        EditText address = new EditText(this);
        address.setSingleLine(true);
        address.setInputType(17);
        address.setHint("http://192.168.1.10:4317");
        address.setText(getPreferences(0).getString("server", ""));
        panel.addView(address);
        TextView hint = new TextView(this);
        hint.setText("Use o endereço exibido no painel do Windows, na mesma rede Wi-Fi, ou o endereço HTTPS da sua instalação.");
        panel.addView(hint);
        Button open = new Button(this);
        open.setText("Abrir sistema");
        panel.addView(open);
        open.setOnClickListener(v -> {
            try {
                URI uri = new URI(address.getText().toString().trim());
                String host = uri.getHost();
                boolean privateIp = host != null && host.matches("(10\\..+|192\\.168\\..+|172\\.(1[6-9]|2[0-9]|3[01])\\..+)") && android.util.Patterns.IP_ADDRESS.matcher(host).matches();
                if (host == null || uri.getUserInfo() != null || !("https".equalsIgnoreCase(uri.getScheme()) || ("http".equalsIgnoreCase(uri.getScheme()) && privateIp)))
                    throw new IllegalArgumentException();
                String url = uri.resolve("/").toASCIIString();
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                getPreferences(0).edit().putString("server", url).apply();
            } catch (ActivityNotFoundException e) {
                address.setError("Instale um navegador para abrir o sistema.");
            } catch (Exception e) {
                address.setError("Informe um endereço HTTPS ou um IP privado com http://.");
            }
        });
        address.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_DONE) return false;
            open.performClick();
            return true;
        });
        setContentView(panel);
    }
}
