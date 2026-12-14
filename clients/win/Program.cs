using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.CompilerServices;

[assembly: AssemblyTitle("最强英语自习室")]
[assembly: AssemblyDescription("英语跟学、听写与练习")]
[assembly: AssemblyProduct("最强英语自习室")]

namespace SainStudy {
    internal static class Program {
        public const string Name = "最强英语自习室";
        public static readonly string Home = (Environment.GetEnvironmentVariable("STUDY_ORIGIN") ?? "http://127.0.0.1:8008").TrimEnd('/') + "/";
        public static readonly string Profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StrongestEnglishStudy", "WebView2");
        public static readonly string Cache = Path.Combine(Environment.GetFolderPath(
            Environment.SpecialFolder.LocalApplicationData), "StrongestEnglishStudy", "Cache");

        private static byte[] Resource(string name) {
            using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using (var bytes = new MemoryStream()) {
                if (input == null) throw new FileNotFoundException(name);
                input.CopyTo(bytes);
                return bytes.ToArray();
            }
        }

        private static Assembly Resolve(object sender, ResolveEventArgs args) {
            string name = new AssemblyName(args.Name).Name;
            if (name == "Microsoft.Web.WebView2.WinForms" || name == "Microsoft.Web.WebView2.Core")
                return Assembly.Load(Resource(name + ".dll"));
            return null;
        }

        private static string Hash(byte[] bytes) {
            using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(bytes)).Replace("-","");
        }

        internal static string PrepareLoader() {
            const string file = "WebView2Loader.dll";
            byte[] source = Resource(file);
            string digest = Hash(source);
            string folder = Path.Combine(Cache, "WebView2", digest);
            string dest = Path.Combine(folder, file);
            Directory.CreateDirectory(folder);
            if (!File.Exists(dest)) {
                string tmp = dest + "." + Guid.NewGuid().ToString("N");
                File.WriteAllBytes(tmp, source);
                try { File.Move(tmp, dest); }
                catch (IOException) { if (!File.Exists(dest)) throw; }
                finally { if (File.Exists(tmp)) File.Delete(tmp); }
            }
            if (Hash(File.ReadAllBytes(dest)) != digest) throw new InvalidDataException(file);
            return folder;
        }

        [STAThread]
        public static int Main() {
            AppDomain.CurrentDomain.AssemblyResolve += Resolve;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try {
                bool first;
                using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset,
                          @"Local\StrongestEnglishStudy_Desktop_1", out first)) {
                    if (!first) { signal.Set(); return 0; }
                    return Run(signal);
                }
            } catch (Exception error) {
                MessageBox.Show("无法启动客户端。请检查 WebView2 运行时和磁盘权限。\n" +
                    error.GetType().Name + "  " + error.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static int Run(EventWaitHandle signal) {
            using (var form = new StudyWindow())
            using (var timer = new System.Windows.Forms.Timer()) {
                timer.Interval = 350;
                timer.Tick += delegate {
                    if (!signal.WaitOne(0)) return;
                    if (form.WindowState == FormWindowState.Minimized) form.WindowState = FormWindowState.Normal;
                    form.Show();
                    form.Activate();
                };
                timer.Start();
                Application.Run(form);
            }
            return 0;
        }
    }
}
