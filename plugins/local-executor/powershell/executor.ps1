# Windows PowerShell 5.1 降级实现，不下载二进制程序或第三方模块。
param(
    [Parameter(Mandatory=$true)][string]$Origin,
    [string]$Cwd = (Get-Location).Path,
    [int]$Port = 0,
    [string]$ListenAddress = '127.0.0.1',
    [string]$PublicUrl = '',
    [string]$Token = '',
    [ValidateSet('zh-CN','en-US')][string]$Language = 'en-US'
)
$ErrorActionPreference = 'Stop'
if ($Token -and $Token -cnotmatch '\A[A-Za-z0-9_-]+\z') { throw 'Token must contain only letters, digits, underscores or hyphens.' }
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$originUri = [Uri]$Origin
if ($originUri.Scheme -notin @('http','https') -or $originUri.UserInfo -or $originUri.AbsolutePath -ne '/' -or $originUri.Query -or $originUri.Fragment) { throw 'Origin must be a web origin.' }
$Origin = $Origin.TrimEnd('/')
$Cwd = (Resolve-Path -LiteralPath $Cwd).ProviderPath
if (-not [IO.Directory]::Exists($Cwd)) { throw 'Working directory must be a filesystem directory.' }
if ($Port -lt 0 -or $Port -gt 65535) { throw 'Invalid port.' }
$listenIp = $null
if ($ListenAddress -notmatch '^[0-9a-fA-F:.]+$' -or -not [Net.IPAddress]::TryParse($ListenAddress, [ref]$listenIp)) { throw 'ListenAddress must be an IPv4 or IPv6 address.' }
if ($listenIp.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetwork -and $ListenAddress -cne $listenIp.ToString()) { throw 'Use a full dotted IPv4 address.' }
$ListenAddress = $listenIp.ToString()
$wildcard = $ListenAddress -in @('0.0.0.0','::')
if ($listenIp.IsIPv6Multicast -or ($listenIp.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetwork -and $listenIp.GetAddressBytes()[0] -ge 224)) { throw 'ListenAddress must be a local unicast or wildcard IP address.' }
if ($PublicUrl) {
    $publicUri = [Uri]$PublicUrl
    if (-not $publicUri.IsAbsoluteUri -or $publicUri.Scheme -notin @('http','https') -or -not $publicUri.Host -or $publicUri.UserInfo -or $publicUri.Query -or $publicUri.Fragment -or $publicUri.Host -in @('0.0.0.0','[::]') -or $publicUri.Port -eq 0 -or $publicUri.Authority.Contains('%')) { throw 'PublicUrl must be a reachable HTTP(S) URL without credentials, query or fragment.' }
    $PublicUrl = $publicUri.GetLeftPart([UriPartial]::Path).TrimEnd('/')
}
if ($wildcard -and -not $PublicUrl) { throw 'PublicUrl is required when listening on all interfaces.' }


