using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

class Painel : Form {
    readonly string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MundoDaImpressora");
    readonly string app = AppDomain.CurrentDomain.BaseDirectory;
    Process server;
    readonly Label status = new Label { AutoSize = true, MaximumSize = new System.Drawing.Size(490, 0) };
    readonly CheckBox lan = new CheckBox { Text = "Permitir acesso do celular na rede local confiável", AutoSize = true };
    readonly Button open = new Button { Text = "Abrir sistema", AutoSize = true };
    readonly Button drive = new Button { Text = "Conectar conta do Google Drive", AutoSize = true };
    readonly Button restart = new Button { Text = "Reiniciar servidor", AutoSize = true };
    string config { get { return Path.Combine(home, "servidor.env"); } }
    string flag { get { return Path.Combine(home, "rede-local"); } }
    const string url = "http://127.0.0.1:4317";
    const string driveUrl = url + "/?setup=drive#connections";

    Painel(bool configureDrive) {
        Text = "Mundo da Impressora";
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new System.Drawing.Size(535,280);
        Directory.CreateDirectory(home);
        if (!File.Exists(config)) {
            byte[] bytes = new byte[32];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            File.WriteAllText(config, "# Ative a Google Drive API e use um cliente OAuth do tipo aplicativo da Web.\r\nGOOGLE_OAUTH_CLIENT_ID=\r\nGOOGLE_OAUTH_CLIENT_SECRET=\r\nGOOGLE_OAUTH_REDIRECT_URI=" + url + "/api/integrations/google/callback\r\nBANCADA_TOKEN_ENCRYPTION_KEY=" + Convert.ToBase64String(bytes) + "\r\n", new UTF8Encoding(false));
        }
        var flow = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(16), AutoScroll = true };
        Controls.Add(flow);
        flow.Controls.Add(status);
        flow.Controls.Add(open);
        flow.Controls.Add(drive);
        var settings = new Button { Text = "Configurar servidor", AutoSize = true };
        flow.Controls.Add(settings);
        flow.Controls.Add(lan);
        flow.Controls.Add(restart);
        flow.Controls.Add(new Label { Text = "Mantenha este painel aberto durante o uso e os backups. Pode minimizá-lo.", AutoSize = true, MaximumSize = new System.Drawing.Size(470,0) });
        open.Click += (s,e) => Process.Start(url);
        drive.Click += (s,e) => Process.Start(driveUrl);
        settings.Click += (s,e) => Process.Start("notepad.exe", "\"" + config + "\"");
        lan.Checked = File.Exists(flag);
        lan.CheckedChanged += (s,e) => {
            if (lan.Checked) File.WriteAllText(flag,""); else File.Delete(flag);
            status.Text = "Reinicie o servidor para aplicar a configuração de rede.";
        };
        restart.Click += (s,e) => { Stop(); Start(false); };
        Shown += (s,e) => Start(true, configureDrive);
        FormClosing += (s,e) => Stop();
    }
    void Start(bool launch, bool configureDrive = false) {
        open.Enabled = false;
        drive.Enabled = false;
        try {
            var info = new ProcessStartInfo(Path.Combine(app,"node.exe"), "--env-file=\"" + config + "\" server.mjs");
            info.WorkingDirectory = app;
            info.CreateNoWindow = true;
            info.UseShellExecute = false;
            info.EnvironmentVariables["BANCADA_LOCAL_SETUP"] = "1";
            info.EnvironmentVariables["PORT"] = "4317";
            info.EnvironmentVariables["BANCADA_DB"] = Path.Combine(home,"dados","bancada.sqlite");
            info.EnvironmentVariables["BANCADA_DEMO"] = "0";
            info.EnvironmentVariables["BANCADA_HOST"] = lan.Checked ? "0.0.0.0" : "127.0.0.1";
            server = Process.Start(info);
            var clock = Stopwatch.StartNew();
            while (clock.ElapsedMilliseconds < 10000 && !server.HasExited) {
                System.Threading.Thread.Sleep(200);
                try {
                    using (var wc = new WebClient()) wc.DownloadString(url + "/api/auth/status");
                    if (!server.WaitForExit(250)) break;
                } catch (WebException) { }
            }
            if (server.HasExited || clock.ElapsedMilliseconds >= 10000) throw new IOException("Confira se a porta 4317 está livre e se servidor.env é válido.");
            open.Enabled = true;
            drive.Enabled = true;
            status.Text = "Servidor em execução em " + url;
            if (lan.Checked) {
                var addresses = Dns.GetHostAddresses(Dns.GetHostName()).Where(ip => ip.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ip));
                status.Text += "\r\nEndereço no celular: " + string.Join(" ou ", addresses.Select(ip => "http://" + ip + ":4317"));
            }
            if (launch) Process.Start(configureDrive ? driveUrl : url);
        } catch (Exception e) { Stop(); status.Text = "Falha ao iniciar. " + e.Message; }
    }
    void Stop() {
        if (server != null) {
            if (!server.HasExited) { server.Kill(); server.WaitForExit(); }
            server.Dispose(); server = null;
        }
    }
    [STAThread] static void Main(string[] args) {
        bool configureDrive = args.Contains("--configurar-drive");
        bool first;
        using (var mutex = new System.Threading.Mutex(true, @"Local\MundoDaImpressoraPainel", out first)) {
            if (!first) { MessageBox.Show("O painel já está aberto."); return; }
            Application.EnableVisualStyles(); Application.Run(new Painel(configureDrive));
        }
    }
}
