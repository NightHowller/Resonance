using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;
[assembly: AssemblyTitle("Resonance Music")]
[assembly: AssemblyVersion("2.2.0.0")]
static class Setup {
    const string RegistryPath=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\ResonanceNext";
#if QA
    static readonly string Home=Environment.GetEnvironmentVariable("RESONANCE_QA");
    static readonly string Menu=Path.Combine(Home,"Menu");
#else
    static readonly string Home=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Menu=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
#endif
    static readonly string Root=Path.Combine(Home,"Programs","ResonanceNext");
    static readonly string Link=Path.Combine(Menu,"Resonance Music.lnk");
    static readonly string Pointer=Path.Combine(Root,"current.txt");
    static string Current(){
        if(!File.Exists(Pointer))return null;
        Guid id=Guid.ParseExact(File.ReadAllText(Pointer),"N");
        return Path.Combine(Root,"app-"+id.ToString("N"));
    }
    static void Empty(string dir){
        foreach(var d in Directory.GetDirectories(dir))if((File.GetAttributes(d)&FileAttributes.ReparsePoint)==0)Empty(d);
        if(Directory.GetFileSystemEntries(dir).Length==0)Directory.Delete(dir);
    }
    static void RemoveVersion(string folder){
        if(folder==null||!Directory.Exists(folder))return;
        string full=Path.GetFullPath(folder);
        if(Path.GetDirectoryName(full)!=Root||!Path.GetFileName(full).StartsWith("app-")||
          !File.Exists(Path.Combine(full,"ResonanceDesk.exe"))||
          (File.GetAttributes(full)&FileAttributes.ReparsePoint)!=0)throw new IOException("Unrecognized installation.");
        foreach(string name in File.ReadAllLines(Path.Combine(full,"resonance.install"))){
            string file=Path.GetFullPath(Path.Combine(full,name));
            if(!file.StartsWith(full+Path.DirectorySeparatorChar,StringComparison.Ordinal))throw new IOException();
            for(var parent=Directory.GetParent(file);parent.FullName!=full;parent=parent.Parent)
                if(parent.Exists&&(parent.Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException("Unexpected link.");
            File.Delete(file);
        }
        File.Delete(Path.Combine(full,"resonance.install"));
        Empty(full);
    }
    static dynamic Shortcut(){
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        return shell.CreateShortcut(Link);
    }
    static void Install(){
        string old=Current(),id=Guid.NewGuid().ToString("N");
        string folder=Path.Combine(Root,"app-"+id);
        Directory.CreateDirectory(Menu);
        if(File.Exists(Link)&&!String.Equals((string)Shortcut().TargetPath,Path.Combine(old??Root,"ResonanceDesk.exe"),StringComparison.OrdinalIgnoreCase))
            throw new IOException("A different Resonance Music shortcut already exists.");
        Directory.CreateDirectory(folder);
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
        using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)){
            zip.ExtractToDirectory(folder);
            using(var writer=new StreamWriter(Path.Combine(folder,"resonance.install")))
                foreach(var file in zip.Entries)if(file.Name!="")writer.WriteLine(file.FullName);
        }
        string target=Path.Combine(folder,"ResonanceDesk.exe");
        if(!File.Exists(Path.Combine(folder,"ui","index.html"))||!File.Exists(target))throw new IOException("Incomplete installer.");
        string temp=Pointer+"."+id;
        File.WriteAllText(temp,id);
        dynamic shortcut=Shortcut();
        shortcut.TargetPath=target;shortcut.WorkingDirectory=folder;
        shortcut.Description="Resonance local music";shortcut.IconLocation=target+",0";shortcut.Save();
#if !QA
        using(var key=Registry.CurrentUser.CreateSubKey(RegistryPath)){
            key.SetValue("DisplayName","Resonance Music");key.SetValue("DisplayVersion","2.2.0");
            key.SetValue("DisplayIcon",target);key.SetValue("InstallLocation",folder);
            key.SetValue("UninstallString","\""+Path.Combine(folder,"Uninstall.exe")+"\"");
            key.SetValue("NoModify",1);key.SetValue("NoRepair",1);
        }
#endif
        if(File.Exists(Pointer))File.Replace(temp,Pointer,null);else File.Move(temp,Pointer);
        RemoveVersion(old);
#if !QA
        if(Confirm("Installed Resonance Music. Open it now?"))Process.Start(target);
#endif
    }
    static bool Confirm(string text){return MessageBox.Show(text,"Resonance Setup",MessageBoxButtons.YesNo)==DialogResult.Yes;}
    static void Uninstall(){
        string folder=Current();
        if(folder==null)return;
        if(File.Exists(Link)&&String.Equals((string)Shortcut().TargetPath,Path.Combine(folder,"ResonanceDesk.exe"),StringComparison.OrdinalIgnoreCase))File.Delete(Link);
        RemoveVersion(folder);File.Delete(Pointer);
#if !QA
        Registry.CurrentUser.DeleteSubKeyTree(RegistryPath,false);
#endif
        if(Directory.GetFileSystemEntries(Root).Length==0)Directory.Delete(Root);
    }
    [STAThread] static int Main(string[] args){
        Application.EnableVisualStyles();
        try{
#if UNINSTALL
            if(args.Length==0){
#if !QA
                if(!Confirm("Remove Resonance Music? Your library and settings will be kept."))return 0;
#endif
                // A locked-down TEMP may disallow executable copies. Keep the
                // helper under this profile and outside the version being removed.
                var staging=Directory.CreateDirectory(Path.Combine(Home,"ResonanceNext","Temp")).FullName;
                var temp=Path.Combine(staging,"Resonance-Remove-"+Guid.NewGuid().ToString("N")+".exe");
                File.Copy(Application.ExecutablePath,temp);
                Process.Start(new ProcessStartInfo(temp,"finish "+Process.GetCurrentProcess().Id){WorkingDirectory=staging,UseShellExecute=false});
                return 0;
            }
            if(args.Length!=2||args[0]!="finish")return 1;
            try{Process.GetProcessById(Int32.Parse(args[1])).WaitForExit(5000);}catch(ArgumentException){}
#else
#if !QA
            if(!Confirm("Install Resonance Music 2.2.0 for this account? Existing library data will be kept."))return 0;
#endif
#endif
            using(var setup=new Mutex(false,@"Local\ResonanceNextSetup")){
                if(!setup.WaitOne(0))throw new IOException("Another setup is running.");
                try{
                    Mutex running;
                    if(Mutex.TryOpenExisting(@"Local\ResonanceNextDesktop",out running)){
                        running.Dispose();throw new IOException("Close Resonance Music and try again.");
                    }
#if UNINSTALL
                    Uninstall();
#else
                    Install();
#endif
                }finally{setup.ReleaseMutex();}
            }
            return 0;
        }catch(Exception e){
#if QA
            File.WriteAllText(Path.Combine(Home,"error.log"),e.ToString());
#else
            MessageBox.Show(e.Message,"Resonance Setup",MessageBoxButtons.OK,MessageBoxIcon.Error);
#endif
            return 1;
        }
    }
}


