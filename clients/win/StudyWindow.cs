using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SainStudy {
    internal sealed class StudyWindow : Form {
        private readonly WebView2 view = new WebView2();
        private readonly Label hint = new Label();
        private readonly Panel splash = new Panel();
        private readonly Button retry = new Button();
        private CoreWebView2Environment engine;
        private bool loaderReady;
        private bool busy, full;
        private string routeName="";
        private string WindowLabel() {
            return Program.Name + routeName + (TopMost ? "  ·  窗口置顶" : "");
        }
        private FormWindowState previousState;
        private Rectangle windowed;
        private bool integrated;
        private Size restoredSize;
        private bool wasExpanded;
        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr wnd,IntPtr after,int x,int y,int w,int h,uint flags);
        [DllImport("user32.dll")]
        private static extern bool IsZoomed(IntPtr wnd);
        private void UseAppTitle(bool active) {
            if(integrated==active || !IsHandleCreated || IsDisposed) return;
            integrated=active;
            // Keep the OS resize frame and system menu. Recalculate the title
            // area only when the signed-in document has real window controls.
            SetWindowPos(Handle,IntPtr.Zero,0,0,0,0,0x37);
            PerformLayout();
        }
        protected override void WndProc(ref Message msg) {
            const int WM_NCCALCSIZE=0x83;
            if(msg.Msg==WM_NCCALCSIZE && integrated && !full && msg.WParam!=IntPtr.Zero) {
                int left=Marshal.ReadInt32(msg.LParam);
                int top=Marshal.ReadInt32(msg.LParam,4);
                base.WndProc(ref msg);
                int edge=Math.Max(1,Marshal.ReadInt32(msg.LParam)-left);
                Marshal.WriteInt32(msg.LParam,4,top+(IsZoomed(Handle)?edge:2));
                msg.Result=IntPtr.Zero;
                return;
            }
            // WinForms calculates a restored height that includes the previous
            // non-client caption. Keep the user's normal outer size instead.
            const int WM_SIZE=5, SIZE_RESTORED=0, SIZE_MAXIMIZED=2;
            bool restore=msg.Msg==WM_SIZE && msg.WParam.ToInt32()==SIZE_RESTORED &&
                wasExpanded && integrated && !full;
            if(msg.Msg==WM_SIZE){
                if(msg.WParam.ToInt32()==SIZE_MAXIMIZED) wasExpanded=true;
                if(msg.WParam.ToInt32()==SIZE_RESTORED) wasExpanded=false;
            }
            base.WndProc(ref msg);
            if(restore && !restoredSize.IsEmpty && IsHandleCreated && !Disposing){
                Size target=restoredSize;
                BeginInvoke((Action)delegate {
                    if(!IsDisposed && !full && integrated && WindowState==FormWindowState.Normal &&
                       Width==target.Width && Height!=target.Height) Size=target;
                });
            }
        }
        private void ReportWindow() {
            if(!integrated || IsDisposed || view==null || view.IsDisposed || view.CoreWebView2==null) return;
            var core=view.CoreWebView2;
            Uri url;
            if(!Uri.TryCreate(core.Source,UriKind.Absolute,out url) || !Internal(url)) return;
            core.PostWebMessageAsJson("{\"kind\":\"sain-window\",\"max\":"+
                (WindowState==FormWindowState.Maximized?"true":"false")+
                ",\"pin\":"+(TopMost?"true":"false")+",\"full\":"+(full?"true":"false")+"}");
        }
        private void CaptionMessage(object sender,CoreWebView2WebMessageReceivedEventArgs e) {
            Uri url;
            if(!Uri.TryCreate(e.Source,UriKind.Absolute,out url) || !Internal(url) ||
               (url.AbsolutePath!="/" && url.AbsolutePath!="/course" && url.AbsolutePath!="/dictation")) return;
            string command;
            try {command=e.TryGetWebMessageAsString();} catch(ArgumentException){return;}
            if(command=="sain:ready"){UseAppTitle(true);ReportWindow();return;}
            if(!integrated) return;
            switch(command) {
                case "sain:reconnect": if(Host.IsLocal) BeginInvoke((Action)Reload);break;
                case "sain:min": WindowState=FormWindowState.Minimized;break;
                case "sain:max":
                    if(full) ToggleFull();
                    else WindowState=WindowState==FormWindowState.Maximized?FormWindowState.Normal:FormWindowState.Maximized;
                    break;
                case "sain:pin": TogglePin();break;
                case "sain:close": BeginInvoke((Action)Close);break;
            }
        }
        private static readonly string BoundsFile=Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"StrongestEnglishStudy","window-v2.txt");

        private void RestorePosition() {
            try {
                if (!File.Exists(BoundsFile)) return;
                var coords=File.ReadAllText(BoundsFile).Split(',');
                if(coords.Length!=5) return;
                var saved=new Rectangle(int.Parse(coords[0]),int.Parse(coords[1]),int.Parse(coords[2]),int.Parse(coords[3]));
                var area=Screen.FromRectangle(saved).WorkingArea;
                if(!area.IntersectsWith(saved) || saved.Width<580 || saved.Height<440) return;
                saved.Width=Math.Min(saved.Width,area.Width);
                saved.Height=Math.Min(saved.Height,area.Height);
                saved.X=Math.Max(area.Left,Math.Min(saved.X,area.Right-saved.Width));
                saved.Y=Math.Max(area.Top,Math.Min(saved.Y,area.Bottom-saved.Height));
                StartPosition=FormStartPosition.Manual;
                Bounds=saved;
                if(coords[4]=="1")WindowState=FormWindowState.Maximized;
            } catch (Exception) { /* The default layout is usable without preferences. */ }
        }
        protected override void OnFormClosed(FormClosedEventArgs e) {
            try {
                var bounds=full?windowed:WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
                bool maximized=(full?previousState:WindowState)==FormWindowState.Maximized;
                Directory.CreateDirectory(Path.GetDirectoryName(BoundsFile));
                File.WriteAllText(BoundsFile,String.Join(",",new int[]{bounds.X,bounds.Y,bounds.Width,bounds.Height,maximized?1:0}));
            } catch(IOException) {} catch(UnauthorizedAccessException) {}
            base.OnFormClosed(e);
        }

        public StudyWindow() {
            Text = Program.Name;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            Font = new Font("Microsoft YaHei UI", 9);
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoScaleDimensions = new SizeF(96,96);
            var work = Screen.FromPoint(Cursor.Position).WorkingArea;
            Size = new Size(Math.Min(1420, work.Width-24),Math.Min(920,work.Height-32));
            MinimumSize = new Size(580,440);
            BackColor = Color.FromArgb(244,247,252);
            RestorePosition();
            restoredSize=WindowState==FormWindowState.Normal?Size:RestoreBounds.Size;
            ResizeEnd+=delegate {
                if(!full && WindowState==FormWindowState.Normal)restoredSize=Size;
                ReportWindow();
            };
            SizeChanged+=delegate {if(integrated && IsHandleCreated && !Disposing) BeginInvoke((Action)ReportWindow);};
            view.KeyDown+=delegate(object sender,KeyEventArgs e) {
                if(e.KeyData==Keys.F11 || (e.KeyCode==Keys.Escape && full)){
                    e.Handled=true;BeginInvoke((Action)ToggleFull);
                } else if(e.KeyData==Keys.F8){
                    e.Handled=true;BeginInvoke((Action)TogglePin);
                } else if(e.KeyData==Keys.F5) {
                    e.Handled=true;BeginInvoke((Action)Reload);
                } else if(e.KeyData==(Keys.Control|Keys.W)){
                    e.Handled=true;BeginInvoke((Action)Close);
                }
            };
            view.Dock=DockStyle.Fill;
            view.DefaultBackgroundColor=BackColor;
            splash.Dock=DockStyle.Fill;
            var card = new Panel {Width=480,Height=210};
            var logo = new PictureBox {Image=Icon.ToBitmap(), SizeMode=PictureBoxSizeMode.CenterImage,
                Width=480,Height=50,Top=3};
            var title = new Label {Text=Program.Name,Font=new Font(Font.FontFamily,18,FontStyle.Bold),
                ForeColor=Color.FromArgb(26,39,78),TextAlign=ContentAlignment.MiddleCenter,
                Width=480,Height=43,Top=58};
            hint.SetBounds(5,104,470,46);
            hint.TextAlign=ContentAlignment.MiddleCenter;
            hint.ForeColor=Color.FromArgb(72,87,115);
            hint.Text="正在连接自习室…";
            retry.SetBounds(180,161,120,36);
            retry.Text="重新连接";
            retry.FlatStyle=FlatStyle.Flat;
            retry.FlatAppearance.BorderSize=0;
            retry.ForeColor=Color.White;
            retry.BackColor=Color.FromArgb(67,56,202);
            retry.Visible=false;
            retry.Click+=async delegate { await Connect(); };
            card.Controls.AddRange(new Control[]{logo,title,hint,retry});
            splash.Controls.Add(card);
            splash.Resize+=delegate { card.Left=(splash.Width-card.Width)/2;card.Top=(splash.Height-card.Height)/2; };
            Controls.Add(splash);
            Controls.Add(view);
            splash.BringToFront();
            Shown+=async delegate {
                if(WindowState==FormWindowState.Normal)restoredSize=Size;
                await Connect();
            };
        }

        private void ToggleFull() {
            if(!full) {
                windowed=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
                previousState=WindowState;
                full=true;
                WindowState=FormWindowState.Normal;
                FormBorderStyle=FormBorderStyle.None;
                WindowState=FormWindowState.Maximized;
            } else {
                full=false;
                WindowState=FormWindowState.Normal;
                FormBorderStyle=FormBorderStyle.Sizable;
                WindowState=previousState;
                if(previousState==FormWindowState.Normal)Bounds=windowed;
            }
            ReportWindow();
        }
        private void TogglePin() {
            TopMost=!TopMost;
            Text=WindowLabel();
            ReportWindow();
        }
        protected override bool ProcessCmdKey(ref Message msg, Keys keys) {
            if(keys==Keys.F11 || (keys==Keys.Escape && full)){ToggleFull();return true;}
            if(keys==Keys.F8){TogglePin();return true;}
            if(keys==Keys.F5){Reload();return true;}
            if(keys==(Keys.Control|Keys.W)){Close();return true;}
            return base.ProcessCmdKey(ref msg,keys);
        }
        private void Go(string url) {
            if(view.CoreWebView2!=null) view.CoreWebView2.Navigate(url);
        }
        private async void Reload() {
            if(splash.Visible || Host.IsLocal) await Connect();
            else if(view.CoreWebView2!=null) view.Reload();
        }
        private void Error(string text) {
            if(IsDisposed) return;
            if(full) ToggleFull();
            UseAppTitle(false);
            hint.Text=text;
            splash.Visible=true;
            splash.BringToFront();
            retry.Visible=true;
            Text=Program.Name+"  ·  连接未就绪";
        }
        private static string RuntimeFolder() {
            // Use the project's signed Microsoft runtime only while the system
            // runtime is older. Other computers keep their own Evergreen install.
            var folder=Host.LocalRuntime;
            if(folder==null) return null;
            try {
                string system=CoreWebView2Environment.GetAvailableBrowserVersionString();
                if(CoreWebView2Environment.CompareBrowserVersions(system,Host.LocalVersion)>=0)
                    return null;
            } catch(WebView2RuntimeNotFoundException) { }
            return folder;
        }
        private async Task Connect() {
            if(busy || IsDisposed) return;
            busy=true;
            try {
                hint.Text="正在连接自习室…";
                retry.Visible=false;
                Text=Program.Name+"  ·  正在连接";
                if(engine==null) {
                    if(!loaderReady) {
                        CoreWebView2Environment.SetLoaderDllFolderPath(Program.PrepareLoader());
                        loaderReady=true;
                    }
                    var options=new CoreWebView2EnvironmentOptions();
                    options.AdditionalBrowserArguments="--disk-cache-dir=\"" + Path.Combine(Program.Cache,"WebCache") + "\"";
                    engine=await CoreWebView2Environment.CreateAsync(RuntimeFolder(), Program.Profile, options);
                }
                if(IsDisposed) return;
                if(view.CoreWebView2==null) {
                    await Setup(view, this);
                    view.CoreWebView2.NavigationCompleted+=OnLoaded;
                    view.CoreWebView2.ProcessFailed+=delegate(object s,CoreWebView2ProcessFailedEventArgs e) {
                        if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)
                            Error("学习窗口已停止响应，请重新连接。");
                        if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited)
                            Error("网页组件已经退出，请关闭并重新打开客户端。");
                    };
                }
                var chosen=await Host.ChooseEndpoint(s=>{if(!IsDisposed)hint.Text=s;},()=>IsDisposed);
                if(IsDisposed)return;
                Go(chosen);
            } catch(WebView2RuntimeNotFoundException) {
                Error("请从微软官网下载并安装 Microsoft Edge WebView2 运行时，再打开自习室。");
            } catch(TimeoutException e) {
                Error(e.Message);
            } catch(Exception e) {
                Error("启动未完成。请检查网络和 WebView2 运行时。\n"+e.GetType().Name+" · "+e.HResult.ToString("X"));
            } finally { busy=false; }
        }
        private void OnLoaded(object sender,CoreWebView2NavigationCompletedEventArgs e) {
            if(IsDisposed) return;
            if(!e.IsSuccess && e.WebErrorStatus==CoreWebView2WebErrorStatus.OperationCanceled) return;
            if(e.HttpStatusCode>=500) {
                Error("自习室服务暂时不可用（HTTP "+e.HttpStatusCode+"）。请稍后重试。");
                return;
            }
            if(!e.IsSuccess && e.HttpStatusCode!=401 && e.HttpStatusCode!=429) {
                string reason=e.WebErrorStatus.ToString();
                if(reason.Contains("Certificate"))
                    Error("网站证书未通过验证。请检查系统时间和 WebView2 版本。\n"+reason+" · WebView2 "+engine.BrowserVersionString);
                else if(e.WebErrorStatus==CoreWebView2WebErrorStatus.HostNameNotResolved)
                    Error("无法解析自习室地址，请检查网络连接。");
                else
                    Error("暂时无法连接自习室。请检查网络后重试。\n"+reason+" · WebView2 "+engine.BrowserVersionString);
                return;
            }
            Uri address;
            routeName=Uri.TryCreate(view.CoreWebView2.Source,UriKind.Absolute,out address)&&Host.IsDirect(address)
                ? (Host.IsPortable?"  ·  本地运行":"  ·  本机直连") : "  ·  公网连接";
            splash.Hide();
            Text=WindowLabel();
            hint.Text="";
            view.Focus();
        }
        private static bool Internal(Uri url) {
            return Host.IsStudy(url);
        }
        private async Task Setup(WebView2 web,Form owner) {
            await web.EnsureCoreWebView2Async(engine);
            if(owner.IsDisposed) return;
            var core=web.CoreWebView2;
            core.Settings.UserAgent=core.Settings.UserAgent+" SainStudyDesktop/"+
                typeof(StudyWindow).Assembly.GetName().Version.ToString(3)+(Host.IsLocal?" SainLocalHost/1":"");
            if(web==view) {
                core.Settings.IsNonClientRegionSupportEnabled=true;
                core.Settings.AreDefaultContextMenusEnabled=false;
                core.WebMessageReceived+=CaptionMessage;
                core.ContentLoading+=delegate {
                    if(full) ToggleFull();
                    UseAppTitle(false);
                };
            }
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.AreHostObjectsAllowed=false;
            core.Settings.IsWebMessageEnabled=web==view;
            core.Settings.IsPasswordAutosaveEnabled=false;
            core.Settings.IsGeneralAutofillEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.NavigationStarting+=delegate(object sender, CoreWebView2NavigationStartingEventArgs e) {
                Uri target;
                if(e.Uri!="about:blank" && (!Uri.TryCreate(e.Uri,UriKind.Absolute,out target) || !Internal(target)))
                    e.Cancel=true;
            };
            core.PermissionRequested+=delegate(object sender, CoreWebView2PermissionRequestedEventArgs e) {
                Uri target;
                if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out target) || !Internal(target)
                   || e.PermissionKind!=CoreWebView2PermissionKind.Microphone)
                    e.State=CoreWebView2PermissionState.Deny;
                // The normal WebView2 consent dialog handles microphone requests.
            };
            core.NewWindowRequested+=async delegate(object sender,CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled=true;
                Uri target;
                if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out target)||(!Host.IsDirect(target)&&target.Scheme!=Uri.UriSchemeHttps)) return;
                if(!Internal(target) || (Host.IsPortable && target.Scheme==Uri.UriSchemeHttps)) {
                    if(e.IsUserInitiated) {
                        try { Process.Start(new ProcessStartInfo(target.AbsoluteUri){UseShellExecute=true}); }
                        catch { MessageBox.Show(owner,"无法打开外部网页。",Program.Name); }
                    }
                    return;
                }
                var reading=new Form {Text="教材与练习 · "+Program.Name, Icon=Icon, Size=new Size(960,780),
                    StartPosition=FormStartPosition.CenterParent, MinimumSize=new Size(520,400)};
                var document=new WebView2 {Dock=DockStyle.Fill};
                reading.Controls.Add(document);
                reading.Show(this);
                try {
                    await Setup(document,reading);
                    if(!reading.IsDisposed) document.CoreWebView2.Navigate(target.AbsoluteUri);
                } catch {
                    if(!reading.IsDisposed) { reading.Close(); MessageBox.Show(this,"教材打开失败，请重新登录后再试。",Program.Name); }
                }
            };
        }
    }
}
