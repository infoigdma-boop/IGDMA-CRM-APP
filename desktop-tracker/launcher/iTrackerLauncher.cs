using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("iTracker")]
[assembly: AssemblyDescription("iTracker Lightweight Launcher & Safe Updater")]
[assembly: AssemblyCompany("IGDMA Agency")]
[assembly: AssemblyProduct("iTracker")]
[assembly: AssemblyVersion("1.0.5.0")]
[assembly: AssemblyFileVersion("1.0.5.0")]

namespace ITrackerLauncher
{
    internal class LauncherState
    {
        public string activeVersion;
        public string previousVersion;
        public List<string> blockedVersions;
        public string lastRollbackMessage;
    }

    internal class ManifestInfo
    {
        public string version;
        public string notes;
        public string appZipUrl;
        public string appZipSha256;
        public long appZipSizeBytes;
        public string exeUrl;
    }

    internal class ProgressWindow : Form
    {
        public Label TitleLabel;
        public Label StatusLabel;
        public ProgressBar Bar;

        public ProgressWindow()
        {
            Text = "iTracker";
            Width = 420;
            Height = 165;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(11, 17, 32);
            ForeColor = Color.FromArgb(248, 250, 252);

            try
            {
                Icon exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (exeIcon != null)
                {
                    Icon = exeIcon;
                }
            }
            catch
            {
            }

            TitleLabel = new Label();
            TitleLabel.Text = "iTracker";
            TitleLabel.Font = new Font("Segoe UI", 11F, FontStyle.Bold);
            TitleLabel.ForeColor = Color.FromArgb(248, 250, 252);
            TitleLabel.Location = new Point(20, 18);
            TitleLabel.AutoSize = true;

            StatusLabel = new Label();
            StatusLabel.Text = "Checking for updates...";
            StatusLabel.Font = new Font("Segoe UI", 9F, FontStyle.Regular);
            StatusLabel.ForeColor = Color.FromArgb(148, 163, 184);
            StatusLabel.Location = new Point(20, 48);
            StatusLabel.Size = new Size(365, 22);

            Bar = new ProgressBar();
            Bar.Location = new Point(20, 82);
            Bar.Size = new Size(365, 18);
            Bar.Style = ProgressBarStyle.Marquee;
            Bar.MarqueeAnimationSpeed = 25;

            Controls.Add(TitleLabel);
            Controls.Add(StatusLabel);
            Controls.Add(Bar);
        }

