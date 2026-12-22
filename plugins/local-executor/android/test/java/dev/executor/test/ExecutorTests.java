package dev.executor.test;

import dev.executor.android.AndroidShell;
import dev.executor.core.ExecutorConfig;
import dev.executor.core.ExecutorServer;
import dev.executor.core.ShellRuntime;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** JVM 与 Android 共用真实 HTTP 协议测试；不依赖 JUnit、ADB 或自动提权。 */
public final class ExecutorTests {
    private static final String ORIGIN = "https://executor-test.example";
    private final File directory;
    private final TrackingShell shell;
    private final ByteArrayOutputStream terminal = new ByteArrayOutputStream();
    private ExecutorServer server;
    private String endpoint;
    private String token;
    private int passed;

    private interface Scenario { void run() throws Exception; }

    private ExecutorTests(File directory, ShellRuntime runtime) {
        this.directory = directory;
        shell = new TrackingShell(runtime);
    }

    public static void main(String[] args) throws Exception {
        if (args.length > 1) throw new IllegalArgumentException("只接受一个可选的测试临时目录参数");
        // 桌面 JDK 默认限制 Origin/Host；Host 专项仍用原始 Socket，避免依赖其实现细节。
        System.setProperty("sun.net.http.allowRestrictedHeaders", "true");
        boolean android = System.getProperty("java.vm.name", "").toLowerCase(Locale.ROOT).contains("dalvik");
        File parent = new File(args.length == 1 ? args[0] : System.getProperty("user.dir", ".")).getCanonicalFile();
        File temporary = Files.createTempDirectory(parent.toPath(), "executor-test-").toFile();
        ExecutorTests tests = new ExecutorTests(temporary, android ? new AndroidShell() : new HostShell());
        try {
            tests.server = new ExecutorServer(new ExecutorConfig(ORIGIN, "127.0.0.1", 0, temporary, ""),
                    tests.shell, new PrintStream(tests.terminal, true, "UTF-8"));
            tests.server.startExecutor();
            JSONObject connection = tests.server.connection();
            tests.endpoint = connection.getString("url");
            tests.token = connection.getString("token");
            System.out.println(android ? "测试环境：Android 当前终端权限，未自动调用 su。"
                    : "测试环境：Linux JVM 共享协议；不代表 Android 实机通过。");
            tests.run("连接信息不泄露凭据", tests::testInfo);
            tests.run("认证来源与 Host 校验", tests::testAuthorization);
            tests.run("代理保留或移除访问前缀", tests::testPublicPath);
            tests.run("自定义 token 校验与真实请求鉴权", tests::testCustomToken);
            tests.run("中英文日志不改变命令输出和协议状态", tests::testLogLanguage);
            tests.run("跨域预检及禁止额外请求头", tests::testPreflight);
            tests.run("任务参数路由和请求体校验", tests::testParameters);
            tests.run("重复提交不重复执行", tests::testIdempotency);
            tests.run("中文多行标准输出错误输出及退出码", tests::testUnicodeAndExitCode);
            tests.run("特殊路径与指定工作目录", tests::testPaths);
            tests.run("空输出和命令失败状态", tests::testEmptyOutputAndFailure);
            tests.run("分页保持中文及表情完整", tests::testPagination);
            tests.run("UTF-8 解码损失单独标记并保留命令状态", tests::testDecodingLoss);
            tests.run("输出缓存滚动明确提示丢失", tests::testOutputRollover);
            tests.run("运行期间实时输出且终态稳定", tests::testStreamingOutput);
            tests.run("取消任务清理子进程", tests::testCancellation);
            tests.run("默认任务根退出清理后代", tests::testTaskRootExitCleanup);
            tests.run("会话根退出后继续采集后代输出", tests::testSessionOutput);
            tests.run("无输出会话后代保持运行并可取消", tests::testSessionSilentCancellation);
            tests.run("监管身份丢失明确未知且不补杀历史进程组", tests::testSupervisorLoss);
            tests.run("关闭服务清理运行任务", tests::testShutdown);
            check(!new String(tests.terminal.toByteArray(), StandardCharsets.UTF_8).contains(tests.token), "终端日志泄露连接凭据");
            System.out.println("全部场景通过：" + tests.passed + "；失败：0；跳过：0。");
        } finally {
            try {
                if (tests.server != null) tests.server.close();
                tests.shell.cleanup();
            } finally { removeTree(temporary); }
        }
    }