# 使用系统作业对象管理任务进程树。先创建挂起进程并加入作业，
# 再执行用户命令，避免后台子进程抢先脱离任务管理。
# 启动入口使用独立进程，辅助类型无需保留旧版本或重复加载。
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
// 终端日志只是结果副本，独立线程和有界队列避免慢终端阻塞请求及输出采集。
public static class ExecutorTerminalLog {
    // 语言只作用于执行器日志，命令输出和协议状态保持原样。
    public static string Language = "en-US";
    public static string Text(string chinese, string english, params object[] args) {
        return String.Format(Language == "zh-CN" ? chinese : english, args);
    }
    public static string StatusText(string status) {
        if(Language != "zh-CN") return status;
        switch(status) {
            case "running": return "运行中";
            case "completed": return "已完成";
            case "failed": return "失败";
            case "cancelled": return "已取消";
            case "unknown": return "未知";
            default: return status;
        }
    }
    static readonly object gate=new object();
    static readonly Queue<string> pending=new Queue<string>();
    const int Limit=262144;
    static int pendingChars;
    static long droppedChars;
    static bool writing;
    static ExecutorTerminalLog() {
        var worker=new Thread(WriteLoop); worker.IsBackground=true; worker.Start();
    }
    public static void Append(string text) {
        lock(gate) {
            if(text.Length>Limit) { droppedChars+=text.Length-Limit; text=text.Substring(text.Length-Limit); }
            while(pending.Count>0 && pendingChars+text.Length>Limit) {
                string removed=pending.Dequeue(); pendingChars-=removed.Length; droppedChars+=removed.Length;
            }
            pending.Enqueue(text); pendingChars+=text.Length; Monitor.PulseAll(gate);
        }
    }
    static void WriteLoop() {
        while(true) {
            string text; long dropped;
            lock(gate) {
                while(pending.Count==0) Monitor.Wait(gate);
                text=pending.Dequeue(); pendingChars-=text.Length;
                dropped=droppedChars; droppedChars=0; writing=true;
            }
            try {
                if(dropped>0) Console.Error.WriteLine(Text("[Executor] 终端日志积压，已省略 {0} 字符；任务输出请以接口缓存为准。", "[Executor] Terminal log backlog: omitted {0} characters; use the API buffer for task output.", dropped));
                Console.Error.Write(text); Console.Error.Flush();
            } catch(IOException) {} catch(ObjectDisposedException) {} catch(EncoderFallbackException) {}
            finally { lock(gate) { writing=false; Monitor.PulseAll(gate); } }
        }
    }
    public static bool Flush(int milliseconds) {
        var clock=System.Diagnostics.Stopwatch.StartNew();
        lock(gate) {
            while(pending.Count>0 || writing) {
                long left=milliseconds-clock.ElapsedMilliseconds;
                if(left<=0) return false;
                Monitor.Wait(gate,(int)left);
            }
            return true;
        }
    }
}
public sealed class ExecutorTask : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Security { public int size; public IntPtr descriptor; public int inherit; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Startup {
        public int cb; public string reserved, desktop, title;
        public int x,y,xSize,ySize,xChars,yChars,fill,flags; public short show,reservedSize;
        public IntPtr reservedPtr, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process, thread; public uint pid, tid; }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimit {
        public long processTime,jobTime; public uint flags; public UIntPtr minSet,maxSet;
        public uint processLimit; public UIntPtr affinity; public uint priority,scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong r,w,o,rb,wb,ob; }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimit {
        public BasicLimit basic; public IoCounters io; public UIntPtr processMemory,jobMemory,peakProcess,peakJob;
    }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
        public long userTime,kernelTime,periodUserTime,periodKernelTime;
        public uint pageFaults,totalProcesses,activeProcesses,terminatedProcesses;
    }
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CreatePipe(out IntPtr read,out IntPtr write,ref Security attr,int size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetHandleInformation(IntPtr h,uint mask,uint flags);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateFile(string name,uint access,uint share,ref Security attr,uint disposition,uint flags,IntPtr template);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref Startup si,out ProcessInfo pi);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attr,string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job,int kind,ref ExtendedLimit info,uint size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport("kernel32.dll")] static extern bool QueryInformationJobObject(IntPtr job,int kind,out Accounting info,uint size,IntPtr returnedLength);
    [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process,uint code);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle,out uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    readonly object gate = new object(); readonly StringBuilder output = new StringBuilder();
    IntPtr job, process; Thread reader; long outputStart; string stopReason;
    public string Id, Command, Cwd, Fingerprint, Shell, ScriptPath;
    public string Lifecycle = "task";
    public string Status = "queued", Error = "";
    public int? ExitCode; public bool Truncated, DecodingLoss; public double CreatedAt;
    int outputChars;
    const int Limit = 262144;
    bool completionLogged, processExited, outputFinished, readerStarted, scopeUnconfirmed;
    void Log(string text) {
        if(String.IsNullOrEmpty(text)) return;
        ExecutorTerminalLog.Append("["+Id+"] "+text+(text.EndsWith("\n") ? "" : "\n"));
    }
    void LogCompletion() {
        if(completionLogged) return;
        completionLogged=true;
        Log(ExecutorTerminalLog.Text("执行结束 | 状态: {0} | 退出码: {1}{2}", "Finished | Status: {0} | Exit code: {1}{2}", ExecutorTerminalLog.StatusText(Status), ExitCode, String.IsNullOrEmpty(Error) ? "" : " | "+Error));
    }
    public void Start(string application, string arguments) {
        Log(ExecutorTerminalLog.Text("开始执行 | Shell: {0} | 目录: {1}\n{2}", "Started | Shell: {0} | Directory: {1}\n{2}", Shell, Cwd, Command));
        IntPtr read=IntPtr.Zero,write=IntPtr.Zero,input=IntPtr.Zero;
        Stream outputStream=null;
        ProcessInfo pi = new ProcessInfo();
        var security = new Security { size=Marshal.SizeOf(typeof(Security)), inherit=1 };
        try {
            job=CreateJobObject(IntPtr.Zero,null);
            var limits=new ExtendedLimit(); limits.basic.flags=0x2000;
            if(job==IntPtr.Zero || !SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(ExtendedLimit)))) throw new Exception("Cannot create process job");
            if(!CreatePipe(out read,out write,ref security,0) || !SetHandleInformation(read,1,0)) throw new Exception("Cannot create output pipe");
            input=CreateFile("NUL",0x80000000,3,ref security,3,0,IntPtr.Zero);
            if(input==new IntPtr(-1)) throw new Exception("Cannot open NUL");
            var si=new Startup { cb=Marshal.SizeOf(typeof(Startup)), flags=0x100,input=input,output=write,error=write };
            var args=new StringBuilder("\""+application+"\" "+arguments);
            if(!CreateProcess(application,args,IntPtr.Zero,IntPtr.Zero,true,0x08000004,IntPtr.Zero,Cwd,ref si,out pi)) throw new Exception("Cannot start shell: "+Marshal.GetLastWin32Error());
            process=pi.process;
            if(!AssignProcessToJobObject(job,process)) throw new Exception("Cannot assign process job");
            if(ResumeThread(pi.thread)==0xffffffff) throw new Exception("Cannot resume task");
            Status="running";
            outputStream=new FileStream(new SafeFileHandle(read,true),FileAccess.Read,4096,false); read=IntPtr.Zero;
            reader=new Thread(()=>ReadOutput(outputStream)); reader.IsBackground=true; reader.Start(); readerStarted=true;
        } catch(Exception e) {
            Error=e.Message; Status="failed";
            if(process!=IntPtr.Zero) { TerminateProcess(process,1); CloseHandle(process); process=IntPtr.Zero; }
            Kill();
            while(ActiveProcesses()>0) Thread.Sleep(20);
            CloseJob();
            if(!readerStarted && outputStream!=null) outputStream.Dispose();
            CleanupScript(); LogCompletion();
        }
        finally {
            if(pi.thread!=IntPtr.Zero) CloseHandle(pi.thread);
            if(write!=IntPtr.Zero) CloseHandle(write);
            if(read!=IntPtr.Zero) CloseHandle(read);
            if(input!=IntPtr.Zero && input!=new IntPtr(-1)) CloseHandle(input);
        }
    }
    // 由解码器报告真实非法字节；用户本来输出的替换字符不会被误判。
    sealed class OutputFallback : DecoderFallback {
        public bool Loss;
        public override int MaxCharCount { get { return 1; } }
        public override DecoderFallbackBuffer CreateFallbackBuffer() { return new Buffer(this); }
        sealed class Buffer : DecoderFallbackBuffer {
            readonly OutputFallback owner;
            readonly DecoderFallbackBuffer replacement=new DecoderReplacementFallback("\uFFFD").CreateFallbackBuffer();
            public Buffer(OutputFallback value) { owner=value; }
            public override bool Fallback(byte[] bytes,int index) { owner.Loss=true; return replacement.Fallback(bytes,index); }
            public override char GetNextChar() { return replacement.GetNextChar(); }
            public override bool MovePrevious() { return replacement.MovePrevious(); }
            public override int Remaining { get { return replacement.Remaining; } }
            public override void Reset() { replacement.Reset(); }
        }
    }
    void ReadOutput(Stream stream) {
        var fallback=new OutputFallback(); var decoder=new UTF8Encoding(false,false).GetDecoder(); decoder.Fallback=fallback;
        byte[] bytes=new byte[4096]; char[] chars=new char[8192];
        try {
            using(stream) { int n; while((n=stream.Read(bytes,0,bytes.Length))>0) {
                lock(gate) {
                    AppendOutput(chars,decoder.GetChars(bytes,0,n,chars,0,false));
                    DecodingLoss=fallback.Loss;
                }
            }}
        } catch(Exception e) {
            lock(gate) { Error="Output collection failed; output may be incomplete: "+e.Message; Kill(); }
        } finally {
            lock(gate) {
                AppendOutput(chars,decoder.GetChars(new byte[0],0,0,chars,0,true));
                DecodingLoss=fallback.Loss;
                outputFinished=true;
            }
        }
    }
    void AppendOutput(char[] chars,int count) {
        // 容量按 Unicode 字符计数；跨读取块的代理对只计一个字符。
        for(int i=0;i<count;i++) {
            char previous=i>0 ? chars[i-1] : (output.Length>0 ? output[output.Length-1] : '\0');
            if(!Char.IsLowSurrogate(chars[i]) || !Char.IsHighSurrogate(previous)) outputChars++;
        }
        output.Append(chars,0,count);
        if(count>0) Log(new string(chars,0,count));
        int overflow=outputChars-Limit;
        if(overflow>0) {
            int removed=AdvanceCharacters(0,overflow,output.Length);
            output.Remove(0,removed); outputStart+=removed; outputChars-=overflow; Truncated=true;
        }
    }
    int AdvanceCharacters(int start,int count,int end) {
        int index=start;
        while(index<end && count-->0) {
            index+=Char.IsHighSurrogate(output[index]) && index+1<end && Char.IsLowSurrogate(output[index+1]) ? 2 : 1;
        }
        return index;
    }
    void CleanupScript() { if(!String.IsNullOrEmpty(ScriptPath)) { try { File.Delete(ScriptPath); ScriptPath=null; } catch(IOException) {} catch(UnauthorizedAccessException) {} } }
    // 终止后保留 Job 句柄，确认组内业务进程全部结束再释放控制身份。
    void Kill() { if(job!=IntPtr.Zero && !TerminateJobObject(job,1)) FailJob("Cannot terminate process job"); }
    void CloseJob() { if(job!=IntPtr.Zero) { CloseHandle(job); job=IntPtr.Zero; } }
    void FailJob(string message) {
        Error=message; scopeUnconfirmed=true; Status="unknown";
        if(job!=IntPtr.Zero) { TerminateJobObject(job,1); CloseJob(); }
    }
    int ActiveProcesses() {
        if(job==IntPtr.Zero) return scopeUnconfirmed ? -1 : 0;
        Accounting info;
        if(!QueryInformationJobObject(job,1,out info,(uint)Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero)) {
            FailJob("Cannot query process job; cleanup is unconfirmed"); return -1;
        }
        return (int)info.activeProcesses;
    }
    public void Stop(string reason) {
        lock(gate) {
            if(Status=="running" || Status=="queued" || Status=="cancelling") {
                if(stopReason==null) stopReason=reason; Status="cancelling"; Kill();
            }
        }
    }
    public void Tick() {
        lock(gate) {
            if(Status!="running" && Status!="cancelling" && Status!="unknown") return;
            if(process!=IntPtr.Zero && WaitForSingleObject(process,0)==0) {
                uint code;
                if(GetExitCodeProcess(process,out code)) ExitCode=unchecked((int)code);
                else Error="Cannot read process exit code";
                if(Lifecycle=="task") Kill();
                CloseHandle(process); process=IntPtr.Zero; processExited=true;
            }
            // HTTP 主循环不等待读线程；EOF 和解码收尾完成后才发布稳定终态。
            if(!scopeUnconfirmed && processExited && ActiveProcesses()==0 && outputFinished) {
                CloseJob();
                CleanupScript();
                Status=stopReason ?? (ExitCode==0 && String.IsNullOrEmpty(Error) ? "completed" : "failed");
                LogCompletion();
            }
        }
    }
    public object Snapshot(long cursor) { return Snapshot(cursor,5000); }
    public object Snapshot(long cursor,int maxChars) {
        lock(gate) {
            if(maxChars<1 || maxChars>20000) throw new ArgumentException("max_chars must be an integer between 1 and 20000");
            int visible=output.Length;
            if(visible>0 && Char.IsHighSurrogate(output[visible-1])) visible--;
            long total=outputStart+visible;
            if(cursor<0 || cursor>total) throw new ArgumentException("Invalid output cursor");
            long start=Math.Max(cursor,outputStart);
            if(start<total && Char.IsLowSurrogate(output[(int)(start-outputStart)])) throw new ArgumentException("Cursor splits a character");
            long end=outputStart+AdvanceCharacters((int)(start-outputStart),maxChars,visible);
            // 游标仍是不透明的 UTF-16 位置；返回数量按完整字符计算。
            return new { id=Id,status=Status,cwd=Cwd,shell=Shell,lifecycle=Lifecycle,output=output.ToString((int)(start-outputStart),(int)(end-start)),cursor=end,has_more=end<total,output_lost=cursor<outputStart,
                         exit_code=ExitCode,truncated=Truncated,decoding_loss=DecodingLoss,error=Error,created_at=CreatedAt };
        }
    }
    public void Dispose() {
        Stop("cancelled");
        if(process!=IntPtr.Zero) WaitForSingleObject(process,5000);
        Tick();
        // 错误收尾可以结束等待，但不能用超时冒充真实 EOF 或已清空的 Job。
        if(readerStarted && !reader.Join(5000)) FailJob("Output cleanup could not be confirmed");
        do { Tick(); if(Status=="running" || Status=="cancelling") Thread.Sleep(20); }
        while(Status=="running" || Status=="cancelling");
        CloseJob();
        if(process!=IntPtr.Zero) { CloseHandle(process); process=IntPtr.Zero; }
        CleanupScript(); LogCompletion();
    }
}
'@

