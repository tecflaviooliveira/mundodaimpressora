using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

class Instalar {
    static void Extract(string dest) {
        Directory.CreateDirectory(dest);
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("aplicativo.zip"))
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
            foreach (var entry in zip.Entries) {
                string target = Path.GetFullPath(Path.Combine(dest, entry.FullName));
                if (!target.StartsWith(Path.GetFullPath(dest) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException("Caminho de pacote inválido.");
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                if (entry.Name.Length > 0) entry.ExtractToFile(target);
            }
        }
    }
    [STAThread] static int Main(string[] args) {
        try {
            if (args.Length == 2 && args[0] == "--extrair") { Extract(Path.GetFullPath(args[1])); return 0; }
            if (MessageBox.Show("Instalar o sistema neste computador? Após a cópia dos arquivos, o navegador abrirá a etapa para escolher a conta do Google Drive dos backups.", "Assistência Técnica", MessageBoxButtons.OKCancel) != DialogResult.OK) return 0;
            string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MundoDaImpressora", "aplicativo", Guid.NewGuid().ToString("N"));
            Extract(dir);
            string exe = Path.Combine(dir, "MundoDaImpressora.exe");
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic link = shell.CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Mundo da Impressora.lnk"));
            link.TargetPath = exe;
            link.WorkingDirectory = dir;
            link.Save();
            Process.Start(exe, "--configurar-drive");
            return 0;
        } catch(Exception e) {
            if (args.Length == 0) MessageBox.Show(e.Message, "Falha ao instalar");
            return 1;
        }
    }
}