    private void run(String name, Scenario scenario) throws Exception {
        try { scenario.run(); }
        catch (Exception failure) { throw new AssertionError("场景失败：" + name, failure); }
        catch (AssertionError failure) { throw new AssertionError("场景失败：" + name + "：" + failure.getMessage(), failure); }
        passed++;
        System.out.println("场景通过：" + name);
    }

    private void testInfo() throws Exception {
        JSONObject info = request("GET", "/v1/info", null).expect(200);
        check(info.getInt("protocol_version") == 2, "协议版本错误");
        check(info.getString("runtime").equals(shell.runtime()), "运行时信息错误");
        check(info.getString("platform").equals(shell.platform()), "平台信息错误");
        check(info.getString("shell").equals("sh"), "默认 Shell 错误");
        check(info.getJSONArray("shells").length() == 1 && info.getJSONArray("shells").getString(0).equals("sh"), "Shell 列表错误");
        check(info.getString("default_cwd").equals(directory.getCanonicalPath()), "默认工作目录错误");
        check(info.getInt("output_buffer_chars") > 16384, "输出缓存信息错误");
        check(!info.has("token") && !info.toString().contains(token), "连接信息包含凭据");
    }

    private void testAuthorization() throws Exception {
        request("GET", "/v1/info", null, headers("Authorization", "Bearer wrong")).expect(401);
        Response wrongOrigin = request("GET", "/v1/info", null, headers("Origin", "https://other.example"));
        wrongOrigin.expect(403);
        check(wrongOrigin.header("Access-Control-Allow-Origin") == null, "错误来源被允许跨域");
        raw("GET", "/v1/info", headers("Host", "untrusted.example"), null).expect(403);
        raw("GET", "/v1/info", headers("Origin", "null"), null).expect(403);
        raw("GET", "/v1/info", headers("Authorization", ""), null).expect(401);
    }

    private void testPublicPath() throws Exception {
        String previousEndpoint = endpoint, previousToken = token;
        String url = "https://executor.example/team%20one/exec";
        ExecutorConfig config = new ExecutorConfig(ORIGIN, "127.0.0.1", 0, directory, url + "/");
        try (ExecutorServer proxy = new ExecutorServer(config, shell, new PrintStream(terminal, true, "UTF-8"))) {
            proxy.startExecutor();
            check(url.equals(proxy.connection().getString("url")), "访问子路径丢失");
            endpoint = "http://127.0.0.1:" + proxy.getListeningPort();
            token = proxy.connection().getString("token");
            request("GET", "/team%20one/exec/v1/info", null).expect(200);
            request("GET", "/v1/info", null).expect(200);
            request("GET", "/other/v1/info", null).expect(404);
        } finally { endpoint = previousEndpoint; token = previousToken; }
    }

    private void testCustomToken() throws Exception {
        for (String invalid : new String[]{repeat("a", 32) + "\n", repeat("中", 32), repeat("a", 32) + "'"}) {
            boolean rejected = false;
            try { new ExecutorConfig(ORIGIN, "127.0.0.1", 0, directory, "", invalid); }
            catch (IllegalArgumentException expected) { rejected = true; }
            check(rejected, "非法自定义 token 未被拒绝");
        }
        String previousEndpoint = endpoint;
        String previousToken = token;
        for (String customToken : new String[]{"a", "short", "-a", repeat("x", 256)}) {
            ExecutorConfig config = ExecutorConfig.parse(new String[]{"--origin", ORIGIN, "--cwd", directory.getPath(), "--token", customToken});
            try (ExecutorServer custom = new ExecutorServer(config, shell, new PrintStream(terminal, true, "UTF-8"))) {
                custom.startExecutor();
                endpoint = custom.connection().getString("url");
                token = custom.connection().getString("token");
                check(token.equals(customToken), "自定义 token 被替换");
                request("GET", "/v1/info", null).expect(200);
                request("GET", "/v1/info", null, headers("Authorization", "Bearer wrong")).expect(401);
                JSONObject info = request("GET", "/v1/info", null).expect(200);
                // 单字符 token 可能出现在普通字段值中，按字段检查凭据不进入响应。
                check(!info.has("token") && !info.has("authorization"), "信息接口泄露凭据字段");
            } finally { endpoint = previousEndpoint; token = previousToken; }
        }
    }