if ($Port -eq 0) {
    $probe = New-Object Net.Sockets.TcpListener($listenIp, 0)
    $probe.Start()
    $Port = $probe.LocalEndpoint.Port
    $probe.Stop()
}
if (-not $Token) {
    $random = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($random)
    $rng.Dispose()
    $token = [Convert]::ToBase64String($random).TrimEnd('=').Replace('+','-').Replace('/','_')
}
$listenHost = if ($listenIp.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetworkV6) { "[$ListenAddress]" } else { $ListenAddress }
$listenUrl = "http://${listenHost}:$Port"
$baseUrl = if ($PublicUrl) { $PublicUrl } else { $listenUrl }
$basePath = ([Uri]$baseUrl).AbsolutePath.TrimEnd('/')
$allowedHosts = @(([Uri]$baseUrl).Authority.ToLowerInvariant())
if (([Uri]$baseUrl).IsDefaultPort) { $allowedHosts += ([Uri]$baseUrl).Host.ToLowerInvariant()+':'+([Uri]$baseUrl).Port }
if (-not $wildcard) {
    $allowedHosts += ([Uri]$listenUrl).Authority.ToLowerInvariant()
    if ($Port -eq 80) { $allowedHosts += "${listenHost}:80" }
}
$listener = New-Object Net.HttpListener
# HTTP.sys 使用前缀路由；代理入口可能采用不同 Host，使用通配前缀避免依赖公开域名解析。
# 实际请求仍必须来自指定网卡，并命中明确的 Host 白名单，不放开任意目标。
$proxyHost = $PublicUrl -and ([Uri]$baseUrl).Host -ne $listenHost
$prefixHost = if ($wildcard -or $proxyHost) { '+' } else { $listenHost }
$listener.Prefixes.Add("http://${prefixHost}:$Port/")
try { $listener.Start() } catch {
    $listener.Close()
    throw "Cannot listen on $listenUrl. Check whether this address belongs to the executor machine and whether Windows permits this HTTP prefix (URL ACL). No permissions were changed. $($_.Exception.Message)"
}
$tasks = @{}
$utf8 = New-Object Text.UTF8Encoding($false)

