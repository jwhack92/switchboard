// Switchboard.exe — the icon you pin to the taskbar.
//
// Two jobs, both of which a shortcut alone gets wrong:
//
// 1. NO CONSOLE, EVER. Electron inherits whatever console its parent has, and
//    electron-log writes to it at debug level in dev builds. Launching from a
//    terminal therefore dumps Switchboard's log into that terminal — which
//    scrambles any full-screen TUI running there (Claude Code included).
//    /target:winexe plus CREATE_NO_WINDOW + a detached process group means the
//    child is never attached to a console at all.
//
// 2. Taskbar identity. Windows keys an app's taskbar button off its executable.
//    A shortcut straight to electron.exe pins as "Electron", with Electron's
//    icon, grouped with every other Electron app. This exe carries Switchboard's
//    own name and icon, and main.js calls app.setAppUserModelId with the same
//    id that electron-builder uses, so the pinned button and the running window
//    are one and the same.
//
// And as "npm start" does, it lets scripts/update-at-start.js install a released
// version first. Whatever becomes of that, the app starts.
//
// Built by scripts/build-launcher.ps1 with the C# compiler that ships in every
// Windows install — no toolchain to set up. git does not carry the exe: the app
// makes it anew when this file is newer (launcher-exe.js).

using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

[assembly: AssemblyTitle("Switchboard")]
[assembly: AssemblyProduct("Switchboard")]
[assembly: AssemblyDescription("Browse, search and manage CLI coding sessions")]

static class SwitchboardLauncher
{
    const string Caption = "Switchboard";

    // The limits of update-at-start.js are 8 s for the network and 25 s for its looks at the
    // folder. Later than this it hangs.
    const int LookMs = 45000;
    // It writes files as long as .git\switchboard-update.json is there: 2 minutes for that,
    // or 3 for another start that is at it, and the time to put them back.
    const int WriteMs = 300000;
    const int BundleMs = 120000;

