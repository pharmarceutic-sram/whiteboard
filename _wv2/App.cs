// 白板 · WebView2 桌面宿主
// 内嵌页面 → 写 www/index.html → 虚拟主机映射 → 导航。不起服务器、不占端口。
using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Program
{
    static string _html;
    static string _baseDir;
    static string _dataRoot;
    static string _logPath;

    // ---- DPI 感知: 不声明的话, 系统会把整个窗口当位图拉伸, 字和 UI 都会糊 ----
    [DllImport("user32.dll")]
    static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    static void EnableDpiAwareness()
    {
        // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { }
        try { SetProcessDPIAware(); } catch { }
    }

    static void Log(string m)
    {
        try { File.AppendAllText(_logPath, DateTime.Now.ToString("HH:mm:ss.fff") + "  " + m + Environment.NewLine); } catch { }
    }

    [STAThread]
    static void Main(string[] args)
    {
        EnableDpiAwareness();
        Application.SetCompatibleTextRenderingDefault(false);

        _baseDir = AppDomain.CurrentDomain.BaseDirectory;
        // 运行时数据放在用户目录, 不污染程序所在文件夹(便于放进 git 仓库)
        _dataRoot = _baseDir;
        try { Directory.CreateDirectory(_dataRoot); } catch { }
        _logPath = Path.Combine(_dataRoot, "launch.log");
        try { File.Delete(_logPath); } catch { }
        Log("start");

        // ---- 读内嵌页面 ----
        try
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("board.html"))
            {
                if (s == null) { Log("缺少内嵌资源"); return; }
                using (var ms = new MemoryStream())
                {
                    s.CopyTo(ms);
                    _html = Encoding.UTF8.GetString(ms.ToArray());
                }
            }
            Log("html len=" + _html.Length);
        }
        catch (Exception e) { Log("读资源失败: " + e.Message); return; }

        // ---- 写站点目录(虚拟主机映射的根) ----
        string www = Path.Combine(_baseDir, "www");
        try
        {
            Directory.CreateDirectory(www);
            File.WriteAllText(Path.Combine(www, "index.html"), _html, new UTF8Encoding(false));
            Log("www=" + www);
        }
        catch (Exception e) { Log("写 www 失败: " + e.Message); }

        Application.EnableVisualStyles();

        var form = new Form();
        form.Text = "白板";
        form.AutoScaleMode = AutoScaleMode.Dpi;
        // 窗口按逻辑像素开: 高 DPI 下系统会按缩放换算, 不会拉伸位图
        form.Width = 1440;
        form.Height = 920;
        form.MinimumSize = new Size(880, 560);
        form.StartPosition = FormStartPosition.CenterScreen;
        form.BackColor = Color.White;

        var wv = new WebView2();
        wv.Dock = DockStyle.Fill;
        form.Controls.Add(wv);

        form.Load += async (s, e) =>
        {
            try
            {
                string udf = Path.Combine(_baseDir, "白板数据");
                Directory.CreateDirectory(udf);
                var env = await CoreWebView2Environment.CreateAsync(null, udf, null);
                await wv.EnsureCoreWebView2Async(env);
                var core = wv.CoreWebView2;

                // 关掉一切"浏览器感": 右键菜单、开发者工具、状态栏、浏览器快捷键
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsSwipeNavigationEnabled = false;

                // 用虚拟主机提供页面: 有正常的 origin, IndexedDB/localStorage 都可用
                core.SetVirtualHostNameToFolderMapping(
                    "board.local", www, CoreWebView2HostResourceAccessKind.Allow);
                core.Navigate("https://board.local/index.html");
                Log("navigated");

                // 记录一下实际 DPR, 便于确认 DPI 感知是否生效
                await System.Threading.Tasks.Task.Delay(1500);
                try
                {
                    var r = await core.ExecuteScriptAsync(
                        "window.devicePixelRatio + '|' + window.innerWidth + 'x' + window.innerHeight + '|' + document.getElementById('base').width");
                    Log("dpr=" + r);
                }
                catch (Exception ex2) { Log("dpr probe fail: " + ex2.Message); }
            }
            catch (Exception ex)
            {
                Log("WebView2 初始化失败: " + ex.Message);
                MessageBox.Show(
                    "无法初始化 WebView2 运行时。\n\n请安装 Microsoft Edge WebView2 Runtime 后重试。\n\n" + ex.Message,
                    "白板", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        };

        // F11 全屏切换
        form.KeyPreview = true;
        form.KeyDown += (s, e) =>
        {
            if (e.KeyCode == Keys.F11)
            {
                form.FormBorderStyle = form.FormBorderStyle == FormBorderStyle.None
                    ? FormBorderStyle.Sizable : FormBorderStyle.None;
                form.WindowState = form.WindowState == FormWindowState.Maximized
                    ? FormWindowState.Normal : FormWindowState.Maximized;
                e.Handled = true;
            }
        };

        Application.Run(form);
        Log("exit");
    }
}