function ConvertTo-WindowsArgument([string]$Value) {
    # Windows argv 引用规则：引号前的反斜杠翻倍并转义引号，末尾反斜杠翻倍。
    $quoted = [regex]::Replace($Value, '(\\*)"', '$1$1\"')
    $quoted = [regex]::Replace($quoted, '(\\+)\z', '$1$1')
    return '"' + $quoted + '"'
}

function New-PowerShellTaskArguments([string]$Command) {
    # 顶层原样执行正文，让 PowerShell 自行确定最终状态和完成格式化。
    # 不追加 exit，也不读取可能由更早外部程序残留的 LASTEXITCODE。
    # 原生程序非零结果按 CLI 返回 1；需要原值时由用户显式 exit $LASTEXITCODE。
    # 初始化不调用 cmdlet，避免首次加载模块时进度和错误流尚未切换编码。
    $scriptText = '$ProgressPreference="SilentlyContinue"; [Console]::OutputEncoding = [Activator]::CreateInstance([Text.UTF8Encoding], [object[]]@($false)); $env:PYTHONIOENCODING="utf-8";' + "`n" + $Command
    # Windows PowerShell 5.1 的 EncodedCommand 即使指定 Text 也会输出错误 XML。
    return '-NoLogo -NoProfile -NonInteractive -OutputFormat Text -Command ' + (ConvertTo-WindowsArgument $scriptText)
}