    private void testLogLanguage() throws Exception {
        String previousEndpoint = endpoint, previousToken = token;
        for (String language : new String[]{"zh-CN", "en-US"}) {
            ByteArrayOutputStream log = new ByteArrayOutputStream();
            ExecutorConfig config = ExecutorConfig.parse(new String[]{"--origin", ORIGIN, "--cwd", directory.getPath(), "--language", language});
            try {
                try (ExecutorServer localized = new ExecutorServer(config, shell, new PrintStream(log, true, "UTF-8"))) {
                    localized.startExecutor();
                    endpoint = localized.connection().getString("url");
                    token = localized.connection().getString("token");
                    String task = submit("printf '原文 original\\n'; exit 7");
                    JSONObject result = waitTask(task);
                    check(result.getString("status").equals("failed") && result.getInt("exit_code") == 7, "翻译改变了协议状态");
                    check(output(task, result).equals("原文 original\n"), "翻译改变了命令输出");
                }
                // 关闭服务会排空日志线程，避免用睡眠猜测日志何时写完。
                String text = new String(log.toByteArray(), StandardCharsets.UTF_8);
                check(text.contains(language.equals("zh-CN") ? "开始执行" : "Started"), "开始日志语言错误");
                check(text.contains(language.equals("zh-CN") ? "执行结束 | 状态: 失败 | 退出码: 7" : "Finished | Status: failed | Exit code: 7"), "结束日志语言错误");
            } finally { endpoint = previousEndpoint; token = previousToken; }
        }
    }

    private void testPreflight() throws Exception {
        Map<String, String> headers = headers("Authorization", "", "Access-Control-Request-Method", "POST",
                "Access-Control-Request-Headers", "authorization,content-type", "Access-Control-Request-Private-Network", "true");
        Response response = request("OPTIONS", "/v1/tasks", null, headers);
        response.expect(200);
        check(ORIGIN.equals(response.header("Access-Control-Allow-Origin")), "合法预检未返回指定来源");
        check("true".equals(response.header("Access-Control-Allow-Private-Network")), "缺少私有网络预检响应");
        headers.put("Access-Control-Request-Headers", "authorization,x-untrusted");
        request("OPTIONS", "/v1/tasks", null, headers).expect(403);
        headers.put("Access-Control-Request-Headers", "authorization");
        headers.put("Access-Control-Request-Method", "DELETE");
        request("OPTIONS", "/v1/tasks", null, headers).expect(405);
    }

    private void testParameters() throws Exception {
        request("GET", "/v1/tasks", null).expect(405);
        raw("GET", "/../../private", Collections.emptyMap(), null).expect(404);
        request("GET", "/v1/tasks/unknown-task", null).expect(404);
        JSONObject[] invalid = {
                json("id", "../invalid", "command", "pwd"),
                json("id", id(), "command", " "),
                json("id", id(), "command", 12),
                json("id", id(), "command", "pwd", "shell", "powershell"),
                json("id", id(), "command", "pwd", "shell", new JSONArray()),
                json("id", id(), "command", "pwd", "cwd", new JSONArray()),
                json("id", id(), "command", "pwd", "cwd", new File(directory, "missing").getPath())
        };
        for (JSONObject body : invalid) request("POST", "/v1/tasks", body.toString()).expect(400);
        request("POST", "/v1/tasks", "[]").expect(400);
        request("POST", "/v1/tasks", "{} trailing").expect(400);
        request("POST", "/v1/tasks", "{}", headers("Content-Type", "text/plain")).expect(415);
        request("POST", "/v1/tasks", repeat("x", 131073)).expect(413);
        String task = submit(":");
        waitTask(task);
        request("GET", "/v1/tasks/" + task + "?cursor=-1", null).expect(400);
        request("GET", "/v1/tasks/" + task + "?cursor=999999999", null).expect(400);
    }

    private void testIdempotency() throws Exception {
        String task = id();
        JSONObject body = json("id", task, "command", "printf x >> once.txt", "shell", "sh");
        request("POST", "/v1/tasks", body.toString()).expect(200);
        JSONObject done = waitTask(task);
        check(done.getString("status").equals("completed"), "首次任务未成功");
        request("POST", "/v1/tasks", body.toString()).expect(200);
        check(readFile(new File(directory, "once.txt")).equals("x"), "重复提交重复执行了命令");
        body.put("command", "printf y >> once.txt");
        request("POST", "/v1/tasks", body.toString()).expect(409);
    }