        public void SetStatus(string text, int percent)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke(new Action(delegate { SetStatus(text, percent); }));
                }
                catch
                {
                }
                return;
            }

            StatusLabel.Text = text;
            if (percent < 0)
            {
                Bar.Style = ProgressBarStyle.Marquee;
            }
            else
            {
                if (Bar.Style != ProgressBarStyle.Continuous)
                {
                    Bar.Style = ProgressBarStyle.Continuous;
                }
                if (percent > 100) percent = 100;
                Bar.Value = percent;
            }
        }
    }

    internal static class Program
    {
        private const string DEFAULT_MANIFEST_URL = "__DEFAULT_MANIFEST_URL__";

        private static string BaseDir;
        private static string VersionsDir;
        private static string DownloadsDir;
        private static string StatePath;

        [STAThread]
        private static void Main()
        {
            try
            {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)768;
            }
            catch
            {
                try
                {
                    ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
                }
                catch
                {
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            BaseDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "iTracker"
            );
            VersionsDir = Path.Combine(BaseDir, "versions");
            DownloadsDir = Path.Combine(BaseDir, "downloads");
            StatePath = Path.Combine(BaseDir, "launcher-state.json");

            Directory.CreateDirectory(BaseDir);
            Directory.CreateDirectory(VersionsDir);
            Directory.CreateDirectory(DownloadsDir);

            ProgressWindow win = new ProgressWindow();
            win.Shown += delegate
            {
                Thread worker = new Thread(delegate()
                {
                    RunBootstrap(win);
                });
                worker.IsBackground = true;
                worker.Start();
            };

            Application.Run(win);
        }

        private static void RunBootstrap(ProgressWindow win)
        {
            try
            {
                LauncherState state = LoadState();
                EnsureActiveVersionExistsOnDisk(state);

                if (!string.IsNullOrEmpty(state.lastRollbackMessage))
                {
                    string msg = state.lastRollbackMessage;
                    state.lastRollbackMessage = null;
                    SaveState(state);
                    MessageBox.Show(
                        msg,
                        "iTracker Safety Rollback",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                }

                string manifestUrl = ResolveManifestUrl();
                ManifestInfo remote = null;
                string fetchError = null;

                if (!string.IsNullOrEmpty(manifestUrl) && manifestUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase))
                {
                    win.SetStatus("Checking for latest iTracker...", -1);
                    try
                    {
                        remote = FetchManifest(manifestUrl);
                    }
                    catch (Exception ex)
                    {
                        fetchError = ex.Message;
                    }
                }

                bool hasLocal = !string.IsNullOrEmpty(state.activeVersion) && HasValidVersion(state.activeVersion);

                if (!hasLocal)
                {
                    if (remote == null || string.IsNullOrEmpty(remote.appZipUrl))
                    {
                        string errDetail = !string.IsNullOrEmpty(fetchError)
                            ? fetchError
                            : "No downloadable iTracker release was found yet.";
                        MessageBox.Show(
                            "Could not download iTracker for first-time setup.\n\nDetails: " + errDetail +
                            "\n\nCheck your internet connection and confirm a GitHub Release exists.",
                            "iTracker Setup",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Error
                        );
                        CloseWindowSafe(win);
                        return;
                    }

                    if (!DownloadAndInstallVersion(win, state, remote, false))
                    {
                        CloseWindowSafe(win);
                        return;
                    }
                }
                else if (remote != null && !string.IsNullOrEmpty(remote.version) && !string.IsNullOrEmpty(remote.appZipUrl))
                {
                    if (CompareSemver(remote.version, state.activeVersion) > 0)
                    {
                        bool isBlocked = state.blockedVersions != null && state.blockedVersions.Contains(remote.version);
                        string sizeText = remote.appZipSizeBytes > 0
                            ? string.Format(" ({0} MB)", Math.Max(1, remote.appZipSizeBytes / (1024 * 1024)))
                            : "";
                        string promptText = isBlocked
                            ? string.Format(
                                "Update v{0} previously failed on this PC and was rolled back.\nYou are safely using v{1}.\n\nRetry downloading v{0}{2}?",
                                remote.version, state.activeVersion, sizeText)
                            : string.Format(
                                "A new version of iTracker (v{0}{2}) is available.\nYou currently have working v{1}.\n\nNotes: {3}\n\nDownload and update now? (Your v{1} copy stays backed up if anything fails.)",
                                remote.version, state.activeVersion, sizeText,
                                string.IsNullOrEmpty(remote.notes) ? "Performance & reliability update" : remote.notes);

                        DialogResult answer = DialogResult.No;
                        win.Invoke(new Action(delegate
                        {
                            answer = MessageBox.Show(
                                win,
                                promptText,
                                "iTracker Update Available",
                                MessageBoxButtons.YesNo,
                                MessageBoxIcon.Information
                            );
                        }));

                        if (answer == DialogResult.Yes)
                        {
                            bool updatedOk = DownloadAndInstallVersion(win, state, remote, true);
                            if (!updatedOk)
                            {
                                MessageBox.Show(
                                    "Update could not be installed. Keeping your working version v" + state.activeVersion + ".",
                                    "iTracker",
                                    MessageBoxButtons.OK,
                                    MessageBoxIcon.Warning
                                );
                            }
                            else
                            {
                                StopRunningTrackerProcesses();
                            }
                        }
                    }
                }

                // Launch active working version and guard against startup crash
                LaunchAndWatch(win, state);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Unexpected launcher error: " + ex.Message,
                    "iTracker",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                CloseWindowSafe(win);
            }
        }

        private static bool DownloadAndInstallVersion(ProgressWindow win, LauncherState state, ManifestInfo remote, bool isUpgrade)
        {
            string targetVer = remote.version;
            string zipPath = Path.Combine(DownloadsDir, "iTracker-app-" + targetVer + ".zip");
            string stagingDir = Path.Combine(VersionsDir, "_staging_" + targetVer);
            string finalDir = Path.Combine(VersionsDir, targetVer);

            try
            {
                if (File.Exists(zipPath)) File.Delete(zipPath);
                if (Directory.Exists(stagingDir)) Directory.Delete(stagingDir, true);

                win.SetStatus("Downloading iTracker v" + targetVer + "...", 0);
                DownloadFileWithProgress(remote.appZipUrl, zipPath, delegate(int pct, long received, long total)
                {
                    if (total > 0)
                    {
                        double mbDone = received / (1024.0 * 1024.0);
                        double mbTotal = total / (1024.0 * 1024.0);
                        win.SetStatus(
                            string.Format("Downloading iTracker v{0}... {1:0.0} / {2:0.0} MB ({3}%)", targetVer, mbDone, mbTotal, pct),
                            pct
                        );
                    }
                    else
                    {
                        win.SetStatus(string.Format("Downloading iTracker v{0}... {1:0.0} MB", targetVer, received / (1024.0 * 1024.0)), -1);
                    }
                });

                if (!string.IsNullOrEmpty(remote.appZipSha256))
                {
                    win.SetStatus("Verifying download integrity...", -1);
                    string actualHash = ComputeSha256(zipPath);
                    if (!string.Equals(actualHash, remote.appZipSha256, StringComparison.OrdinalIgnoreCase))
                    {
                        throw new Exception("Downloaded package checksum mismatch.");
                    }
                }

                win.SetStatus("Extracting iTracker v" + targetVer + "...", -1);
                ZipFile.ExtractToDirectory(zipPath, stagingDir);

                string exeInside = FindTrackerExe(stagingDir);
                if (string.IsNullOrEmpty(exeInside))
                {
                    throw new Exception("Downloaded package does not contain iTracker.exe.");
                }

                if (Directory.Exists(finalDir))
                {
                    Directory.Delete(finalDir, true);
                }
                Directory.Move(stagingDir, finalDir);

                try { File.Delete(zipPath); } catch { }

                if (isUpgrade && !string.IsNullOrEmpty(state.activeVersion) && !string.Equals(state.activeVersion, targetVer, StringComparison.OrdinalIgnoreCase))
                {
                    state.previousVersion = state.activeVersion;
                }
                state.activeVersion = targetVer;
                if (state.blockedVersions != null)
                {
                    state.blockedVersions.Remove(targetVer);
                }
                SaveState(state);

                CleanupOldVersions(state);
                return true;
            }
            catch (Exception ex)
            {
                try { if (File.Exists(zipPath)) File.Delete(zipPath); } catch { }
                try { if (Directory.Exists(stagingDir)) Directory.Delete(stagingDir, true); } catch { }
                if (!isUpgrade)
                {
                    MessageBox.Show(
                        "Failed to install iTracker v" + targetVer + ":\n" + ex.Message,
                        "iTracker Download Error",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                }
                return false;
            }
        }

        private static void LaunchAndWatch(ProgressWindow win, LauncherState state)
        {
            string exePath = FindTrackerExe(Path.Combine(VersionsDir, state.activeVersion));
            if (string.IsNullOrEmpty(exePath))
            {
                if (!string.IsNullOrEmpty(state.previousVersion) && HasValidVersion(state.previousVersion))
                {
                    state.activeVersion = state.previousVersion;
                    state.previousVersion = null;
                    SaveState(state);
                    exePath = FindTrackerExe(Path.Combine(VersionsDir, state.activeVersion));
                }
            }

            if (string.IsNullOrEmpty(exePath))
            {
                MessageBox.Show("iTracker application files are missing. Re-run to download again.", "iTracker", MessageBoxButtons.OK, MessageBoxIcon.Error);
                CloseWindowSafe(win);
                return;
            }

            win.SetStatus("Starting iTracker v" + state.activeVersion + "...", 100);

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exePath;
            psi.WorkingDirectory = Path.GetDirectoryName(exePath);
            psi.UseShellExecute = true;

            Process proc = Process.Start(psi);
            HideWindowSafe(win);

            // Watch startup briefly: if an update crashes immediately with non-zero code, roll back automatically
            if (proc != null && !string.IsNullOrEmpty(state.previousVersion) && HasValidVersion(state.previousVersion))
            {
                bool exitedEarly = proc.WaitForExit(8000);
                if (exitedEarly && proc.ExitCode != 0)
                {
                    string badVer = state.activeVersion;
                    string goodVer = state.previousVersion;

                    if (state.blockedVersions == null) state.blockedVersions = new List<string>();
                    if (!state.blockedVersions.Contains(badVer)) state.blockedVersions.Add(badVer);

                    state.activeVersion = goodVer;
                    state.previousVersion = null;
                    SaveState(state);

                    MessageBox.Show(
                        "iTracker v" + badVer + " crashed during startup (exit code " + proc.ExitCode + ").\n\nAutomatically restored your previous working version v" + goodVer + ".",
                        "iTracker Safe Rollback",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );

                    string goodExe = FindTrackerExe(Path.Combine(VersionsDir, goodVer));
                    if (!string.IsNullOrEmpty(goodExe))
                    {
                        ProcessStartInfo fallbackPsi = new ProcessStartInfo();
                        fallbackPsi.FileName = goodExe;
                        fallbackPsi.WorkingDirectory = Path.GetDirectoryName(goodExe);
                        fallbackPsi.UseShellExecute = true;
                        Process.Start(fallbackPsi);
                    }
                }
            }

            CloseWindowSafe(win);
        }

        private static string FindTrackerExe(string versionFolder)
        {
            if (string.IsNullOrEmpty(versionFolder) || !Directory.Exists(versionFolder)) return null;
            string direct = Path.Combine(versionFolder, "iTracker.exe");
            if (File.Exists(direct)) return direct;

            string nested = Path.Combine(versionFolder, "win-unpacked", "iTracker.exe");
            if (File.Exists(nested)) return nested;

            string[] found = Directory.GetFiles(versionFolder, "iTracker.exe", SearchOption.AllDirectories);
            return found.Length > 0 ? found[0] : null;
        }

        private static bool HasValidVersion(string version)
        {
            if (string.IsNullOrEmpty(version)) return false;
            return !string.IsNullOrEmpty(FindTrackerExe(Path.Combine(VersionsDir, version)));
        }

        private static void EnsureActiveVersionExistsOnDisk(LauncherState state)
        {
            if (HasValidVersion(state.activeVersion)) return;
            if (HasValidVersion(state.previousVersion))
            {
                state.activeVersion = state.previousVersion;
                state.previousVersion = null;
                SaveState(state);
                return;
            }
            state.activeVersion = null;
            SaveState(state);
        }

        private static void CleanupOldVersions(LauncherState state)
        {
            try
            {
                string[] dirs = Directory.GetDirectories(VersionsDir);
                for (int i = 0; i < dirs.Length; i++)
                {
                    string name = Path.GetFileName(dirs[i]);
                    if (!string.Equals(name, state.activeVersion, StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(name, state.previousVersion, StringComparison.OrdinalIgnoreCase))
                    {
                        try { Directory.Delete(dirs[i], true); } catch { }
                    }
                }
            }
            catch
            {
            }
        }

        private static void StopRunningTrackerProcesses()
        {
            try
            {
                Process[] procs = Process.GetProcessesByName("iTracker");
                for (int i = 0; i < procs.Length; i++)
                {
                    try
                    {
                        if (!procs[i].CloseMainWindow())
                        {
                            procs[i].Kill();
                        }
                        else if (!procs[i].WaitForExit(2000))
                        {
                            procs[i].Kill();
                        }
                    }
                    catch
                    {
                    }
                }
            }
            catch
            {
            }
        }

        private static string ResolveManifestUrl()
        {
            try
            {
                string exeDir = Path.GetDirectoryName(Application.ExecutablePath);
                string localCfg = Path.Combine(exeDir, "itracker-launcher.json");
                string appDataCfg = Path.Combine(BaseDir, "itracker-launcher.json");
                string cfgPath = File.Exists(localCfg) ? localCfg : (File.Exists(appDataCfg) ? appDataCfg : null);
                if (!string.IsNullOrEmpty(cfgPath))
                {
                    JavaScriptSerializer js = new JavaScriptSerializer();
                    Dictionary<string, object> map = js.Deserialize<Dictionary<string, object>>(File.ReadAllText(cfgPath, Encoding.UTF8));
                    if (map != null && map.ContainsKey("updateManifestUrl") && map["updateManifestUrl"] != null)
                    {
                        string customUrl = map["updateManifestUrl"].ToString().Trim();
                        if (!string.IsNullOrEmpty(customUrl)) return customUrl;
                    }
                }
            }
            catch
            {
            }

            if (!string.IsNullOrEmpty(DEFAULT_MANIFEST_URL) && !DEFAULT_MANIFEST_URL.StartsWith("__DEFAULT_"))
            {
                return DEFAULT_MANIFEST_URL;
            }
            return "";
        }

        private static ManifestInfo FetchManifest(string url)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.UserAgent = "iTracker-Launcher/1.0";
            req.Timeout = 5000;
            req.ReadWriteTimeout = 5000;

            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream stream = resp.GetResponseStream())
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
            {
                string json = reader.ReadToEnd();
                JavaScriptSerializer js = new JavaScriptSerializer();
                Dictionary<string, object> map = js.Deserialize<Dictionary<string, object>>(json);
                ManifestInfo info = new ManifestInfo();
                if (map == null) return info;

                if (map.ContainsKey("version") && map["version"] != null)
                    info.version = map["version"].ToString().Trim().TrimStart('v', 'V');
                if (map.ContainsKey("notes") && map["notes"] != null)
                    info.notes = map["notes"].ToString();
                if (map.ContainsKey("appZipUrl") && map["appZipUrl"] != null)
                    info.appZipUrl = map["appZipUrl"].ToString();
                if (map.ContainsKey("appZipSha256") && map["appZipSha256"] != null)
                    info.appZipSha256 = map["appZipSha256"].ToString();
                if (map.ContainsKey("appZipSizeBytes") && map["appZipSizeBytes"] != null)
                {
                    long sz = 0;
                    long.TryParse(map["appZipSizeBytes"].ToString(), out sz);
                    info.appZipSizeBytes = sz;
                }
                if (map.ContainsKey("exeUrl") && map["exeUrl"] != null)
                    info.exeUrl = map["exeUrl"].ToString();
                return info;
            }
        }

        private delegate void DownloadProgressCallback(int percent, long bytesReceived, long totalBytes);

        private static void DownloadFileWithProgress(string url, string destinationPath, DownloadProgressCallback onProgress)
        {
            ManualResetEvent done = new ManualResetEvent(false);
            Exception downloadErr = null;

            using (WebClient wc = new WebClient())
            {
                wc.Headers.Add("User-Agent", "iTracker-Launcher/1.0");
                wc.DownloadProgressChanged += delegate(object sender, DownloadProgressChangedEventArgs e)
                {
                    if (onProgress != null)
                    {
                        onProgress(e.ProgressPercentage, e.BytesReceived, e.TotalBytesToReceive);
                    }
                };
                wc.DownloadFileCompleted += delegate(object sender, System.ComponentModel.AsyncCompletedEventArgs e)
                {
                    if (e.Error != null) downloadErr = e.Error;
                    else if (e.Cancelled) downloadErr = new Exception("Download cancelled.");
                    done.Set();
                };

                wc.DownloadFileAsync(new Uri(url), destinationPath);
                done.WaitOne();
            }

            if (downloadErr != null)
            {
                throw downloadErr;
            }
        }

        private static string ComputeSha256(string filePath)
        {
            using (FileStream fs = File.OpenRead(filePath))
            using (SHA256Managed sha = new SHA256Managed())
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("x2"));
                }
                return sb.ToString();
            }
        }

        private static int CompareSemver(string a, string b)
        {
            int[] pa = ParseSemver(a);
            int[] pb = ParseSemver(b);
            for (int i = 0; i < 3; i++)
            {
                if (pa[i] != pb[i]) return pa[i] - pb[i];
            }
            return 0;
        }

        private static int[] ParseSemver(string v)
        {
            int[] parts = new int[3];
            if (string.IsNullOrEmpty(v)) return parts;
            string clean = v.Trim().TrimStart('v', 'V');
            string[] split = clean.Split('.');
            for (int i = 0; i < 3 && i < split.Length; i++)
            {
                int val = 0;
                int.TryParse(split[i], out val);
                parts[i] = val;
            }
            return parts;
        }

        private static LauncherState LoadState()
        {
            LauncherState state = new LauncherState();
            state.blockedVersions = new List<string>();
            try
            {
                if (!File.Exists(StatePath)) return state;
                JavaScriptSerializer js = new JavaScriptSerializer();
                LauncherState parsed = js.Deserialize<LauncherState>(File.ReadAllText(StatePath, Encoding.UTF8));
                if (parsed != null)
                {
                    state = parsed;
                    if (state.blockedVersions == null) state.blockedVersions = new List<string>();
                }
            }
            catch
            {
            }
            return state;
        }

        private static void SaveState(LauncherState state)
        {
            try
            {
                JavaScriptSerializer js = new JavaScriptSerializer();
                string json = js.Serialize(state);
                string tmp = StatePath + ".tmp";
                File.WriteAllText(tmp, json, Encoding.UTF8);
                if (File.Exists(StatePath)) File.Delete(StatePath);
                File.Move(tmp, StatePath);
            }
            catch
            {
            }
        }

        private static void HideWindowSafe(ProgressWindow win)
        {
            if (win == null || win.IsDisposed) return;
            try
            {
                if (win.InvokeRequired)
                {
                    win.BeginInvoke(new Action(delegate { if (!win.IsDisposed) win.Hide(); }));
                }
                else
                {
                    win.Hide();
                }
            }
            catch
            {
            }
        }

        private static void CloseWindowSafe(ProgressWindow win)
        {
            if (win == null || win.IsDisposed) return;
            try
            {
                if (win.InvokeRequired)
                {
                    win.BeginInvoke(new Action(delegate
                    {
                        if (!win.IsDisposed) win.Close();
                        Application.Exit();
                    }));
                }
                else
                {
                    win.Close();
                    Application.Exit();
                }
            }
            catch
            {
            }
        }
    }
}