function Fail-Request([int]$Status, [string]$Message) {
    $ex = New-Object Exception($Message)
    $ex.Data['HttpStatus'] = $Status
    throw $ex
}
function Send-Json($Context, [int]$Status, $Body) {
    $response = $Context.Response
    $bytes = $utf8.GetBytes((ConvertTo-Json -InputObject $Body -Depth 12 -Compress))
    $response.StatusCode = $Status
    $response.ContentType = 'application/json; charset=utf-8'
    $response.ContentLength64 = $bytes.Length
    $response.KeepAlive = $false
    $response.Headers['Cache-Control'] = 'no-store'
    $response.Headers['X-Content-Type-Options'] = 'nosniff'
    if ($Context.Request.Headers['Origin'] -ceq $Origin) {
        $response.Headers['Access-Control-Allow-Origin'] = $Origin
        $response.Headers['Vary'] = 'Origin'
        $response.Headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
        $response.Headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type'
        $response.Headers['Access-Control-Allow-Private-Network'] = 'true'
    }
    try { $response.OutputStream.Write($bytes,0,$bytes.Length) } finally { $response.Close() }
}

[ExecutorTerminalLog]::Language = $Language
[Console]::Error.WriteLine([ExecutorTerminalLog]::Text('命令执行器（PowerShell）：请保持此终端打开，按 Ctrl+C 断开连接。', 'Command executor (PowerShell): keep this terminal open. Ctrl+C disconnects.'))
[Console]::Error.WriteLine([ExecutorTerminalLog]::Text('命令使用当前用户权限执行，默认目录：{0}。执行日志在此终端显示。', 'Commands run with current user permissions. Default directory: {0}. Logs appear in this terminal.', $Cwd))
[Console]::Error.WriteLine([ExecutorTerminalLog]::Text('请将以下连接信息粘贴到 AI Agent 的执行器连接框：', 'Paste this connection into the AI Agent Executor connection dialog:'))
[Console]::Error.WriteLine([ExecutorTerminalLog]::Text('监听地址：{0}；浏览器访问地址：{1}', 'Listening: {0}; browser access: {1}', $listenUrl, $baseUrl))
[Console]::WriteLine((ConvertTo-Json -Compress @{ url=$baseUrl; token=$token }))
try {
    $pending = $listener.GetContextAsync()
    while ($listener.IsListening) {
        foreach ($task in $tasks.Values) { $task.Tick() }
        if (-not $pending.Wait(100)) { continue }
        $context = $pending.Result
        $pending = $listener.GetContextAsync()
        try {
            $request = $context.Request
            $localIp = $request.LocalEndPoint.Address
            if ($localIp.IsIPv4MappedToIPv6) { $localIp = $localIp.MapToIPv4() }
            if (-not $wildcard -and -not $localIp.Equals($listenIp)) { Fail-Request 403 'Request arrived on a different interface' }
            if (-not $request.Headers['Host'] -or $allowedHosts -notcontains $request.Headers['Host'].ToLowerInvariant() -or $request.Headers['Origin'] -cne $Origin) { Fail-Request 403 'Invalid Host or Origin' }
            if ($request.HttpMethod -ne 'OPTIONS') {
                if ($request.Headers['Authorization'] -cne "Bearer $token") { Fail-Request 401 'Invalid connection credentials' }
            }
            # 反向代理可能保留访问前缀，也可能已经去掉。
            $path = $request.Url.AbsolutePath
            if ($path.StartsWith("$basePath/v1/", [StringComparison]::Ordinal)) { $path = $path.Substring($basePath.Length) }
            $taskPath = [regex]::Match($path,'^/v1/tasks/([a-zA-Z0-9_-]{8,80})(/cancel)?$')
            if ($path -notin @('/v1/info','/v1/tasks') -and -not $taskPath.Success) { Fail-Request 404 'Unknown endpoint' }
            if ($request.HttpMethod -eq 'OPTIONS') {
                if ($request.Headers['Access-Control-Request-Method'] -notin @('GET','POST')) { Fail-Request 405 'Unsupported method' }
                foreach ($header in ($request.Headers['Access-Control-Request-Headers'] -split ',')) {
                    if ($header.Trim() -and $header.Trim().ToLowerInvariant() -notin @('authorization','content-type')) { Fail-Request 403 'Unsupported request headers' }
                }
                Send-Json $context 200 @{}
                continue
            }
            $body = $null
            if ($request.HttpMethod -eq 'POST') {
                if ($request.Headers['Transfer-Encoding'] -or $request.ContentLength64 -lt 0) { Fail-Request 400 'Content-Length is required' }
                if ($request.ContentLength64 -gt 131072) { Fail-Request 413 'Request is too large' }
                if (($request.ContentType -split ';')[0].Trim() -ne 'application/json') { Fail-Request 415 'Expected application/json' }
                # 限时读取 HTTP 请求体，等待期间继续收集任务结束状态。
                $buffer = New-Object byte[] ([int]$request.ContentLength64)
                $offset = 0
                $deadline = [DateTime]::UtcNow.AddSeconds(10)
                while ($offset -lt $buffer.Length) {
                    $read = $request.InputStream.ReadAsync($buffer,$offset,$buffer.Length-$offset)
                    while (-not $read.Wait(100)) {
                        foreach ($task in $tasks.Values) { $task.Tick() }
                        if ([DateTime]::UtcNow -gt $deadline) { Fail-Request 408 'Request body timeout' }
                    }
                    if ($read.Result -eq 0) { Fail-Request 400 'Incomplete body' }
                    $offset += $read.Result
                }
                try { $body = ConvertFrom-Json -InputObject $utf8.GetString($buffer) } catch { Fail-Request 400 'Invalid JSON' }
                if ($null -eq $body -or $body -isnot [pscustomobject]) { Fail-Request 400 'Expected an object' }
            }
            if ($request.HttpMethod -eq 'GET' -and $path -eq '/v1/info') {
                $result = @{ protocol_version=2; runtime='powershell'; platform='win32'; shell='powershell'; shells=@('powershell','cmd'); default_cwd=$Cwd;
                    output_buffer_chars=262144 }
            } elseif ($request.HttpMethod -eq 'POST' -and $path -eq '/v1/tasks') {
                if ($body.id -isnot [string] -or $body.id -cnotmatch '^[a-zA-Z0-9_-]{8,80}$') { Fail-Request 400 'Invalid task id' }
                if ($body.command -isnot [string] -or -not $body.command.Trim() -or $body.command.Contains([string][char]0) -or $utf8.GetByteCount($body.command) -gt 65536) { Fail-Request 400 'Invalid command' }
                $shellName = 'powershell'
                if ($body.PSObject.Properties.Name -contains 'shell') {
                    if ($body.shell -isnot [string] -or $body.shell -cnotin @('powershell','cmd')) { Fail-Request 400 'Unsupported shell on this computer' }
                    $shellName = $body.shell
                }
                $directory = $Cwd
                $lifecycle = 'task'
                if ($body.PSObject.Properties.Name -contains 'lifecycle') {
                    if ($body.lifecycle -isnot [string] -or $body.lifecycle -cnotin @('task','session')) { Fail-Request 400 'lifecycle must be task or session' }
                    $lifecycle = $body.lifecycle
                }
                if ($null -ne $body.cwd -and $body.cwd -isnot [string]) { Fail-Request 400 'Invalid working directory' }
                if ($body.cwd -is [string] -and $body.cwd.Length -gt 0) {
                    try {
                        $candidate = $body.cwd
                        if (-not [IO.Path]::IsPathRooted($candidate)) { $candidate = Join-Path $Cwd $candidate }
                        $directory = (Resolve-Path -LiteralPath $candidate).ProviderPath
                    } catch { Fail-Request 400 'Working directory does not exist' }
                    if (-not [IO.Directory]::Exists($directory)) { Fail-Request 400 'Working directory is not a directory' }
                }
                $fingerprint = ConvertTo-Json -Compress @($body.command,$directory,$shellName,$lifecycle)
                if ($tasks.ContainsKey($body.id)) {
                    if ($tasks[$body.id].Fingerprint -cne $fingerprint) { Fail-Request 409 'Task id already belongs to different execution content' }
                    $result = $tasks[$body.id].Snapshot(0)
                } else {
                    $task = New-Object ExecutorTask
                    $task.Shell=$shellName; $task.Id=$body.id; $task.Command=$body.command; $task.Cwd=$directory; $task.Fingerprint=$fingerprint; $task.Lifecycle=$lifecycle
                    $task.CreatedAt=([DateTime]::UtcNow-[DateTime]'1970-01-01').TotalSeconds
                    if ($shellName -eq 'cmd') {
                        # CMD 使用原始批处理文件，保留引号、管道、百分号和多行语义。
                        $task.ScriptPath = Join-Path ([IO.Path]::GetTempPath()) ('executor-task-'+[Guid]::NewGuid().ToString('N')+'.cmd')
                        $scriptText = "@echo off`r`nchcp 65001 >nul`r`nset `"PYTHONIOENCODING=utf-8`"`r`n" + $body.command.Replace("`r`n","`n").Replace("`n","`r`n") + "`r`n"
                        [IO.File]::WriteAllText($task.ScriptPath,$scriptText,$utf8)
                        $application = Join-Path $env:SystemRoot 'System32/cmd.exe'
                        $arguments = '/d /s /c ""'+$task.ScriptPath+'""'
                    } else {
                        $application = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
                        $arguments = New-PowerShellTaskArguments $body.command
                    }
                    $tasks[$body.id]=$task
                    $task.Start($application,$arguments)
                    $result=$task.Snapshot(0)
                }
            } elseif ($taskPath.Success) {
                $taskId=$taskPath.Groups[1].Value
                if (-not $tasks.ContainsKey($taskId)) { Fail-Request 404 'Task not found' }
                $task=$tasks[$taskId]
                if ($request.HttpMethod -eq 'POST' -and $taskPath.Groups[2].Success) { $task.Stop('cancelled'); $result=$task.Snapshot(0) }
                elseif ($request.HttpMethod -eq 'GET' -and -not $taskPath.Groups[2].Success) {
                    [long]$cursor=0
                    if ($null -ne $request.QueryString['cursor'] -and -not [long]::TryParse($request.QueryString['cursor'],[ref]$cursor)) { Fail-Request 400 'Invalid output cursor' }
                    [int]$maxChars=5000
                    if ($null -ne $request.QueryString['max_chars'] -and -not [int]::TryParse($request.QueryString['max_chars'],[ref]$maxChars)) { Fail-Request 400 'Invalid max_chars' }
                    if ($maxChars -lt 1 -or $maxChars -gt 20000) { Fail-Request 400 'max_chars must be an integer between 1 and 20000' }
                    try { $result=$task.Snapshot($cursor,$maxChars) } catch { Fail-Request 400 'Invalid output cursor' }
                } else { Fail-Request 405 'Unsupported method' }
            } else { Fail-Request 405 'Unsupported method' }
            Send-Json $context 200 $result
        } catch {
            $status=500
            if ($_.Exception.Data.Contains('HttpStatus')) { $status=[int]$_.Exception.Data['HttpStatus'] }
            try { Send-Json $context $status @{error=if($status -eq 500){'Local executor error'}else{$_.Exception.Message}} } catch {}
        }
    }
} finally {
    $listener.Close()
    foreach ($task in $tasks.Values) { $task.Dispose() }
    [void][ExecutorTerminalLog]::Flush(1000)
    [Console]::Error.WriteLine([ExecutorTerminalLog]::Text('执行器已停止。', 'Executor stopped.'))
}