    private void testUnicodeAndExitCode() throws Exception {
        String task = submit("printf '第一行中文\\n第二行 & []\\n'; printf '标准错误中文\\n' >&2; exit 7");
        JSONObject done = waitTask(task);
        check(done.getString("status").equals("failed") && done.getInt("exit_code") == 7, "未保留原生退出码");
        check(output(task, done).equals("第一行中文\n第二行 & []\n标准错误中文\n"), "中文、多行或合并错误输出损坏");
    }

    private void testPaths() throws Exception {
        File cwd = new File(directory, "中文 目录 & [1]");
        check(cwd.mkdir(), "无法创建路径夹具");
        File file = new File(cwd, "中文 文件 & [2].txt");
        Files.write(file.toPath(), "路径内容😀\n".getBytes(StandardCharsets.UTF_8));
        String task = id();
        request("POST", "/v1/tasks", json("id", task, "command", "pwd; cat " + quote(file.getName()), "cwd", cwd.getPath()).toString()).expect(200);
        JSONObject done = waitTask(task);
        check(done.getInt("exit_code") == 0, "特殊路径命令失败");
        check(output(task, done).equals(cwd.getCanonicalPath() + "\n路径内容😀\n"), "工作目录或文件路径解释错误");
    }

    private void testEmptyOutputAndFailure() throws Exception {
        String task = submit(":");
        JSONObject done = waitTask(task);
        check(done.getInt("exit_code") == 0 && output(task, done).isEmpty(), "空输出被错误补充内容");
        for (String command : new String[]{"cat ./executor-missing-file", "executor-command-does-not-exist"}) {
            task = submit(command); done = waitTask(task);
            check(done.getString("status").equals("failed") && done.getInt("exit_code") != 0, "失败命令被报告成功");
            check(!output(task, done).isEmpty(), "失败命令缺少错误输出");
        }
    }

    private void testPagination() throws Exception {
        // 包含跨 UTF-16 边界的表情，检查读取数量和 JSON 字符往返。
        String expected = repeat("a", 16383) + repeat("😀中文\n", 12000);
        Files.write(new File(directory, "pages.txt").toPath(), expected.getBytes(StandardCharsets.UTF_8));
        String task = submit("cat pages.txt");
        JSONObject done = waitTask(task);
        check(done.getBoolean("has_more") && !done.getBoolean("truncated"), "分页夹具未产生预期分页");
        check(output(task, done).equals(expected), "多页中文或表情内容不完整");
        JSONObject page = request("GET", "/v1/tasks/" + task + "?cursor=16383&max_chars=1", null).expect(200);
        check(page.getString("output").equals("😀") && page.getLong("cursor") == 16385, "读取量没有按完整 Unicode 字符计算");
        check(!page.getBoolean("decoding_loss"), "正常 Unicode 输出被标为解码损失");
        request("GET", "/v1/tasks/" + task + "?max_chars=0", null).expect(400);
        request("GET", "/v1/tasks/" + task + "?max_chars=20001", null).expect(400);
        request("GET", "/v1/tasks/" + task + "?cursor=16384", null).expect(400);
        JSONObject again = request("GET", "/v1/tasks/" + task, null).expect(200);
        check(again.getLong("cursor") == done.getLong("cursor") && again.getString("output").equals(done.getString("output")), "终态后分页内容发生变化");
    }

    private void testOutputRollover() throws Exception {
        int limit = request("GET", "/v1/info", null).expect(200).getInt("output_buffer_chars");
        String expected = repeat("😀中", limit / 2) + "结束标记😀";
        Files.write(new File(directory, "rolling.txt").toPath(), expected.getBytes(StandardCharsets.UTF_8));
        String task = submit("cat rolling.txt");
        JSONObject done = waitTask(task);
        check(done.getBoolean("truncated") && done.getBoolean("output_lost"), "输出滚动未报告丢失");
        int start = expected.offsetByCodePoints(0, expected.codePointCount(0, expected.length()) - limit);
        check(output(task, done).equals(expected.substring(start)), "滚动缓存未保留完整末尾字符");
    }

