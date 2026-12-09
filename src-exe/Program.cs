using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.NetworkInformation;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace LEDCalculator
{
    static class Program
    {
        private static HttpListener _listener;
        private static Thread _serverThread;
        private static NotifyIcon _trayIcon;
        private static string _appDir;
        private static int _port;
        private static Mutex _appMutex;
        private static readonly object _ledgerLock = new object();
        private const string LedgerApiPath = "/api/stock-ledger";
        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".htm", "text/html; charset=utf-8" },
            { ".js", "application/javascript; charset=utf-8" },
            { ".mjs", "application/javascript; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" },
            { ".json", "application/json" },
            { ".webmanifest", "application/manifest+json" },
            { ".svg", "image/svg+xml" },
            { ".png", "image/png" },
            { ".jpg", "image/jpeg" },
            { ".jpeg", "image/jpeg" },
            { ".ico", "image/x-icon" },
            { ".woff2", "font/woff2" },
            { ".woff", "font/woff" },
            { ".ttf", "font/ttf" }
        };

        private static void Log(string msg)
        {
            try
            {
                string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                string logDir = Path.Combine(localAppData, "LED_Calculator_App");
                Directory.CreateDirectory(logDir);
                File.AppendAllText(Path.Combine(logDir, "app_debug.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + msg + Environment.NewLine);
            }
            catch { }
        }

        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            Log("=== Starting LED Calculator application ===");

            // Terminate any previous or stale LED_Calculator process, whatever the
            // file was named (LED_Calculator.exe, LED_Calculator_Revised.exe,
            // LED_Calculator_REVISED_FIXED.exe, ...). Old copies used to keep the
            // global mutex alive, so a newly built EXE would silently refuse to
            // start and the user kept seeing the previous version.
            Process currentProc = Process.GetCurrentProcess();
            try
            {
                foreach (Process p in Process.GetProcesses())
                {
                    if (p.Id == currentProc.Id) continue;
                    bool ours;
                    try
                    {
                        ours = p.ProcessName.StartsWith("LED_Calculator", StringComparison.OrdinalIgnoreCase);
                    }
                    catch { ours = false; }
                    if (!ours)
                    {
                        try
                        {
                            string path = p.MainModule != null ? p.MainModule.FileName : null;
                            ours = path != null &&
                                Path.GetFileName(path).StartsWith("LED_Calculator", StringComparison.OrdinalIgnoreCase);
                        }
                        catch { }
                    }
                    if (!ours) continue;
                    try
                    {
                        p.Kill();
                        p.WaitForExit(2000);
                        Log("Terminated older LED Calculator instance PID=" + p.Id + " (" + p.ProcessName + ")");
                    }
                    catch { }
                }
            }
            catch { }
            Thread.Sleep(300);

            bool createdNew;
            _appMutex = new Mutex(true, "Global\\LED_Calculator_Offline_App_Mutex_v3", out createdNew);
            bool ownsMutex = createdNew;
            if (!ownsMutex)
            {
                // The old owner may have just been killed and not released yet.
                try { ownsMutex = _appMutex.WaitOne(4000); }
                catch (AbandonedMutexException) { ownsMutex = true; }
                catch { ownsMutex = false; }
                Log(ownsMutex
                    ? "Took over the previous instance mutex after shutdown."
                    : "App mutex is still held by another process.");
            }

            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            _appDir = Path.Combine(localAppData, "LED_Calculator_App");
            string portFilePath = Path.Combine(_appDir, "active_port.txt");

            if (!ownsMutex)
            {
                // Only reuse an existing instance when it is actually serving.
                try
                {
                    if (File.Exists(portFilePath))
                    {
                        string portStr = File.ReadAllText(portFilePath).Trim();
                        int activePort;
                        if (int.TryParse(portStr, out activePort) && IsServerAlive(activePort))
                        {
                            Log("Re-opening existing instance at port " + activePort);
                            LaunchBrowser(activePort);
                            return;
                        }
                    }
                }
                catch (Exception ex)
                {
                    Log("Error opening existing instance: " + ex.Message);
                }

                MessageBox.Show(
                    "An older LED Calculator is still holding the application lock.\n\n" +
                    "Close it from the system tray (right-click → Exit), or end LED_Calculator* in Task Manager, then start this EXE again.",
                    "LED Calculator", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            try
            {
                Log("1. Extracting embedded web assets...");
                ExtractEmbeddedAssets();
                Log("2. Assets ready in " + _appDir);

                // Find free port and start server
                _port = FindFreePort(8080, 8999);
                Log("3. Starting server with candidate port " + _port);
                StartServer();
                Log("4. Server started successfully on port " + _port);

                Directory.CreateDirectory(_appDir);
                File.WriteAllText(portFilePath, _port.ToString());

                // Setup system tray icon
                SetupTrayIcon();
                Log("5. System tray icon configured");

                // Launch window
                LaunchBrowser(_port);
                Log("6. Browser window opened for port " + _port);

                // Run message loop
                Log("7. Entering Application.Run() message loop");
                Application.Run();
                Log("8. Exited Application.Run()");
            }
            catch (Exception ex)
            {
                Log("FATAL ERROR in Main: " + ex.ToString());
                MessageBox.Show("Failed to launch LED Calculator:\n" + ex.Message,
                    "Startup Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally
            {
                Log("9. Executing finally cleanup");
                StopServer();
                try { if (File.Exists(portFilePath)) File.Delete(portFilePath); } catch { }
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                }
                if (_appMutex != null)
                {
                    _appMutex.ReleaseMutex();
                    _appMutex.Dispose();
                }
                Log("10. Cleanup complete, process ending");
            }
        }

        private static void ExtractEmbeddedAssets()
        {
            string markerFile = Path.Combine(_appDir, ".extracted_marker");
            Assembly asm = Assembly.GetExecutingAssembly();
            string asmTime = File.GetLastWriteTime(asm.Location).Ticks.ToString();

            if (Directory.Exists(_appDir) && File.Exists(markerFile))
            {
                try
                {
                    string savedMarker = File.ReadAllText(markerFile).Trim();
                    if (savedMarker == asmTime && File.Exists(Path.Combine(_appDir, "index.html")))
                    {
                        return; // Already up to date!
                    }
                }
                catch { }
            }

            // Clean old extracted assets if marker doesn't match to avoid stale cached chunks
            try
            {
                if (Directory.Exists(_appDir))
                {
                    Directory.Delete(_appDir, true);
                }
            }
            catch { }

            // Extract from embedded dist.zip
            using (Stream zipStream = asm.GetManifestResourceStream("dist.zip"))
            {
                if (zipStream != null)
                {
                    Directory.CreateDirectory(_appDir);
                    using (ZipArchive archive = new ZipArchive(zipStream, ZipArchiveMode.Read))
                    {
                        foreach (ZipArchiveEntry entry in archive.Entries)
                        {
                            string targetPath = Path.Combine(_appDir, entry.FullName);
                            if (string.IsNullOrEmpty(entry.Name))
                            {
                                Directory.CreateDirectory(targetPath);
                            }
                            else
                            {
                                Directory.CreateDirectory(Path.GetDirectoryName(targetPath));
                                entry.ExtractToFile(targetPath, true);
                            }
                        }
                    }
                    try { File.WriteAllText(markerFile, asmTime); } catch { }
                }
                else
                {
                    // Fallback to local dist folder if running next to dist
                    string localDist = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "dist");
                    if (Directory.Exists(localDist))
                    {
                        _appDir = localDist;
                    }
                }
            }
        }

        private static int FindFreePort(int start, int end)
        {
            IPGlobalProperties ipProps = IPGlobalProperties.GetIPGlobalProperties();
            IPEndPoint[] listeners = ipProps.GetActiveTcpListeners();
            HashSet<int> usedPorts = new HashSet<int>();
            foreach (IPEndPoint ep in listeners)
            {
                usedPorts.Add(ep.Port);
            }

            for (int p = start; p <= end; p++)
            {
                if (!usedPorts.Contains(p)) return p;
            }
            return 8080;
        }

        private static void StartServer()
        {
            int attempts = 0;
            Exception lastEx = null;

            while (attempts < 10)
            {
                try
                {
                    _listener = new HttpListener();
                    _listener.Prefixes.Add("http://localhost:" + _port + "/");
                    _listener.Prefixes.Add("http://127.0.0.1:" + _port + "/");
                    _listener.Start();
                    Log("HttpListener bound successfully on port " + _port);
                    break;
                }
                catch (Exception ex)
                {
                    lastEx = ex;
                    Log("Port " + _port + " failed to bind: " + ex.Message + ". Trying next port...");
                    try { if (_listener != null) _listener.Close(); } catch { }
                    _listener = null;
                    _port++;
                    attempts++;
                }
            }

            if (_listener == null)
            {
                throw new Exception("Could not start local HTTP server: " + (lastEx != null ? lastEx.Message : "Port allocation failed"));
            }

            _serverThread = new Thread(ServerLoop)
            {
                IsBackground = true,
                Name = "LEDCalcHttpServer"
            };
            _serverThread.Start();
        }

        private static void ServerLoop()
        {
            while (_listener != null && _listener.IsListening)
            {
                try
                {
                    HttpListenerContext context = _listener.GetContext();
                    ThreadPool.QueueUserWorkItem(ProcessRequest, context);
                }
                catch
                {
                    break;
                }
            }
        }

        private static void ProcessRequest(object state)
        {
            HttpListenerContext context = (HttpListenerContext)state;
            try
            {
                string requestPath = context.Request.Url.AbsolutePath;

                // ── Team stock ledger API ───────────────────────────────
                if (string.Equals(requestPath, LedgerApiPath, StringComparison.OrdinalIgnoreCase))
                {
                    HandleStockLedger(context);
                    return;
                }

                string rawPath = context.Request.Url.LocalPath.TrimStart('/');
                if (string.IsNullOrEmpty(rawPath)) rawPath = "index.html";

                rawPath = Uri.UnescapeDataString(rawPath);
                string fullPath = Path.Combine(_appDir, rawPath.Replace('/', Path.DirectorySeparatorChar));

                if (!File.Exists(fullPath))
                {
                    fullPath = Path.Combine(_appDir, "index.html");
                }

                if (File.Exists(fullPath))
                {
                    string ext = Path.GetExtension(fullPath).ToLowerInvariant();
                    string mime;
                    if (!MimeTypes.TryGetValue(ext, out mime))
                    {
                        mime = "application/octet-stream";
                    }

                    context.Response.ContentType = mime;
                    context.Response.AddHeader("Access-Control-Allow-Origin", "*");
                    context.Response.AddHeader("Cache-Control", "no-cache");

                    byte[] data = File.ReadAllBytes(fullPath);
                    context.Response.ContentLength64 = data.Length;
                    context.Response.OutputStream.Write(data, 0, data.Length);
                }
                else
                {
                    context.Response.StatusCode = (int)HttpStatusCode.NotFound;
                }
                context.Response.Close();
            }
            catch
            {
                try { context.Response.Abort(); } catch { }
            }
        }

        // ── Team stock ledger (shared JSON file + compare-and-swap) ─────
        //
        // File layout: first line is the integer revision, the rest is the
        // ledger JSON exactly as the browser client produced it. Keeping the
        // revision on its own line means the server never has to parse JSON.

        private static void AddCorsHeaders(HttpListenerContext context)
        {
            context.Response.AddHeader("Access-Control-Allow-Origin", "*");
            context.Response.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            context.Response.AddHeader("Access-Control-Allow-Headers", "Content-Type, If-Match, Accept");
            context.Response.AddHeader("Access-Control-Expose-Headers", "X-Ledger-Revision");
            context.Response.AddHeader("Cache-Control", "no-store");
        }

        private static string ResolveLedgerPath(HttpListenerContext context)
        {
            string requested = context.Request.QueryString["path"];
            string ledgerPath;
            if (!string.IsNullOrWhiteSpace(requested))
            {
                try { requested = Uri.UnescapeDataString(requested); } catch { }
                ledgerPath = Path.IsPathRooted(requested)
                    ? requested
                    : Path.Combine(_appDir, requested);
            }
            else
            {
                ledgerPath = DefaultLedgerPath();
            }

            ledgerPath = Path.GetFullPath(ledgerPath);
            if (!ledgerPath.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Ledger path must end with .json");
            }
            Directory.CreateDirectory(Path.GetDirectoryName(ledgerPath));
            return ledgerPath;
        }

        private static string DefaultLedgerPath()
        {
            // Prefer a OneDrive folder that is already syncing on this PC, so
            // two installations signed into the same account share the ledger
            // with no setup at all.
            string[] candidates = { "OneDriveCommercial", "OneDrive", "OneDriveConsumer" };
            foreach (string name in candidates)
            {
                string root = Environment.GetEnvironmentVariable(name);
                if (!string.IsNullOrWhiteSpace(root) && Directory.Exists(root))
                {
                    return Path.Combine(root, "LightForms", "team-stock-ledger.json");
                }
            }

            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(localAppData, "LightForms", "team-stock-ledger.json");
        }

        private static void ReadLedgerFile(string ledgerPath, out int revision, out string body)
        {
            revision = 0;
            body = "";
            if (!File.Exists(ledgerPath)) return;

            string text;
            using (FileStream stream = new FileStream(ledgerPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
            {
                text = reader.ReadToEnd();
            }

            int newline = text.IndexOf('\n');
            if (newline < 0)
            {
                int parsed;
                if (int.TryParse(text.Trim(), out parsed)) revision = parsed;
                return;
            }

            int parsedRev;
            if (int.TryParse(text.Substring(0, newline).Trim(), out parsedRev)) revision = parsedRev;
            body = text.Substring(newline + 1);
        }

        private static void WriteLedgerFile(string ledgerPath, int revision, string body)
        {
            string directory = Path.GetDirectoryName(ledgerPath);
            string tempPath = Path.Combine(directory, Path.GetFileName(ledgerPath) + ".tmp");
            byte[] data = Encoding.UTF8.GetBytes(revision.ToString() + "\n" + body);
            using (FileStream stream = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                stream.Write(data, 0, data.Length);
                stream.Flush(true);
            }

            if (File.Exists(ledgerPath))
            {
                try
                {
                    File.Replace(tempPath, ledgerPath, null);
                }
                catch
                {
                    File.Copy(tempPath, ledgerPath, true);
                    try { File.Delete(tempPath); } catch { }
                }
            }
            else
            {
                File.Move(tempPath, ledgerPath);
            }
        }

        private static void HandleStockLedger(HttpListenerContext context)
        {
            AddCorsHeaders(context);
            try
            {
                if (context.Request.HttpMethod == "OPTIONS")
                {
                    context.Response.StatusCode = (int)HttpStatusCode.NoContent;
                    context.Response.Close();
                    return;
                }

                string ledgerPath;
                try
                {
                    ledgerPath = ResolveLedgerPath(context);
                }
                catch (Exception ex)
                {
                    WriteJsonError(context, HttpStatusCode.BadRequest, ex.Message);
                    return;
                }

                lock (_ledgerLock)
                {
                    if (context.Request.HttpMethod == "GET")
                    {
                        int revision;
                        string body;
                        ReadLedgerFile(ledgerPath, out revision, out body);
                        context.Response.StatusCode = (int)HttpStatusCode.OK;
                        context.Response.ContentType = "application/json; charset=utf-8";
                        context.Response.AddHeader("X-Ledger-Revision", revision.ToString());
                        WriteBody(context, body);
                        context.Response.Close();
                        return;
                    }

                    if (context.Request.HttpMethod == "POST")
                    {
                        string body;
                        using (StreamReader reader = new StreamReader(context.Request.InputStream, Encoding.UTF8))
                        {
                            body = reader.ReadToEnd();
                        }

                        int currentRevision;
                        string currentBody;
                        ReadLedgerFile(ledgerPath, out currentRevision, out currentBody);

                        string ifMatch = context.Request.Headers["If-Match"];
                        int expectedRevision;
                        if (!int.TryParse((ifMatch ?? "").Trim(), out expectedRevision))
                        {
                            expectedRevision = 0;
                        }

                        if (expectedRevision != currentRevision)
                        {
                            context.Response.StatusCode = (int)HttpStatusCode.Conflict;
                            context.Response.ContentType = "application/json; charset=utf-8";
                            context.Response.AddHeader("X-Ledger-Revision", currentRevision.ToString());
                            WriteBody(context, currentBody);
                            context.Response.Close();
                            return;
                        }

                        int nextRevision = currentRevision + 1;
                        WriteLedgerFile(ledgerPath, nextRevision, body);
                        context.Response.StatusCode = (int)HttpStatusCode.OK;
                        context.Response.ContentType = "application/json; charset=utf-8";
                        context.Response.AddHeader("X-Ledger-Revision", nextRevision.ToString());
                        WriteBody(context, body);
                        context.Response.Close();
                        return;
                    }

                    WriteJsonError(context, HttpStatusCode.MethodNotAllowed, "Use GET or POST.");
                }
            }
            catch (Exception ex)
            {
                Log("Stock ledger error: " + ex);
                try { WriteJsonError(context, HttpStatusCode.InternalServerError, ex.Message); } catch { }
            }
        }

        private static void WriteBody(HttpListenerContext context, string body)
        {
            byte[] data = Encoding.UTF8.GetBytes(body ?? "");
            context.Response.ContentLength64 = data.Length;
            if (data.Length > 0) context.Response.OutputStream.Write(data, 0, data.Length);
        }

        private static void WriteJsonError(HttpListenerContext context, HttpStatusCode status, string message)
        {
            context.Response.StatusCode = (int)status;
            context.Response.ContentType = "application/json; charset=utf-8";
            string escaped = (message ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
            WriteBody(context, "{\"error\":\"" + escaped + "\"}");
            context.Response.Close();
        }

        private static void StopServer()
        {
            try
            {
                if (_listener != null)
                {
                    _listener.Stop();
                    _listener.Close();
                    _listener = null;
                }
            }
            catch { }
        }

        private static bool IsServerAlive(int port)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://localhost:" + port + "/");
                request.Method = "HEAD";
                request.Timeout = 1200;
                request.ReadWriteTimeout = 1200;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void LaunchBrowser(int port)
        {
            // The query string is a cache buster. A browser that still has an
            // old document cached will fetch a fresh index and the current JS
            // chunks instead of silently reusing the previous build.
            string stamp = File.GetLastWriteTime(Assembly.GetExecutingAssembly().Location).Ticks.ToString();
            string url = "http://localhost:" + port + "/?v=" + stamp;

            // Find Microsoft Edge or Chrome for dedicated app window
            string edgePath = FindExecutable(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe")
            });

            string chromePath = FindExecutable(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")
            });

            string browserExe = !string.IsNullOrEmpty(edgePath) ? edgePath : chromePath;

            if (!string.IsNullOrEmpty(browserExe))
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = browserExe,
                        Arguments = "--app=\"" + url + "\" --window-size=1280,850",
                        UseShellExecute = false
                    };
                    Process.Start(psi);
                    return;
                }
                catch { }
            }

            // Fallback to default system browser
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch { }
        }

        private static string FindExecutable(string[] paths)
        {
            foreach (string p in paths)
            {
                if (File.Exists(p)) return p;
            }
            return null;
        }

        private static void SetupTrayIcon()
        {
            ContextMenu menu = new ContextMenu();
            menu.MenuItems.Add("⚡ Open LED Calculator", (s, e) => LaunchBrowser(_port));
            menu.MenuItems.Add("🌐 Open in Default Browser", (s, e) => {
                try { Process.Start(new ProcessStartInfo("http://localhost:" + _port + "/") { UseShellExecute = true }); } catch { }
            });
            menu.MenuItems.Add("-");
            menu.MenuItems.Add("❌ Exit Application", (s, e) => {
                _trayIcon.Visible = false;
                Application.Exit();
            });

            Icon appIcon = null;
            try
            {
                appIcon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            }
            catch
            {
                appIcon = SystemIcons.Application;
            }

            _trayIcon = new NotifyIcon
            {
                Icon = appIcon,
                ContextMenu = menu,
                Text = "LED Strip Stock-Cut Optimizer (Running Offline)",
                Visible = true
            };

            _trayIcon.DoubleClick += (s, e) => LaunchBrowser(_port);
        }
    }
}