    [STAThread]
    static int Main(string[] args)
    {
        try { return Run(args); }
        catch (Exception ex)
        {
            MessageBox.Show("Could not start Switchboard.\n\n" + ex.Message,
                Caption, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static int Run(string[] args)
    {
        // scripts/Switchboard.exe → repo root is one level up.
        string exeDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        string repo = Path.GetFullPath(Path.Combine(exeDir, ".."));

        string electron = Path.Combine(repo, @"node_modules\electron\dist\electron.exe");
        if (!File.Exists(electron))
        {
            MessageBox.Show(
                "Electron is not installed in this checkout.\n\nRun 'npm install' in:\n" + repo,
                Caption, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        if (!File.Exists(Path.Combine(repo, "main.js")))
        {
            MessageBox.Show("main.js not found in:\n" + repo, Caption,
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        RunUpdate(repo, electron);
        // With it Electron would start as Node, and nothing would open.
        Environment.SetEnvironmentVariable("ELECTRON_RUN_AS_NODE", null);

        // The renderer needs public/codemirror-bundle.js, which npm start builds,
        // and diagram-bundle.js for diagrams; one command makes both.
        // Only build them when one is missing, so launching stays instant.
        string bundle = Path.Combine(repo, @"public\codemirror-bundle.js");
        string diagrams = Path.Combine(repo, @"public\diagram-bundle.js");
        if (!File.Exists(bundle) || !File.Exists(diagrams)) RunBundler(repo);

        string argline = "\".\"";
        foreach (string a in args) argline += " " + Quote(a);

        // UseShellExecute = true is load-bearing, and the reason is subtle.
        //
        // The obvious way to keep Electron's output out of our console is to
        // redirect its stdio. That is WRONG here: redirecting creates pipes
        // owned by THIS process, and this process exits immediately after
        // spawning. The read ends close, and Electron's next write to stdout —
        // electron-log's console transport, which fires on any log.info — gets
        //     Error: EPIPE: broken pipe, write
        // as an uncaught exception in the main process, killing the app with a
        // modal error dialog. Draining with BeginOutputReadLine does not help:
        // those readers die with this process too.
        //
        // ShellExecute instead launches Electron the way Explorer does: it
        // inherits no console and no stdio handles from us at all, so there is
        // no pipe to break and nothing to leak into a terminal. This is exactly
        // the double-click-from-Explorer path, which is known good.
        // WindowStyle stays Normal. With UseShellExecute the style is passed to
        // the target as its initial SW_ command, so Hidden here does not
        // suppress a console (there is none) — it tells Electron to bring its
        // window up hidden, and you get a running app with nothing on screen.
        var psi = new ProcessStartInfo(electron, argline)
        {
            WorkingDirectory = repo,
            UseShellExecute = true,
            WindowStyle = ProcessWindowStyle.Normal,
        };

        Process.Start(psi);
        return 0;
    }

    // Installs a released version, with Electron as Node: no other Node is needed.
    static void RunUpdate(string repo, string electron)
    {
        string script = Path.Combine(repo, @"scripts\update-at-start.js");
        string writes = Path.Combine(repo, @".git\switchboard-update.json");
        try
        {
            if (!File.Exists(script) || IsRunning(repo)) return;
            Environment.SetEnvironmentVariable("ELECTRON_RUN_AS_NODE", "1");
            var clock = Stopwatch.StartNew();
            using (Process step = StartHidden(electron, Quote(script), repo))
            {
                while (!step.WaitForExit(100))
                {
                    if (clock.ElapsedMilliseconds < LookMs) continue;
                    // Ended, it cannot begin to write under the app. While files are written it
                    // is waited for, and never ended: the app would load half of each version.
                    if (!File.Exists(writes)) { step.Kill(); return; }
                    if (clock.ElapsedMilliseconds >= WriteMs) return;
                }
            }
        }
        catch (Exception) { }   // the version that is there starts
    }

    // Whether the app runs. The script looks at the same file and would change nothing then, but
    // it takes a second to start, and a click on the icon has to bring the window up at once.
    // Chromium keeps the file open for as long as it runs. What is not clear, the script finds out.
    static bool IsRunning(string repo)
    {
        try
        {
            string own = Environment.GetEnvironmentVariable("SWITCHBOARD_DATA_DIR");
            string data = string.IsNullOrEmpty(own)
                ? Path.Combine(Environment.GetEnvironmentVariable("APPDATA"), "switchboard")
                : Path.Combine(repo, own, "electron");
            using (File.Open(Path.Combine(data, "lockfile"), FileMode.Open, FileAccess.ReadWrite,
                FileShare.ReadWrite | FileShare.Delete)) { }
            return false;
        }
        catch (IOException ex) { return (ex.HResult & 0xFFFF) == 32; }   // ERROR_SHARING_VIOLATION
        catch (Exception) { return false; }
    }

    // No window, and no pipes: what it prints goes to a console that nobody sees. A pipe would
    // have to be read, and a program that it leaves running would hold it open.
    static Process StartHidden(string file, string args, string repo)
    {
        return Process.Start(new ProcessStartInfo(file, args)
        {
            WorkingDirectory = repo,
            UseShellExecute = false,
            CreateNoWindow = true,
        });
    }

    static void RunBundler(string repo)
    {
        string npm = FindOnPath("npm.cmd") ?? FindOnPath("npm.exe");
        if (npm == null) return;   // let Electron fail visibly instead
        try { StartHidden(npm, "run bundle:codemirror", repo).WaitForExit(BundleMs); }
        catch (Exception) { }
    }

    static string FindOnPath(string file)
    {
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in path.Split(';'))
        {
            if (dir.Length == 0) continue;
            try
            {
                string full = Path.Combine(dir, file);
                if (File.Exists(full)) return full;
            }
            catch (Exception) { }
        }
        return null;
    }

    static string Quote(string s) { return "\"" + s.Replace("\"", "\\\"") + "\""; }
}