    private void testDecodingLoss() throws Exception {
        String valid = "中文😀�\n#< CLIXML\n<Objs>原文</Objs>";
        for (boolean invalid : new boolean[]{false, true}) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            bytes.write(valid.getBytes(StandardCharsets.UTF_8));
            if (invalid) bytes.write(new byte[]{(byte) 255, (byte) 226, (byte) 130});
            Files.write(new File(directory, "encoded-output.txt").toPath(), bytes.toByteArray());
            String task = submit("cat encoded-output.txt");
            JSONObject done = waitTask(task);
            check(output(task, done).equals(valid + (invalid ? "��" : "")), "解码输出未保留有效正文");
            check(done.getBoolean("decoding_loss") == invalid, "解码损失标记错误");
            check(done.getInt("exit_code") == 0 && done.getString("status").equals("completed"), "解码损失改变了实际命令状态");
        }
    }

    private void testStreamingOutput() throws Exception {
        String task = submit("printf '开始\\n'; sleep 2; printf '结束😀\\n'");
        JSONObject first = waitOutput(task, "开始\n");
        check(first.getString("status").equals("running"), "首段输出直到结束才可见");
        long cursor = first.getLong("cursor");
        JSONObject done = waitTask(task);
        JSONObject tail = request("GET", "/v1/tasks/" + task + "?cursor=" + cursor, null).expect(200);
        check(tail.getString("output").equals("结束😀\n"), "增量输出遗漏或重复");
        Thread.sleep(80);
        JSONObject stable = request("GET", "/v1/tasks/" + task, null).expect(200);
        check(stable.getLong("cursor") == done.getLong("cursor") && stable.getString("output").equals(done.getString("output")), "终态发布后仍有新增输出");
    }

    private void testCancellation() throws Exception {
        String task = submit("sleep 30 & printf 'CHILD=%s\\n' \"$!\"; wait");
        int child = childPid(waitOutput(task, "CHILD="));
        request("POST", "/v1/tasks/" + task + "/cancel", "{}").expect(200);
        check(waitTask(task).getString("status").equals("cancelled"), "任务取消状态错误");
        waitDead(child);
        String checkTask = submit("printf '仍可执行'");
        check(output(checkTask, waitTask(checkTask)).equals("仍可执行"), "取消后无法继续接受任务");
    }

    private void testTaskRootExitCleanup() throws Exception {
        String task = submit("sleep 30 & printf 'CHILD=%s\\n' \"$!\"; exit 0");
        JSONObject done = waitTask(task);
        check(done.getString("lifecycle").equals("task"), "缺省生命周期不是 task");
        check(done.getString("status").equals("completed"), "普通任务根退出未结束");
        waitDead(childPid(done));
    }

    private void testSessionOutput() throws Exception {
        String task = submit("(while [ ! -f release-session ]; do sleep .03; done; printf 'TAIL中文😀\\n') & printf 'ROOT\\n'; exit 7", "session");
        JSONObject first = waitRootExit(task, 7, "ROOT\n");
        check(first.getString("status").equals("running"), "会话根退出后错误发布终态");
        check(first.getString("lifecycle").equals("session"), "会话生命周期丢失");
        long cursor = first.getLong("cursor");
        Files.write(new File(directory, "release-session").toPath(), new byte[0]);
        JSONObject done = waitTask(task);
        check(done.getString("status").equals("failed") && done.getInt("exit_code") == 7, "会话未保留根命令真实退出码");
        JSONObject tail = request("GET", "/v1/tasks/" + task + "?cursor=" + cursor, null).expect(200);
        check(tail.getString("output").equals("TAIL中文😀\n"), "根退出后的后代输出遗漏或重复");
        Thread.sleep(80);
        JSONObject stable = request("GET", "/v1/tasks/" + task, null).expect(200);
        check(stable.getLong("cursor") == done.getLong("cursor"), "会话终态后仍追加输出");
    }

    private void testSessionSilentCancellation() throws Exception {
        String task = submit("sleep 30 >/dev/null 2>&1 & printf 'CHILD=%s\\n' \"$!\"; exit 0", "session");
        JSONObject running = waitRootExit(task, 0, "CHILD=");
        int child = childPid(running);
        check(running.getString("status").equals("running") && processAlive(child), "静默会话后代被提前结束");
        request("POST", "/v1/tasks/" + task + "/cancel", "{}").expect(200);
        JSONObject done = waitTask(task);
        check(done.getString("status").equals("cancelled"), "会话取消状态错误");
        check(done.getInt("exit_code") == 0, "取消覆盖了已知根命令退出码");
        waitDead(child);
    }

    private JSONObject waitRootExit(String id, int code, String marker) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        do {
            JSONObject task = request("GET", "/v1/tasks/" + id, null).expect(200);
            if (!task.isNull("exit_code") && task.getInt("exit_code") == code && task.getString("output").contains(marker)) return task;
            Thread.sleep(20);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("未观察到根退出码与预期输出");
    }

    private void testSupervisorLoss() throws Exception {
        String task = submit("sleep 30 & printf 'CHILD=%s\\n' \"$!\"; wait", "session");
        JSONObject running = waitOutput(task, "CHILD=");
        check(running.isNull("exit_code"), "故障注入前根命令应仍在运行");
        int child = childPid(running);
        try {
            Process supervisor = shell.processes.get(shell.processes.size() - 1);
            supervisor.destroyForcibly();
            check(supervisor.waitFor(3, TimeUnit.SECONDS), "测试监管进程未退出");
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            JSONObject result;
            do {
                result = request("GET", "/v1/tasks/" + task, null).expect(200);
                if (result.getString("status").equals("unknown")) break;
                Thread.sleep(20);
            } while (System.nanoTime() < deadline);
            check(result.getString("status").equals("unknown"), "监管丢失后仍无界等待业务后代");
            check(result.isNull("exit_code"), "监管丢失后伪造了未观察到的根退出码");
            check(!result.getString("error").isEmpty(), "监管丢失缺少不确定性说明");
            check(!result.getString("output").contains("READY ") && !result.getString("output").contains("EXIT "), "控制协议泄漏到业务输出");
            check(processAlive(child), "失去监管身份后补杀了历史进程组");
        } finally {
            // 只清理本用例亲自记录的业务子进程，生产端不能用失去身份的 PGID 补杀。
            if (processAlive(child)) {
                boolean android = shell.platform().equals("android");
                Process cleanup = android
                        ? new ProcessBuilder("/system/bin/toybox", "kill", "-KILL", Integer.toString(child)).start()
                        : new ProcessBuilder("/bin/kill", "-KILL", Integer.toString(child)).start();
                cleanup.waitFor(3, TimeUnit.SECONDS);
                cleanup.getInputStream().close(); cleanup.getOutputStream().close(); cleanup.getErrorStream().close();
                waitDead(child);
            }
        }
    }

    private void testShutdown() throws Exception {
        String task = submit("sleep 30 & printf 'CHILD=%s\\n' \"$!\"; exit 0", "session");
        int child = childPid(waitOutput(task, "CHILD="));
        server.close();
        waitDead(child);
        shell.waitStopped();
        boolean unreachable = false;
        try { request("GET", "/v1/info", null); }
        catch (IOException expected) { unreachable = true; }
        check(unreachable, "关闭后 HTTP 服务仍在监听");
    }

    private String submit(String command) throws Exception {
        String task = id();
        request("POST", "/v1/tasks", json("id", task, "command", command, "shell", "sh").toString()).expect(200);
        return task;
    }

    private String submit(String command, String lifecycle) throws Exception {
        String task = id();
        request("POST", "/v1/tasks", json("id", task, "command", command, "shell", "sh", "lifecycle", lifecycle).toString()).expect(200);
        return task;
    }

    private JSONObject waitTask(String id) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
        do {
            JSONObject task = request("GET", "/v1/tasks/" + id, null).expect(200);
            String status = task.getString("status");
            if (status.equals("completed") || status.equals("failed") || status.equals("cancelled")) return task;
            Thread.sleep(20);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("等待任务结束超时");
    }

    private JSONObject waitOutput(String id, String marker) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        do {
            JSONObject task = request("GET", "/v1/tasks/" + id, null).expect(200);
            if (task.getString("output").contains(marker)) return task;
            Thread.sleep(20);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("等待命令输出超时");
    }

    private String output(String id, JSONObject task) throws Exception {
        StringBuilder result = new StringBuilder();
        while (true) {
            String page = task.getString("output");
            check(page.isEmpty() || !Character.isLowSurrogate(page.charAt(0)), "分页从孤立低代理开始");
            check(page.isEmpty() || !Character.isHighSurrogate(page.charAt(page.length() - 1)), "分页在孤立高代理结束");
            result.append(page);
            if (!task.getBoolean("has_more")) return result.toString();
            long cursor = task.getLong("cursor");
            task = request("GET", "/v1/tasks/" + id + "?cursor=" + cursor, null).expect(200);
            check(task.getLong("cursor") > cursor, "分页游标未前进");
        }
    }

    private Response request(String method, String path, String body) throws Exception {
        return request(method, path, body, Collections.emptyMap());
    }

    private Response request(String method, String path, String body, Map<String, String> overrides) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(endpoint + path).openConnection();
        connection.setConnectTimeout(4000); connection.setReadTimeout(8000); connection.setInstanceFollowRedirects(false);
        connection.setRequestMethod(method);
        connection.setRequestProperty("Origin", ORIGIN);
        connection.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) connection.setRequestProperty("Content-Type", "application/json");
        for (Map.Entry<String, String> header : overrides.entrySet()) connection.setRequestProperty(header.getKey(), header.getValue());
        try {
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true); connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream stream = connection.getOutputStream()) { stream.write(bytes); }
            }
            int status = connection.getResponseCode();
            Map<String, String> headers = new HashMap<>();
            for (Map.Entry<String, List<String>> header : connection.getHeaderFields().entrySet()) {
                if (header.getKey() != null && !header.getValue().isEmpty()) headers.put(header.getKey().toLowerCase(Locale.ROOT), header.getValue().get(0));
            }
            try (InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
                return new Response(status, headers, new String(readBytes(stream), StandardCharsets.UTF_8));
            }
        } finally { connection.disconnect(); }
    }

    private Response raw(String method, String path, Map<String, String> overrides, String body) throws Exception {
        URI uri = URI.create(endpoint);
        Map<String, String> headers = headers("Host", uri.getRawAuthority(), "Origin", ORIGIN,
                "Authorization", "Bearer " + token, "Connection", "close");
        headers.putAll(overrides);
        byte[] bytes = body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
        if (body != null) { headers.put("Content-Length", String.valueOf(bytes.length)); headers.put("Content-Type", "application/json"); }
        try (Socket socket = new Socket(uri.getHost(), uri.getPort())) {
            socket.setSoTimeout(8000);
            StringBuilder head = new StringBuilder(method).append(' ').append(path).append(" HTTP/1.1\r\n");
            for (Map.Entry<String, String> header : headers.entrySet()) head.append(header.getKey()).append(": ").append(header.getValue()).append("\r\n");
            socket.getOutputStream().write(head.append("\r\n").toString().getBytes(StandardCharsets.US_ASCII));
            socket.getOutputStream().write(bytes); socket.getOutputStream().flush();
            String response = new String(readBytes(socket.getInputStream()), StandardCharsets.UTF_8);
            int split = response.indexOf("\r\n\r\n");
            check(split >= 0, "HTTP 响应头不完整");
            String[] lines = response.substring(0, split).split("\r\n");
            int status = Integer.parseInt(lines[0].split(" ")[1]);
            Map<String, String> responseHeaders = new HashMap<>();
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) responseHeaders.put(lines[i].substring(0, colon).toLowerCase(Locale.ROOT), lines[i].substring(colon + 1).trim());
            }
            return new Response(status, responseHeaders, response.substring(split + 4));
        }
    }

    private static final class Response {
        final int status;
        final Map<String, String> headers;
        final String text;
        Response(int status, Map<String, String> headers, String text) { this.status = status; this.headers = headers; this.text = text; }
        JSONObject expect(int expected) throws Exception {
            check(status == expected, "HTTP 状态应为 " + expected + "，实际为 " + status);
            return new JSONObject(text);
        }
        String header(String name) { return headers.get(name.toLowerCase(Locale.ROOT)); }
    }

    /** JVM 测试只替换系统进程组接口；不替换 HTTP、任务状态或输出采集实现。 */
    private static final class HostShell implements ShellRuntime {
        @Override public String runtime() { return "host-test"; }
        @Override public String platform() { return "linux"; }
        @Override public Process start(String command, File cwd) throws IOException {
            String setsid = new File("/usr/bin/setsid").isFile() ? "/usr/bin/setsid" : "/bin/setsid";
            return new ProcessBuilder(setsid, "/bin/sh", "-c", START_SCRIPT, "executor-task", "/bin/sh", command)
                    .directory(cwd).redirectErrorStream(false).start();
        }
        @Override public void verifyGroup(int pid) throws IOException {
            String[] state = processState(pid);
            if (pid <= 1 || state == null || Integer.parseInt(state[2]) != pid) throw new IOException("未建立独立进程组");
        }
        @Override public boolean hasBusinessProcesses(int group) throws IOException {
            File[] entries = new File("/proc").listFiles();
            if (entries == null) throw new IOException("无法读取测试进程组");
            for (File entry : entries) {
                if (!entry.getName().matches("[0-9]+") || entry.getName().equals(Integer.toString(group))) continue;
                String[] state;
                try { state = processState(Integer.parseInt(entry.getName())); }
                catch (IOException vanished) { continue; }
                if (state != null && Integer.parseInt(state[2]) == group && !state[0].equals("Z") && !state[0].equals("X")) return true;
            }
            return false;
        }
    }

    /** 最外层记录测试创建的资源，断言中途失败时也会清理进程和进程组。 */
    private static final class TrackingShell implements ShellRuntime {
        final ShellRuntime delegate;
        final List<Process> processes = Collections.synchronizedList(new ArrayList<>());
        TrackingShell(ShellRuntime delegate) { this.delegate = delegate; }
        @Override public String runtime() { return delegate.runtime(); }
        @Override public String platform() { return delegate.platform(); }
        @Override public Process start(String command, File directory) throws IOException {
            Process process = delegate.start(command, directory); processes.add(process); return process;
        }
        @Override public void verifyGroup(int pid) throws IOException { delegate.verifyGroup(pid); }
        @Override public boolean hasBusinessProcesses(int group) throws IOException { return delegate.hasBusinessProcesses(group); }
        void waitStopped() throws Exception {
            List<Process> copy;
            synchronized (processes) { copy = new ArrayList<>(processes); }
            for (Process process : copy) check(process.waitFor(5, TimeUnit.SECONDS), "关闭服务后测试进程仍在运行");
        }
        void cleanup() throws Exception {
            synchronized (processes) {
                for (Process process : processes) {
                    if (process.isAlive()) {
                        // 只向仍持有的监管进程发送停止，避免测试清理误用历史 PGID。
                        try { process.getOutputStream().write("STOP\n".getBytes(StandardCharsets.UTF_8)); process.getOutputStream().flush(); }
                        catch (IOException alreadyClosed) { /* 服务关闭可能已结束控制管道。 */ }
                    }
                    if (!process.waitFor(5, TimeUnit.SECONDS)) process.destroyForcibly();
                    process.waitFor(5, TimeUnit.SECONDS);
                    process.getInputStream().close(); process.getOutputStream().close(); process.getErrorStream().close();
                }
            }
        }
    }

    private static String[] processState(int pid) throws IOException {
        File stat = new File("/proc/" + pid + "/stat");
        if (!stat.exists()) return null;
        String text;
        try { text = readFile(stat); }
        catch (IOException failure) { if (!stat.exists()) return null; throw failure; }
        int end = text.lastIndexOf(')');
        if (end < 0) throw new IOException("进程状态格式错误");
        return text.substring(end + 2).trim().split(" +");
    }
    private static boolean processAlive(int pid) throws IOException {
        String[] state = processState(pid);
        return state != null && !state[0].equals("Z");
    }
    private static int childPid(JSONObject task) throws Exception {
        String text = task.getString("output");
        int start = text.indexOf("CHILD=") + 6;
        int end = text.indexOf('\n', start);
        check(start >= 6 && end > start, "缺少完整子进程编号");
        return Integer.parseInt(text.substring(start, end).trim());
    }
    private static void waitDead(int pid) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (processAlive(pid) && System.nanoTime() < deadline) Thread.sleep(20);
        check(!processAlive(pid), "测试子进程未被清理");
    }
    private static byte[] readBytes(InputStream stream) throws IOException {
        if (stream == null) return new byte[0];
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int size;
        while ((size = stream.read(buffer)) != -1) output.write(buffer, 0, size);
        return output.toByteArray();
    }
    private static String readFile(File file) throws IOException { return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8); }
    private static JSONObject json(Object... entries) { return ExecutorServer.json(entries); }
    private static Map<String, String> headers(String... pairs) {
        Map<String, String> result = new HashMap<>();
        for (int i = 0; i < pairs.length; i += 2) result.put(pairs[i], pairs[i + 1]);
        return result;
    }
    private static String id() { return UUID.randomUUID().toString().replace("-", ""); }
    private static String quote(String value) { return "'" + value.replace("'", "'\"'\"'") + "'"; }
    private static String repeat(String text, int times) { StringBuilder out = new StringBuilder(); for (int i = 0; i < times; i++) out.append(text); return out.toString(); }
    private static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    private static void removeTree(File file) throws IOException {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) removeTree(child);
        if (!file.delete() && file.exists()) throw new IOException("无法清理测试临时文件：" + file.getName());
    }
}
