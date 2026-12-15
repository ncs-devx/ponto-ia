using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class PontoIAHost : Form
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetDllDirectory(string path);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);

    private readonly string[] arguments;
    private readonly Label loading;
    private WebView2 view;
    private Process backend;
    private Uri desktopPage;
    private string origin;
    private string dataDirectory;

    [STAThread]
    private static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new PontoIAHost(args));
    }

    private PontoIAHost(string[] args)
    {
        arguments = args;
        Text = "Ponto IA · Terminal";
        StartPosition = FormStartPosition.CenterScreen;
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(area.Width, 1480), Math.Min(area.Height, 920));
        MinimumSize = new Size(Math.Min(area.Width, 800), Math.Min(area.Height, 540));
        BackColor = Color.FromArgb(16, 21, 17);
        loading = new Label
        {
            Text = "Abrindo o Ponto IA…",
            ForeColor = Color.FromArgb(230, 241, 228),
            TextAlign = ContentAlignment.MiddleCenter,
            Dock = DockStyle.Fill,
            Font = new Font("Segoe UI", 12)
        };
        Controls.Add(loading);
        Shown += OpenWorkspace;
    }

    protected override void OnHandleCreated(EventArgs args)
    {
        base.OnHandleCreated(args);
        int enable = 1;
        DwmSetWindowAttribute(Handle, 20, ref enable, sizeof(int));
    }

    private async void OpenWorkspace(object sender, EventArgs args)
    {
        try
        {
            string portable = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "dados");
            dataDirectory = Environment.GetEnvironmentVariable("PONTO_IA_DATA_DIR") ??
                (Directory.Exists(portable) ? portable :
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PontoIA"));
            string architecture = Environment.GetEnvironmentVariable("PROCESSOR_ARCHITECTURE") ?? "x86";
            string loader = architecture.Equals("ARM64", StringComparison.OrdinalIgnoreCase) ? "arm64" :
                Environment.Is64BitProcess ? "x64" : "x86";
            if (!SetDllDirectory(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "desktop", loader)))
                throw new InvalidOperationException("A pasta do WebView2 não está acessível.");
            CoreWebView2Environment.GetAvailableBrowserVersionString();

            desktopPage = arguments.Length == 1 ? LocalDesktopUri(arguments[0]) : await StartBackend();
            origin = desktopPage.GetLeftPart(UriPartial.Authority);
            Diagnostic("Servidor local disponível.");
            var createEnvironment = CoreWebView2Environment.CreateAsync(null, Path.Combine(dataDirectory, "WebView2"));
            await WaitForWebView(createEnvironment);
            var environment = await createEnvironment;
            if (IsDisposed || Disposing) return;
            view = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(16, 21, 17),
            };
            Controls.Add(view);
            loading.BringToFront();
            await WaitForWebView(view.EnsureCoreWebView2Async(environment));
            if (IsDisposed || Disposing) return;
            Diagnostic("WebView2 inicializado.");

            var core = view.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.NavigationStarting += OnNavigationStarting;
            core.NewWindowRequested += OnNewWindowRequested;
            core.NavigationCompleted += (ignored, navigation) =>
            {
                if (!navigation.IsSuccess && loading.Visible)
                {
                    Diagnostic("Falha de navegação: " + navigation.WebErrorStatus);
                    loading.Text = "A janela perdeu a conexão com o Ponto IA. Feche e abra o aplicativo novamente.";
                    return;
                }
                if (navigation.IsSuccess)
                {
                    Diagnostic("Interface carregada.");
                    view.Visible = true;
                    view.BringToFront();
                    loading.Visible = false;
                }
            };
            core.Navigate(desktopPage.AbsoluteUri);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Diagnostic("WebView2 Runtime indisponível.");
            if (IsDisposed || Disposing) return;
            var choice = MessageBox.Show(this, "Esta janela precisa do Microsoft Edge WebView2 Runtime. Abrir a página oficial de instalação?",
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (choice == DialogResult.Yes) OpenExternal(new Uri("https://developer.microsoft.com/microsoft-edge/webview2/"));
            Close();
        }
        catch (Exception error)
        {
            Diagnostic(error.GetType().Name + " (0x" + error.HResult.ToString("X8") + "): " + error.Message);
            if (IsDisposed || Disposing) return;
            MessageBox.Show(this, error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private static async Task WaitForWebView(Task operation)
    {
        if (await Task.WhenAny(operation, Task.Delay(23000)) != operation)
            throw new TimeoutException("O WebView2 demorou para abrir. Feche e abra o Ponto IA novamente.");
        await operation;
    }

    private static void Diagnostic(string message)
    {
        string path = Environment.GetEnvironmentVariable("PONTO_IA_DESKTOP_LOG");
        if (string.IsNullOrEmpty(path)) return;
        try { File.AppendAllText(path, message + Environment.NewLine); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private async Task<Uri> StartBackend()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string launcher = Path.Combine(root, "Abrir Ponto IA.cmd");
        string cmd = Path.Combine(Environment.SystemDirectory, "cmd.exe");
        var ready = new TaskCompletionSource<Uri>();
        backend = new Process()
        {
            StartInfo = new ProcessStartInfo()
            {
                FileName = cmd,
                Arguments = "/d /s /c \"\"" + launcher + "\" --servidor\"",
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            },
        };
        backend.StartInfo.EnvironmentVariables["PONTO_IA_DATA_DIR"] = dataDirectory;
        if (dataDirectory == Path.Combine(root, "dados") &&
            string.IsNullOrEmpty(backend.StartInfo.EnvironmentVariables["PONTO_IA_SHELL_DIR"]))
            backend.StartInfo.EnvironmentVariables["PONTO_IA_SHELL_DIR"] = dataDirectory;
        string lastMessage = "";
        backend.OutputDataReceived += (sender, line) =>
        {
            const string prefix = "PONTO_IA_URL=";
            if (line.Data == null)
            {
                ready.TrySetException(new InvalidOperationException(
                    string.IsNullOrWhiteSpace(lastMessage) ? "O servidor local não iniciou." : lastMessage));
            }
            else if (line.Data.StartsWith(prefix, StringComparison.Ordinal))
            {
                try { ready.TrySetResult(LocalDesktopUri(line.Data.Substring(prefix.Length))); }
                catch (Exception error) { ready.TrySetException(error); }
            }
            else if (!string.IsNullOrWhiteSpace(line.Data)) lastMessage = line.Data.Trim();
        };
        backend.ErrorDataReceived += (sender, line) =>
        {
            if (!string.IsNullOrWhiteSpace(line.Data)) lastMessage = line.Data.Trim();
        };
        backend.Start();
        backend.BeginOutputReadLine();
        backend.BeginErrorReadLine();
        if (await Task.WhenAny(ready.Task, Task.Delay(20000)) != ready.Task)
            throw new TimeoutException("O Ponto IA demorou para iniciar. Reabra o aplicativo.");
        return await ready.Task;
    }

    private static Uri LocalDesktopUri(string value)
    {
        Uri uri;
        if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || uri.Scheme != "http" ||
            uri.Host != "127.0.0.1" || uri.IsDefaultPort || !string.IsNullOrEmpty(uri.UserInfo))
            throw new InvalidOperationException("Endereço local do Ponto IA inválido.");
        Guid currentChat;
        string fragment = Guid.TryParse(uri.Fragment.TrimStart('#'), out currentChat) ? "#" + currentChat.ToString() : "";
        return new Uri(uri.GetLeftPart(UriPartial.Authority) + "/desktop" + fragment);
    }

    private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs navigation)
    {
        Uri uri;
        if (!Uri.TryCreate(navigation.Uri, UriKind.Absolute, out uri))
        {
            navigation.Cancel = true;
            return;
        }
        if (uri.GetLeftPart(UriPartial.Authority) == origin && uri.AbsolutePath == "/desktop") return;
        navigation.Cancel = true;
        if (navigation.IsUserInitiated && uri.GetLeftPart(UriPartial.Authority) != origin) OpenExternal(uri);
    }

    private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs window)
    {
        window.Handled = true;
        Uri destination;
        if (window.IsUserInitiated && Uri.TryCreate(window.Uri, UriKind.Absolute, out destination) &&
            destination.GetLeftPart(UriPartial.Authority) != origin) OpenExternal(destination);
    }

    private void OpenExternal(Uri uri)
    {
        if (uri.Scheme != "https" && uri.Scheme != "http") return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch { MessageBox.Show(this, "Não foi possível abrir o link no navegador padrão.", Text); }
    }

    protected override void OnFormClosed(FormClosedEventArgs args)
    {
        if (view != null) view.Dispose();
        if (backend != null)
        {
            try { backend.StandardInput.Close(); } catch (InvalidOperationException) { }
            backend.Dispose();
        }
        base.OnFormClosed(args);
    }
}
