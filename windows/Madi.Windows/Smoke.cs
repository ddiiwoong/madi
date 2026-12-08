using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Unicode;
using System.Threading.Channels;
using System.Windows;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;

namespace Madi;

/// <summary>
/// 확인 실행 — <c>Madi.exe --smoke &lt;폴더&gt;</c>. 창 하나로 실제 길(파일 읽기 · 지켜보기 · 저장)을 지나며 본다:
/// <list type="number">
/// <item>시험 문서 다섯을 열어 편집기를 지나도 바이트가 그대로인지(UTF-8 · BOM · CRLF · UTF-16 · 섞인 줄 끝, CP949는 바뀜)</item>
/// <item>고쳐서 저장하면 BOM · CRLF가 그대로 남는지, 내가 쓴 것을 바깥 변경으로 읽지 않는지</item>
/// <item>로그(따라 보기)에 바깥에서 줄이 붙으면 따라가는지, 한 글자를 둘로 나눠 써도 한 번만 들어오는지</item>
/// <item>고친 것이 있는데 바깥에서 바뀌면 섞지 않고 묻는지(자동 저장을 멈추는지), '내 것 지키기'가 여기 것을 쓰는지</item>
/// <item>라이브 프리뷰와 목차를 켠 화면(<c>editor.png</c>)</item>
/// <item>블록 그림 — 앞머리 카드 · 표 · Mermaid · KaTeX · 그림이 모두 그려지는지, 할 일 상자를 누르면 파일이 바뀌는지(<c>blocks.png</c> ·
/// <c>blocks-end.png</c>)</item>
/// <item>표 — 열이 많아도 머리 칸이 한 줄이고(음절마다 꺾이지 않는다) 넘치는 표만 가로로 굴리는지, 칸 안의 <c>&lt;br&gt;</c>이 줄바꿈인지
/// (<c>tables.png</c>)</item>
/// <item>각주 — 참조 <c>[^1]</c>과 정의 줄의 라벨이 작은 위첨자인지, 정의 없는 참조는 쓴 그대로인지, Ctrl+클릭으로 정의 ↔ 첫 참조를
/// 오가는지(<c>footnotes.png</c>)</item>
/// <item>명령 팔레트 · 빠른 열기가 거르는지(<c>palette.png</c> · <c>quickopen.png</c>)</item>
/// <item>한 번만 켜기 · <c>madi://</c> — 두 번째로 켠 마디가 넘기고 끝나는지, open(줄) · append(묻고) · new(제목 · 경로) ·
/// 네트워크 경로 거절</item>
/// <item>모양 — 서식 막대가 뜨고 누르면 고치는지, 제목 막대가 끌기 · 누르기 · 크기 바꾸기를 맞게 답하는지, 최대화해도 단추가 화면 안인지
/// (<c>design.png</c>)</item>
/// <item>설정 — 테마 · 다크 · 글자 크기가 편집기와 제목 막대에 쓰이고 <c>settings.json</c>에 남는지(<c>blocks-dark.png</c> · <c>design-dark.png</c>)</item>
/// <item>업데이트 — 받아 둔 설치 파일을 끌 때 어떤 명령으로 돌리는지, '지금 설치'만 <c>/relaunch=1</c>을 붙이는지, 켤 때 받아 둔
/// 폴더를 비우는지. 받기는 지나가지 않는다(github.com 밖으로 가는 길을 확인 실행용으로 열지 않았다)</item>
/// <item>PDF — 다크에서 내보내도 흰 종이 · 문서 전체(쪽 수), 끝나면 다크로 돌아오는지(<c>output.png</c> · <c>export.pdf</c>, 마지막 화면)</item>
/// </list>
/// CI(<c>.github/workflows/windows.yml</c>)가 이것을 돌린다. 처음 다섯 문서는 <c>windows/editor/test/cases.ts</c>와 같은 바이트다.
/// </summary>
internal sealed class SmokeRun(MainWindow window, string directory)
{
    private sealed record Case(string Name, byte[] Bytes, string Encoding, bool Bom, string LineSeparator, string RoundTrip);

    private static byte[] Utf8(string text) => new UTF8Encoding(false).GetBytes(text);

    /// <summary>
    /// Windows 클립보드의 "HTML Format"(CF_HTML) — 머리의 네 숫자는 UTF-8 바이트 자리다. Word · 브라우저가 두는 꼴과 같이 문서로 감싸고
    /// 조각을 <c>StartFragment</c> · <c>EndFragment</c> 주석으로 표시한다. WPF는 이 형식의 글을 UTF-8로 넣는다.
    /// </summary>
    private static string ClipboardHtml(string fragment)
    {
        const string header = "Version:0.9\r\nStartHTML:{0:D10}\r\nEndHTML:{1:D10}\r\nStartFragment:{2:D10}\r\nEndFragment:{3:D10}\r\n";
        const string before = "<html><body>\r\n<!--StartFragment-->";
        const string after = "<!--EndFragment-->\r\n</body>\r\n</html>";
        var startHtml = Encoding.UTF8.GetByteCount(string.Format(header, 0, 0, 0, 0));
        var startFragment = startHtml + Encoding.UTF8.GetByteCount(before);
        var endFragment = startFragment + Encoding.UTF8.GetByteCount(fragment);
        var endHtml = endFragment + Encoding.UTF8.GetByteCount(after);
        return string.Format(header, startHtml, endHtml, startFragment, endFragment) + before + fragment + after;
    }
    private static byte[] Join(params byte[][] parts) => parts.SelectMany(part => part).ToArray();

    private static readonly byte[] CrlfBom = Join([0xef, 0xbb, 0xbf], Utf8("# 메모장에서 저장한 글\r\n\r\n- 줄 끝은 CRLF\r\n- 맨 앞에 BOM\r\n"));
    private static readonly byte[] Showcase = Utf8(string.Join("\n",
        "# 마디 Windows 1단계",
        "",
        "**굵게**, *기울임*, `코드`, ~~취소선~~, [링크](https://github.com/ddiiwoong/madi).",
        "",
        "## 목록",
        "",
        "- 한글 · English · 日本語 · 😀",
        "  - 안쪽 목록",
        "- [ ] 할 일",
        "",
        "> 인용 — 캐럿이 없는 줄은 표식이 숨는다",
        "",
        "---",
        "",
        "### 코드",
        "",
        "```swift",
        "let 인사 = \"안녕\"",
        "print(인사)",
        "```",
        ""));

    /// <summary>블록 그림을 모두 담은 문서 — 캐럿은 끝 줄(블록 밖)에 둔다.</summary>
    private static readonly string BlocksDocument = string.Join("\n",
        "---",
        "title: 마디 Windows 2단계",
        "tags: [표, 다이어그램, 수식]",
        "---",
        "",
        "# 블록 그림",
        "",
        "| 기능 | 상태 | 수 |",
        "|:--|:-:|--:|",
        "| **표** | 완료 | 1 |",
        "| `코드` | [링크](https://github.com/ddiiwoong/madi) | 22 |",
        "",
        "```mermaid",
        "graph LR",
        "  A[열기] --> B[고치기] --> C[저장]",
        "```",
        "",
        "$$",
        "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
        "$$",
        "",
        "```math",
        "e^{i\\pi} + 1 = 0",
        "```",
        "",
        "![체크무늬](그림/dot.png)",
        "",
        "- [ ] 첫 일",
        "- [x] 끝낸 일",
        "",
        "> [!TIP]",
        "> 알림 상자 — 제목이 Tip으로 보인다",
        "",
        // 그림 블록 여섯 아래의 코드 블록 — 블록 위젯의 margin이 높이 지도를 어긋나게 해 복사 단추가 블록 위로 떴던 자리.
        "```js",
        "const a = 1;",
        "const b = 2;",
        "```",
        "",
        "끝",
        "");

    /// <summary>표 셋 — 칸 안의 <c>&lt;br&gt;</c>, 작은 표, 글 칸을 넘는 열 열짜리(긴 한국어 낱말 · 긴 주소 · 짧은 칸).</summary>
    private static readonly string TablesDocument = string.Join("\n",
        "# 표",
        "",
        "| 항목 | 내용 |",
        "|---|---|",
        "| 첫째 | 한 줄<br>두 줄 |",
        "",
        "| 이름 | 값 |",
        "|---|---|",
        "| 하나 | 1 |",
        "",
        // 넓은 표는 끝에 — 캐럿을 끝에 두면 화면이 아래로 굴러, `tables.png`에 이 표와 가로 스크롤 막대가 찍힌다.
        "| 열1 | 열2 | 열3 | 열4 | 열5 | 열6 | 열7 | 열8 | 열9 | 열10 |",
        "|---|---|---|---|---|---|---|---|---|---|",
        "| 긴글자긴글자긴글자 | https://github.com/ddiiwoong/madi/releases/download/v0.1.5/Madi-0.1.5-windows-x64-setup.exe | 셋 | 넷 | 다섯 | 여섯 | 일곱 | 여덟 | 아홉 | 열 |",
        "",
        "끝",
        "");

    /// <summary>
    /// 글 안의 수식 — 제목 하나, 글 둘, 목록 · 인용 · 링크 글 하나씩, 표 칸 하나(모두 일곱). 수식이 아닌 것(값 `$20`, 인라인 코드,
    /// 코드 블록, 링크 주소, `\$`)도 같은 문서에 둔다 — 그려진 수식이 일곱을 넘으면 규칙을 벗어난 것이다.
    /// </summary>
    private static readonly string InlineMathDocument = string.Join("\n",
        "# 식 $E=mc^2$ 이야기",
        "",
        "아인슈타인은 $E=mc^2$ 이라 썼고, 오일러는 $e^{i\\pi} + 1 = 0$ 이라 썼다.",
        "",
        "- 적분 $\\int_0^1 x\\,dx$",
        "",
        "> 인용 안의 $\\alpha + \\beta$",
        "",
        "[링크 글의 $\\sqrt{2}$](https://github.com/ddiiwoong/madi/releases/$x$)",
        "",
        "| 이름 | 식 |",
        "|---|---|",
        "| 피타고라스 | $a^2 + b^2 = c^2$ |",
        "| 코드 | `$x$`는 코드다 |",
        "",
        "값은 $20이고 $30이다. 글자 `$`는 \\$100처럼 쓴다.",
        "",
        "```swift",
        "let 수식 = \"$x^2$\"",
        "```",
        "",
        "끝",
        "");

    /// <summary>160×48 체크무늬 PNG(204바이트).</summary>
    private static readonly byte[] CheckerPng = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAKAAAAAwCAIAAAAZy+Y5AAAAk0lEQVR42u3aMQ0AMAhFQYxVT21VSjVVQTUwkcAlzG/4txKxb+reWanTL+4bCDAAwAAA6wPW" +
        "B6wPWB8wYAMBBgAYAGB9wPqA9QGP7Ru0dx8wYACAAQDWB6wPWB+wPmDABgIMADAAwPqA9QHrA54LbFAfHQAAAwCsD1gfsD5gfcCADQQYAGAAgPUB6wPWBwzY" +
        "QC37H0FebJUItSnGAAAAAElFTkSuQmCC");

    private static readonly Case[] Cases =
    [
        // "한글 메모\r\n"을 EUC-KR(CP949)로. 편집기는 읽되 그 꼴로 다시 쓰지는 않는다(저장은 UTF-8).
        new("cp949.txt", [0xc7, 0xd1, 0xb1, 0xdb, 0x20, 0xb8, 0xde, 0xb8, 0xf0, 0x0d, 0x0a], "euc-kr", false, "CRLF", "converted"),
        new("utf16le.txt", Join([0xff, 0xfe], Encoding.Unicode.GetBytes("메모장 UTF-16\r\n둘째 줄 😀\r\n")),
            "utf-16le", true, "CRLF", "exact"),
        new("mixed.log", Utf8("2026-11-22 10:00:01 INFO 시작\r\n2026-11-22 10:00:02 WARN 섞인 줄 끝\n끝\r"),
            "utf-8", false, "LF", "exact"),
        new("crlf-bom.md", CrlfBom, "utf-8", true, "CRLF", "exact"),
        new("lf-utf8.md", Utf8(string.Join("\n",
            "# 마디 Windows 0단계",
            "",
            "**굵게**, *기울임*, `코드`, [링크](https://github.com/ddiiwoong/madi).",
            "",
            "- 한글 · English · 日本語 · 😀",
            "- [ ] 할 일",
            "",
            "> 인용",
            "",
            "```swift",
            "let 인사 = \"안녕\"",
            "```",
            "")), "utf-8", false, "LF", "exact"),
    ];

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All),
    };

    private readonly Channel<JsonElement> inbox = Channel.CreateUnbounded<JsonElement>();
    private readonly List<string> notes = [];
    private bool started;
    private DispatcherTimer? watchdog;

    public void Receive(JsonElement message) => inbox.Writer.TryWrite(message);

    public void Note(string message) => notes.Add(message);

    /// <summary>
    /// 편집기가 이 시간 안에 끝내지 못하면(뜨지 않음, 답이 없음) 실패로 적고 닫는다.
    ///
    /// 전에는 3분이었다. 번역 장면이 진짜 릴리스에서 모델 두 벌(약 130MB)을 받아 wasm으로 두 번 옮기므로 그 안에 끝나지
    /// 않는다 — 이 문지기는 '멈췄다'를 잡는 **뒷문**이고, 기다리는 시간은 CI의 단계가 따로 잰다(`windows.yml`).
    /// </summary>
    public void StartWatchdog()
    {
        watchdog = new DispatcherTimer { Interval = TimeSpan.FromMinutes(15) };
        watchdog.Tick += (_, _) =>
        {
            watchdog.Stop();
            WriteFailure("시간을 넘겼다 — 편집기가 준비되지 않았거나 답하지 않았다");
            window.Finish(2, TimeSpan.Zero);
        };
        watchdog.Start();
    }

    // 없는 것(객체가 아닌 값)은 없는 것으로 — 편집기의 답 모양이 틀려도 예외가 아니라 실패로 적힌다.
    private static string? Field(JsonElement message, string name) =>
        Child(message, name) is { ValueKind: JsonValueKind.String } value ? value.GetString() : null;

    private static bool Flag(JsonElement message, string name) => Child(message, name).ValueKind == JsonValueKind.True;

    private static int Number(JsonElement message, string name) =>
        Child(message, name) is { ValueKind: JsonValueKind.Number } value && value.TryGetInt32(out var number) ? number : -1;

    private static double Real(JsonElement message, string name) =>
        Child(message, name) is { ValueKind: JsonValueKind.Number } value ? value.GetDouble() : double.NaN;

    private static JsonElement Child(JsonElement message, string name) =>
        message.ValueKind == JsonValueKind.Object && message.TryGetProperty(name, out var value) ? value : default;

    /// <summary>글의 배열 — 번역이 받아 둔 방향 목록(`ko-en`)을 이것으로 읽는다.</summary>
    private static List<string> Strings(JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var array)
        && array.ValueKind == JsonValueKind.Array
            ? array.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.String)
                .Select(item => item.GetString()!).ToList()
            : [];

    private static Dictionary<string, int> Counts(JsonElement value) =>
        value.ValueKind == JsonValueKind.Object
            ? value.EnumerateObject().ToDictionary(property => property.Name, property => property.Value.GetInt32())
            : [];

    private async Task<JsonElement> Digest()
    {
        window.Post(new { type = "smoke", action = "digest" });
        return await WaitFor("digest");
    }

    /// <summary>조건이 설 때까지 몇 번 다시 잰다(다이어그램 · 그림은 늦게 그려진다).</summary>
    private async Task<JsonElement> DigestUntil(Func<JsonElement, bool> done, double seconds = 30)
    {
        var deadline = DateTime.UtcNow.AddSeconds(seconds);
        while (true)
        {
            var digest = await Digest();
            if (done(digest) || DateTime.UtcNow > deadline) return digest;
            await Task.Delay(400);
        }
    }

    private readonly Channel<(MainWindow Window, JsonElement Message)> others = Channel.CreateUnbounded<(MainWindow, JsonElement)>();

    /// <summary>링크로 연 다른 창의 답.</summary>
    private async Task<JsonElement> WaitForOther(MainWindow from, string type, Func<JsonElement, bool>? match = null, double seconds = 20)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(seconds));
        try
        {
            while (true)
            {
                var (sender, message) = await others.Reader.ReadAsync(timeout.Token);
                if (sender == from && Field(message, "type") == type && (match?.Invoke(message) ?? true)) return message;
            }
        }
        catch (OperationCanceledException)
        {
            throw new TimeoutException($"{seconds}초 안에 다른 창의 '{type}'이 오지 않았다");
        }
    }

    /// <summary>지난 답을 버린다 — 다음에 기다리는 답이 이번 일의 것이게.</summary>
    private void DrainOthers()
    {
        while (others.Reader.TryRead(out _)) { }
    }

    private static async Task<T?> Until<T>(Func<T?> probe, double seconds) where T : class
    {
        var deadline = DateTime.UtcNow.AddSeconds(seconds);
        while (DateTime.UtcNow < deadline)
        {
            if (probe() is { } found) return found;
            await Task.Delay(200);
        }
        return probe();
    }

    /// <summary>두 번째 마디를 켠다 — 확인 실행의 이름(<c>smoke</c>)으로 넘기게. 끝 코드(넘겼으면 0, 곧 끝난다).</summary>
    private static async Task<int> Second(params string[] arguments)
    {
        using var process = Process.Start(Environment.ProcessPath!, ["--instance", "smoke", .. arguments])!;
        await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(30));
        return process.ExitCode;
    }

    private static string Link(string action, params (string Name, string Value)[] values) =>
        $"madi://{action}?" + string.Join("&", values.Select(value => $"{value.Name}={Uri.EscapeDataString(value.Value)}"));

    private async Task Capture(string name)
    {
        await using var stream = File.Create(Path.Combine(directory, name));
        await window.Core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
    }

    private async Task<JsonElement> WaitFor(string type, Func<JsonElement, bool>? match = null, double seconds = 15)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(seconds));
        try
        {
            while (true)
            {
                var message = await inbox.Reader.ReadAsync(timeout.Token);
                if (Field(message, "type") == type && (match?.Invoke(message) ?? true)) return message;
            }
        }
        catch (OperationCanceledException)
        {
            throw new TimeoutException($"{seconds}초 안에 '{type}'이 오지 않았다");
        }
    }

    private List<JsonElement> Drain()
    {
        var drained = new List<JsonElement>();
        while (inbox.Reader.TryRead(out var message)) drained.Add(message);
        return drained;
    }

    private static void AppendBytes(string path, byte[] bytes)
    {
        using var stream = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
        stream.Write(bytes);
    }

    private static string Sha(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    /// <summary>한글 음절의 수 — 번역이 실제로 한국어로 왔는지 가린다(같은 글이 그대로 돌아온 것을 '번역했다'로 읽지 않게).</summary>
    private static int Hangul(string text) => text.Count(ch => ch >= '\uac00' && ch <= '\ud7a3');

    /// <summary>
    /// 두 창이 **사람 눈에** 어떻게 놓였는가 — 번역본 창이 앞에 있는가, 화면 안인가, 원문 창에 덮이지 않았는가.
    ///
    /// 창이 <see cref="MainWindow.OpenWindows"/>에 있다는 것은 '열렸다'까지만 말한다. 사용자가 "새 창에 있다는데
    /// 안 보인다"고 한 자리를 가리려면 맨 앞 창(<see cref="WindowFrame.IsForeground"/>) · z-순서 · 덮인 넓이를 재야 한다.
    /// 자리는 모두 물리 화소다(<see cref="WindowFrame.Bounds"/> · <see cref="WindowFrame.WorkArea"/>가 그 단위로 답한다).
    /// </summary>
    private sealed record WindowPair(string Foreground, int SourceZ, int PaneZ, string SourceState, string PaneState,
        bool SourceShown, bool PaneShown, double Overlap, bool SourceInside, bool PaneInside,
        string Area, string Source, string Pane)
    {
        /// <summary>번역본 창이 앞에 · 화면 안에 · 원문 창에 덮이지 않고 떴는가. 확인 실행의 검사가 이것을 본다.</summary>
        public bool Front => Foreground == "번역본" && PaneZ >= 0 && PaneZ < SourceZ;

        public bool Clear => PaneShown && PaneInside && Overlap <= 2 * 2;

        public override string ToString() =>
            $"앞 창 {Foreground} · z(원문 {SourceZ} / 번역본 {PaneZ}) · 상태(원문 {SourceState} / 번역본 {PaneState})"
            + $" · 보임(원문 {SourceShown} / 번역본 {PaneShown}) · 덮인 넓이 {Overlap:F0}화소²"
            + $" · 화면 안(원문 {SourceInside} / 번역본 {PaneInside}) · 작업 영역 {Area} · 원문 {Source} · 번역본 {Pane}";
    }

    private static string Box(System.Windows.Rect rect) => $"{rect.Left},{rect.Top} {rect.Width}x{rect.Height}";

    private static WindowPair Measure(MainWindow source, MainWindow pane)
    {
        var area = WindowFrame.WorkArea(source);
        var left = WindowFrame.Bounds(source);
        var right = WindowFrame.Bounds(pane);
        return new WindowPair(
            WindowFrame.IsForeground(pane) ? "번역본" : WindowFrame.IsForeground(source) ? "원문" : "다른 창",
            WindowFrame.ZOrder(source), WindowFrame.ZOrder(pane),
            source.WindowState.ToString(), pane.WindowState.ToString(),
            source.IsVisible, pane.IsVisible,
            SideBySideLayout.OverlapArea(left, right),
            SideBySideLayout.Inside(area, left), SideBySideLayout.Inside(area, right),
            Box(area), Box(left), Box(right));
    }

    public async Task RunAsync(JsonElement ready)
    {
        if (started) return;
        started = true;
        var ok = true;
        var cases = new List<object>();
        var scenarios = new List<object>();
        // 설치 파일을 조용히 돌릴 인수 — CI가 result.json에서 읽어 정말 깔아 본다('업데이트' 장면이 채운다).
        string[] installArguments = [];
        string[] installArgumentsRelaunch = [];

        void Check(string name, bool pass, object? detail = null)
        {
            ok &= pass;
            scenarios.Add(new { name, pass, detail });
        }

        async Task Scenario(string name, Func<Task> body)
        {
            try
            {
                await body();
            }
            catch (Exception error)
            {
                Check(name, false, error.Message);
            }
        }

        Directory.CreateDirectory(directory);

        // 1. 바이트 그대로
        await Scenario("열기 — 바이트 그대로", async () =>
        {
            foreach (var sample in Cases)
            {
                var path = Path.Combine(directory, sample.Name);
                await File.WriteAllBytesAsync(path, sample.Bytes);
                var reply = await window.LoadFileAsync(path).WaitAsync(TimeSpan.FromSeconds(30))
                            ?? throw new InvalidOperationException($"{sample.Name}: 답이 없다");
                var pass = Field(reply, "type") == "opened"
                    && Field(reply, "encoding") == sample.Encoding
                    && Flag(reply, "bom") == sample.Bom
                    && Field(reply, "lineSeparator") == sample.LineSeparator
                    && Field(reply, "roundTrip") == sample.RoundTrip
                    && (sample.RoundTrip != "exact" || Field(reply, "sha256") == Sha(sample.Bytes));
                ok &= pass;
                cases.Add(new { name = sample.Name, pass, reply });
            }
        });

        // 2. 고쳐서 저장 — BOM · CRLF가 남는다. 내가 쓴 것을 바깥 변경으로 읽지 않는다.
        await Scenario("저장", async () =>
        {
            var path = Path.Combine(directory, "edit.md");
            await File.WriteAllBytesAsync(path, CrlfBom);
            await window.LoadFileAsync(path);
            Drain();
            window.Post(new { type = "smoke", action = "type", at = 0, text = "추가 " });
            await WaitFor("state", message => Flag(message, "dirty"));
            window.Run("save");
            await WaitFor("state", message => !Flag(message, "dirty"));
            var expected = Join([0xef, 0xbb, 0xbf], Utf8("추가 # 메모장에서 저장한 글\r\n\r\n- 줄 끝은 CRLF\r\n- 맨 앞에 BOM\r\n"));
            var written = await File.ReadAllBytesAsync(path);
            Check("저장 — BOM · CRLF 그대로", written.AsSpan().SequenceEqual(expected), new { bytes = written.Length, expected = expected.Length });
            await Task.Delay(1500);
            var echoed = Drain().Where(message => Field(message, "type") == "applied").Select(message => Field(message, "change")).ToList();
            Check("저장 — 내가 쓴 것을 바깥 변경으로 읽지 않는다", echoed.Count == 0, echoed);
        });

        // 2½. 서식 붙여넣기 — 다른 앱에서 복사한 서식 있는 글(HTML)은 마크다운으로(`core/richpaste.ts`). Ctrl+Shift+V · 코드 블록 안은 글만.
        //     끝으로 진짜 클립보드 — Word처럼 "HTML Format"을 Windows 클립보드에 두고 Ctrl+V(개발자 도구 프로토콜의 키와 Paste 명령)를
        //     보내 Chromium이 클립보드의 HTML을 붙여넣기 이벤트에 실어 주는지까지 본다.
        await Scenario("서식 붙여넣기", async () =>
        {
            var path = Path.Combine(directory, "paste.md");
            await File.WriteAllBytesAsync(path, Utf8("앞 글\n\n```\n코드\n```\n"));
            await window.LoadFileAsync(path);
            async Task<string> Text()
            {
                Drain();
                window.Post(new { type = "smoke", action = "digest" });
                return Field(await WaitFor("digest"), "text") ?? "";
            }
            async Task<string> TextAfterChange(string before)
            {
                var text = before;
                for (var tries = 0; tries < 30 && text == before; tries++)
                {
                    await Task.Delay(100);
                    text = await Text();
                }
                return text;
            }

            const string web = "<meta charset=\"utf-8\"><h2>제목</h2><p><b>굵게</b>와 <a href=\"https://example.com/\">링크</a></p>"
                + "<ul><li>하나</li><li>둘</li></ul>";
            var start = await Text();
            window.Post(new { type = "smoke", action = "caret", at = 3 });
            window.Post(new { type = "smoke", action = "pasteHtml", html = web, text = "제목\r\n굵게와 링크\r\n하나\r\n둘" });
            var converted = await TextAfterChange(start);
            Check("서식 붙여넣기 — HTML은 마크다운으로(제목 · 굵게 · 링크 · 목록), 글 줄 뒤면 빈 줄 하나 두고",
                converted == "앞 글\n\n## 제목\n\n**굵게**와 [링크](https://example.com/)\n\n- 하나\n- 둘\n\n```\n코드\n```\n", converted);

            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
            window.Post(new { type = "smoke", action = "pasteHtml", html = "<b>굵게만</b>", text = "굵게만", plain = true });
            var plain = await TextAfterChange(converted);
            Check("서식 붙여넣기 — Ctrl+Shift+V는 글만", plain == converted + "굵게만", plain);

            var code = plain.IndexOf("코드\n", StringComparison.Ordinal) + "코드".Length;
            window.Post(new { type = "smoke", action = "caret", at = code });
            window.Post(new { type = "smoke", action = "pasteHtml", html = "<b>x</b>", text = "x" });
            var inCode = await TextAfterChange(plain);
            Check("서식 붙여넣기 — 코드 블록 안은 글만", inCode == plain.Insert(code, "x"), inCode);

            // 진짜 클립보드 — Word가 두는 것과 같은 꼴(HTML Format의 머리 · 앞뒤를 감싼 문서 · 조각 표시)과 글.
            var fragment = "<p class=MsoNormal><b>워드</b>에서 <i>복사</i><o:p></o:p></p>";
            var data = new DataObject();
            data.SetData(DataFormats.Html, ClipboardHtml(fragment));
            data.SetData(DataFormats.UnicodeText, "워드에서 복사");
            Clipboard.SetDataObject(data, true);
            window.Post(new { type = "smoke", action = "type", at = inCode.Length, text = "\n" });
            var typed = await TextAfterChange(inCode);
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
            window.Activate();
            // 창이 앞에 오지 못해도(CI) 페이지는 초점이 있다고 여기게 — 편집 명령(Paste)은 초점 있는 편집 칸에만 간다.
            await window.Core.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled", "{\"enabled\":true}");
            window.Post(new { type = "smoke", action = "focus" });
            await Task.Delay(300);
            string Key(string kind) => JsonSerializer.Serialize(kind == "keyDown"
                ? new { type = kind, modifiers = 2, key = "v", code = "KeyV", windowsVirtualKeyCode = 86, commands = new[] { "Paste" } }
                : (object)new { type = kind, modifiers = 2, key = "v", code = "KeyV", windowsVirtualKeyCode = 86 });
            await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyDown"));
            await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyUp"));
            var fromClipboard = await TextAfterChange(typed);
            Check("서식 붙여넣기 — 진짜 클립보드(Word의 HTML Format)에서 Ctrl+V도 마크다운으로",
                fromClipboard == typed + "**워드**에서 *복사*", new { fromClipboard, typed = typed.Length });
        });

        // 2¾. 글자 누르기 · 서식 복사 — 진짜 마우스(개발자 도구 프로토콜의 Input.dispatchMouseEvent)로 숨긴 표식 옆 글자를 누르고 1px 움직였다
        //     떼면 캐럿(고른 글 없음)이 그 글자 옆에, 두 번 누르면 그 낱말. 고친 앞에는 누르자마자 표식이 드러나 글이 밀려 `* 그`처럼 몇 글자가
        //     골라졌다(사용자 — "글자 클릭을 하면 커서가 이동되는게 아니라 글자가 선택이 되는데"). 보이는 대로 복사 — 라이브 프리뷰에서 고르면
        //     표식이 드러나지 않고, 복사(Copy 명령)하면 Windows 클립보드에 보이는 글(표식 없이)과 "HTML Format"이 함께, 마디에 다시 붙이면
        //     서식이 마크다운으로 돌아온다. 원본 보기에서는 마크다운 글만(사용자 — "편집모드에서만 복사되게 하고 뷰어모드에서는 그냥 실제 문자만").
        await Scenario("누르기 · 서식 복사", async () =>
        {
            var path = Path.Combine(directory, "click.md");
            const string text = "앞 글자 **굵은 글자** 그리고 *기울임* 끝\n\n마지막 줄\n";
            await File.WriteAllBytesAsync(path, Utf8(text));
            await window.LoadFileAsync(path);
            async Task<JsonElement> Digest()
            {
                Drain();
                window.Post(new { type = "smoke", action = "digest" });
                return await WaitFor("digest");
            }
            Task Mouse(string kind, double x, double y, int clicks, int buttons) =>
                window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", JsonSerializer.Serialize(new
                {
                    type = kind, x, y, button = "left", buttons, clickCount = clicks,
                }));
            window.Activate();
            await window.Core.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled", "{\"enabled\":true}");
            window.Post(new { type = "smoke", action = "focus" });
            window.Post(new { type = "smoke", action = "caret", at = text.Length - 1 }); // 마지막 줄 — 첫 문단은 표식이 숨은 채
            await Task.Delay(300);
            Drain();
            window.Post(new { type = "smoke", action = "charBox", text = "그리고", index = 1 }); // '리' — 앞에 숨은 `**`가 있다
            var box = await WaitFor("box");
            var (x, y) = (Real(box, "x"), Real(box, "y"));
            var word = text.IndexOf("그리고", StringComparison.Ordinal);

            await Mouse("mousePressed", x, y, 1, 1);
            await Task.Delay(60);
            await Mouse("mouseMoved", x + 1, y, 0, 1);
            await Task.Delay(60);
            await Mouse("mouseReleased", x + 1, y, 1, 0);
            await Task.Delay(300);
            var clicked = Child(await Digest(), "selection");
            var (from, to) = (Number(clicked, "from"), Number(clicked, "to"));
            Check("누르기 — 글자를 누르면(손이 1px 떨려도) 고른 글 없이 캐럿이 그 글자 옆에, 떼면 묶음이 풀린다",
                Flag(box, "found") && from == to && from >= word + 1 && from <= word + 2 && !Flag(clicked, "held"),
                new { box = $"{x:0.#},{y:0.#}", from, to, word, held = Flag(clicked, "held") });

            window.Post(new { type = "smoke", action = "caret", at = text.Length - 1 });
            await Task.Delay(300);
            foreach (var clicks in new[] { 1, 2 })
            {
                await Mouse("mousePressed", x, y, clicks, 1);
                await Task.Delay(40);
                await Mouse("mouseReleased", x, y, clicks, 0);
                await Task.Delay(clicks == 1 ? 120 : 300);
            }
            var doubled = Child(await Digest(), "selection");
            Check("누르기 — 두 번 누르면 보이던 그 낱말(`그리고`)을 고른다",
                Number(doubled, "from") == word && Number(doubled, "to") == word + "그리고".Length, doubled);

            // 서식 복사 — 첫 문단을 골라 Copy 명령. 클립보드를 미리 비워 두고(다른 시나리오의 것과 섞이지 않게) 들어온 것을 읽는다.
            Clipboard.SetText("복사 전");
            var paragraph = text.IndexOf("\n", StringComparison.Ordinal);
            const string visible = "앞 글자 굵은 글자 그리고 기울임 끝";
            window.Post(new { type = "smoke", action = "select", from = 0, to = paragraph });
            window.Post(new { type = "smoke", action = "focus" });
            await Task.Delay(300);
            string Key(string kind, string command) => JsonSerializer.Serialize(kind == "keyDown"
                ? new { type = kind, modifiers = 2, key = command == "Copy" ? "c" : "v", code = command == "Copy" ? "KeyC" : "KeyV",
                    windowsVirtualKeyCode = command == "Copy" ? 67 : 86, commands = new[] { command } }
                : (object)new { type = kind, modifiers = 2, key = command == "Copy" ? "c" : "v", code = command == "Copy" ? "KeyC" : "KeyV",
                    windowsVirtualKeyCode = command == "Copy" ? 67 : 86 });
            await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyDown", "Copy"));
            await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyUp", "Copy"));
            string? plain = null;
            string? html = null;
            for (var tries = 0; tries < 30 && (plain is null or "복사 전" || html is null); tries++)
            {
                await Task.Delay(100);
                plain = Clipboard.ContainsText() ? Clipboard.GetText() : null;
                html = Clipboard.GetData(DataFormats.Html) as string;
            }
            var shown = Field(await Digest(), "firstLine");
            Check("보이는 대로 복사 — 고른 줄은 표식을 드러내지 않고, 클립보드에 보이는 글(표식 없이)과 HTML Format(굵게 · 기울임)이 함께",
                shown == visible && plain?.Replace("\r\n", "\n") == visible && html is not null
                && html.Contains("<strong>굵은 글자</strong>", StringComparison.Ordinal) && html.Contains("<em>기울임</em>", StringComparison.Ordinal)
                && !html.Contains("**", StringComparison.Ordinal),
                new { shown, plain, html = html?.Length > 600 ? html[..600] : html });

            // 다시 마디에 — 마지막 줄 끝에 붙이면 HTML을 옮긴 것이 아니라 마크다운 글 그대로.
            var before = Field(await Digest(), "text") ?? "";
            window.Post(new { type = "smoke", action = "caret", at = text.Length - 1 });
            await Task.Delay(200);
            await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyDown", "Paste"));
            await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyUp", "Paste"));
            var after = before;
            for (var tries = 0; tries < 30 && after == before; tries++)
            {
                await Task.Delay(100);
                after = Field(await Digest(), "text") ?? "";
            }
            Check("보이는 대로 복사 — 마디에 다시 붙이면 서식이 마크다운으로 돌아온다(`**굵은 글자**` · `*기울임*`)",
                after == before.Insert(text.Length - 1, text[..paragraph]), new { after });

            // 원본 보기 — 쓴 그대로(마크다운 글만, HTML 없이). 글꼴 · 줄 높이는 라이브 프리뷰와 같다.
            var previewStyle = Child(await Digest(), "firstLineStyle");
            window.Run("toggleSource");
            for (var tries = 0; tries < 30 && !window.State.Source; tries++) await Task.Delay(100);
            await Task.Delay(300);
            var sourceStyle = Child(await Digest(), "firstLineStyle");
            static bool Pretendard(string? font) => font?.TrimStart().TrimStart('"').StartsWith("Pretendard", StringComparison.Ordinal) == true;
            Check("원본 보기 — 본문은 라이브 프리뷰와 같은 글꼴(Pretendard) · 같은 줄 높이",
                Pretendard(Field(previewStyle, "font")) && Pretendard(Field(sourceStyle, "font"))
                && Math.Abs(Real(previewStyle, "height") - Real(sourceStyle, "height")) < 0.5,
                new { preview = previewStyle.ToString(), source = sourceStyle.ToString() });
            Clipboard.SetText("복사 전");
            window.Post(new { type = "smoke", action = "select", from = 0, to = paragraph });
            window.Post(new { type = "smoke", action = "focus" });
            await Task.Delay(300);
            await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyDown", "Copy"));
            await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyUp", "Copy"));
            string? sourcePlain = null;
            for (var tries = 0; tries < 30 && sourcePlain is null or "복사 전"; tries++)
            {
                await Task.Delay(100);
                sourcePlain = Clipboard.ContainsText() ? Clipboard.GetText() : null;
            }
            var sourceHtml = Clipboard.GetData(DataFormats.Html) as string;
            var sourceShown = window.State.Source;
            window.Run("toggleSource");
            for (var tries = 0; tries < 30 && window.State.Source; tries++) await Task.Delay(100);
            Check("보이는 대로 복사 — 원본 보기에서는 마크다운 글 그대로, HTML은 두지 않는다",
                sourceShown && sourcePlain?.Replace("\r\n", "\n") == text[..paragraph] && sourceHtml is null,
                new { sourceShown, sourcePlain, sourceHtml });
        });

        // 2^13/16. 그림 넣기 · Tab 들여쓰기 — 진짜 Windows 클립보드에 그림(CF_DIB)을 두고 진짜 Ctrl+V를 보내 문서 옆 `.assets`에 PNG가
        //     생기고 그림 줄이 들어가고 그림이 그려지는지. 저장하지 않은 문서는 임시 폴더에 두었다가 처음 저장할 때 문서 옆으로 옮겨
        //     붙는지. 끌어놓기는 같은 길(`dropPaths` — 진짜 OLE 끌기는 자동으로 만들 수 없다). 끝으로 진짜 Tab · Shift+Tab 키.
        await Scenario("그림 · Tab", async () =>
        {
            var folder = Path.Combine(directory, "images");
            Directory.CreateDirectory(folder);
            var path = Path.Combine(folder, "노트.md");
            await File.WriteAllBytesAsync(path, Utf8("앞 글\n"));
            await window.LoadFileAsync(path);

            async Task<string> Text()
            {
                Drain();
                window.Post(new { type = "smoke", action = "digest" });
                return Field(await WaitFor("digest"), "text") ?? "";
            }
            async Task<string> TextAfterChange(string before, double seconds = 10)
            {
                var text = before;
                for (var tries = 0; tries < seconds * 10 && text == before; tries++)
                {
                    await Task.Delay(100);
                    text = await Text();
                }
                return text;
            }
            // 진짜 Ctrl+V — 창이 앞에 오지 못해도(CI) 페이지는 초점이 있다고 여기게. 붙여넣기 명령은 초점 있는 편집 칸에만 간다.
            static async Task PressCtrlV(MainWindow target)
            {
                target.Activate();
                await target.Core.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled", "{\"enabled\":true}");
                target.Post(new { type = "smoke", action = "focus" });
                await Task.Delay(300);
                string Key(string kind) => JsonSerializer.Serialize(kind == "keyDown"
                    ? new { type = kind, modifiers = 2, key = "v", code = "KeyV", windowsVirtualKeyCode = 86, commands = new[] { "Paste" } }
                    : (object)new { type = kind, modifiers = 2, key = "v", code = "KeyV", windowsVirtualKeyCode = 86 });
                await target.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyDown"));
                await target.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", Key("keyUp"));
            }
            // 화면 캡처처럼 그림만(CF_DIB) — 글은 두지 않는다. 그림판 · 캡처 도구가 두는 꼴이다.
            void PutImageOnClipboard()
            {
                var frame = BitmapFrame.Create(new MemoryStream(CheckerPng));
                var data = new DataObject();
                data.SetData(DataFormats.Bitmap, frame);
                Clipboard.SetDataObject(data, true);
            }

            var start = await Text();
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
            PutImageOnClipboard();
            await PressCtrlV(window);
            var pasted = await TextAfterChange(start, seconds: 20);
            var assets = Path.Combine(folder, "노트.assets");
            var written = Directory.Exists(assets) ? Directory.GetFiles(assets) : [];
            var shown = await DigestUntil(message => Counts(Child(Child(message, "blocks"), "kinds")).GetValueOrDefault("image") == 1,
                                          seconds: 15);
            Check("그림 붙여넣기 — 진짜 클립보드(CF_DIB)에서 Ctrl+V로 `노트.assets`에 PNG가 생기고 그림 줄이 들어가고 그려진다",
                pasted.StartsWith("앞 글\n\n![image-", StringComparison.Ordinal)
                && pasted.Contains("](노트.assets/image-", StringComparison.Ordinal)
                && written.Length == 1 && Path.GetExtension(written.ElementAtOrDefault(0) ?? "") == ".png"
                && Counts(Child(Child(shown, "blocks"), "kinds")).GetValueOrDefault("image") == 1,
                new { pasted, written = written.Select(file => Path.GetFileName(file)), blocks = Counts(Child(Child(shown, "blocks"), "kinds")) });
            // 캐럿이 그림 줄에 있으면 그 줄은 원문으로 보인다 — 넣자마자 그림이 보이려면 다음 줄에 있어야 한다.
            var imageAt = pasted.IndexOf("![image-", StringComparison.Ordinal);
            var imageLine = imageAt < 0 ? -1 : pasted[..imageAt].Count(character => character == '\n') + 1;
            Check("그림 붙여넣기 — 캐럿은 그림 다음 줄(넣자마자 그림이 보인다)",
                Number(shown, "caretLine") == imageLine + 1, new { caretLine = Number(shown, "caretLine"), imageLine });

            // 글이 함께 있는 대지(웹 페이지 복사)는 글이다 — 그림을 넣지 않는다.
            var beforeText = await Text();
            var imagesBefore = beforeText.Split("![image-").Length;
            var withText = new DataObject();
            withText.SetData(DataFormats.Bitmap, BitmapFrame.Create(new MemoryStream(CheckerPng)));
            withText.SetData(DataFormats.UnicodeText, "설명 글");
            withText.SetData(DataFormats.Html, ClipboardHtml("<p>설명 글</p>"));
            Clipboard.SetDataObject(withText, true);
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
            await PressCtrlV(window);
            var textPasted = await TextAfterChange(beforeText, seconds: 10);
            Check("그림 붙여넣기 — 글이 함께 있으면 글을 붙인다(Word · 웹 페이지 복사 — 그림을 넣지 않는다)",
                textPasted.Contains("설명 글", StringComparison.Ordinal)
                && textPasted.Split("![image-").Length == imagesBefore
                && Directory.GetFiles(assets).Length == 1,
                new { textPasted, written = Directory.GetFiles(assets).Length });

            // 끌어놓기 — 문서 폴더 밖의 그림은 assets로 복사하고, 안의 그림은 그 자리를 가리킨다.
            var outside = Path.Combine(directory, "밖에 있는 사진.png");
            await File.WriteAllBytesAsync(outside, CheckerPng);
            var inside = Path.Combine(folder, "그림", "안에 있는 사진.png");
            Directory.CreateDirectory(Path.GetDirectoryName(inside)!);
            await File.WriteAllBytesAsync(inside, CheckerPng);
            var beforeDrop = await Text();
            window.Post(new { type = "smoke", action = "dropPaths", at = 0, paths = new[] { outside, inside } });
            var dropped = await TextAfterChange(beforeDrop, seconds: 15);
            // 한글은 인코딩하지 않는다 — 링크를 깨뜨리는 공백만(`ImageAttachment.EncodedPath`).
            Check("끌어놓기 — 밖의 그림은 assets로 복사하고 안의 그림은 그 자리를 가리킨다(놓은 자리에)",
                dropped.StartsWith("![밖에 있는 사진](노트.assets/밖에%20있는%20사진.png)\n\n![안에 있는 사진](그림/안에%20있는%20사진.png)\n\n",
                                   StringComparison.Ordinal)
                && File.Exists(Path.Combine(assets, "밖에 있는 사진.png")),
                new { dropped = dropped[..Math.Min(dropped.Length, 180)] });

            // 저장하지 않은 문서 — 붙이면 임시 폴더(절대 경로), 처음 저장하면 문서 옆으로 복사하고 링크를 상대 경로로.
            var staging = ImageImport.StagingFolder;
            MainWindow.Observer = (from, message) =>
            {
                if (from != window) others.Writer.TryWrite((from, message));
            };
            var openBefore = MainWindow.OpenWindows.ToList();
            window.Run("new");
            var fresh = await Until(() => MainWindow.OpenWindows.Except(openBefore).FirstOrDefault(), 20);
            if (fresh is null)
            {
                MainWindow.Observer = null;
                Check("저장하지 않은 문서 — 새 창이 열린다", false, "새 창이 열리지 않았다");
                return;
            }
            try
            {
                await WaitForOther(fresh, "state", seconds: 20);
                PutImageOnClipboard();
                await PressCtrlV(fresh);
                var stagedText = "";
                for (var tries = 0; tries < 100; tries++)
                {
                    DrainOthers();
                    fresh.Post(new { type = "smoke", action = "digest" });
                    stagedText = Field(await WaitForOther(fresh, "digest", seconds: 20), "text") ?? "";
                    if (stagedText.Contains("![image-", StringComparison.Ordinal)) break;
                    await Task.Delay(200);
                }
                Check("저장하지 않은 문서 — 붙여 넣은 그림은 임시 폴더에 두고 절대 경로로 적는다(저장하기 전에도 보인다)",
                    stagedText.Contains("![image-", StringComparison.Ordinal)
                    && stagedText.Contains(ImageAttachment.EncodedPath(staging), StringComparison.Ordinal),
                    new { stagedText, staging });

                var savedPath = Path.Combine(folder, "새 노트.md");
                var newAssets = Path.Combine(folder, "새 노트.assets");
                MainWindow.SaveAsPathOverride = savedPath;
                fresh.Run("save");
                // 링크를 고친 뒤 자동 저장이 파일에 쓴다 — 파일의 글로 본다.
                var fileText = "";
                for (var tries = 0; tries < 150; tries++)
                {
                    if (File.Exists(savedPath)) fileText = await File.ReadAllTextAsync(savedPath);
                    if (fileText.Contains("](새%20노트.assets/", StringComparison.Ordinal)) break;
                    await Task.Delay(200);
                }
                var copied = Directory.Exists(newAssets) ? Directory.GetFiles(newAssets) : [];
                Check("처음 저장 — 잠시 둔 그림을 문서 옆으로 복사하고 링크를 상대 경로로 고친다(임시 폴더의 그림은 남는다)",
                    fileText.Contains("](새%20노트.assets/image-", StringComparison.Ordinal) && copied.Length == 1
                    && Directory.GetFiles(staging, "image-*.png").Length >= 1,
                    new { fileText, copied = copied.Select(file => Path.GetFileName(file)), staged = Directory.GetFiles(staging).Length });
            }
            finally
            {
                MainWindow.SaveAsPathOverride = null;
                MainWindow.Observer = null;
                foreach (var extra in MainWindow.OpenWindows.Where(other => other != window).ToList()) extra.Close();
                DrainOthers();
            }

            // Tab · Shift+Tab — 진짜 키. 목록 줄은 들여쓰고, 목록이 아닌 줄은 탭 글자(초점이 편집기에 남아 있다는 증거다).
            var listPath = Path.Combine(folder, "목록.md");
            await File.WriteAllBytesAsync(listPath, Utf8("- 위\n- 아래\n\n문단\n"));
            await window.LoadFileAsync(listPath);
            window.Activate();
            await window.Core.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled", "{\"enabled\":true}");
            window.Post(new { type = "smoke", action = "focus" });
            await Task.Delay(300);
            async Task PressTab(bool shift)
            {
                var modifiers = shift ? 8 : 0;
                foreach (var kind in new[] { "rawKeyDown", "keyUp" })
                {
                    await window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", JsonSerializer.Serialize(new
                    {
                        type = kind, modifiers, key = "Tab", code = "Tab", windowsVirtualKeyCode = 9,
                    }));
                }
            }
            window.Post(new { type = "smoke", action = "caret", at = "- 위\n- 아래".Length });
            var beforeTab = await Text();
            await PressTab(shift: false);
            var indented = await TextAfterChange(beforeTab);
            await PressTab(shift: true);
            var outdented = await TextAfterChange(indented);
            await PressTab(shift: true);
            await Task.Delay(500);
            var again = await Text();
            Check("Tab — 진짜 Tab 키로 목록 항목을 위 항목의 하위로, Shift+Tab으로 되돌리고, 맨 앞 항목에서는 아무것도 하지 않는다",
                indented == "- 위\n  - 아래\n\n문단\n" && outdented == "- 위\n- 아래\n\n문단\n" && again == outdented,
                new { indented, outdented, again });

            window.Post(new { type = "smoke", action = "caret", at = "- 위\n- 아래\n\n문단".Length });
            var beforePlain = await Text();
            await PressTab(shift: false);
            var tabbed = await TextAfterChange(beforePlain);
            Check("Tab — 목록이 아닌 줄에서는 탭 글자를 넣는다(초점이 편집기 밖으로 나가지 않는다)",
                tabbed == "- 위\n- 아래\n\n문단\t\n", tabbed);
            await Capture("images.png");
        });

        // 2⅞. 링크 알아보기 — 진짜 마우스를 링크 위에 올리면 링크(밑줄이 진해진다), Ctrl을 누르고 올리면 손 모양. 말풍선(title)은 없다(사용자 —
        //     "말풍선까지는 필요없는데"). 글 속의 맨 주소도 링크다. 누르지는 않는다(기본 브라우저가 뜬다).
        await Scenario("링크 알아보기", async () =>
        {
            var path = Path.Combine(directory, "links-hover.md");
            const string text = "앞 [마디](https://example.com/madi) 와 https://example.org/x 끝\n\n마지막 줄\n";
            await File.WriteAllBytesAsync(path, Utf8(text));
            await window.LoadFileAsync(path);
            window.Activate();
            window.Post(new { type = "smoke", action = "caret", at = text.Length - 1 });
            await Task.Delay(300);
            Task Move(double x, double y, int modifiers) =>
                window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", JsonSerializer.Serialize(new
                {
                    type = "mouseMoved", x, y, buttons = 0, modifiers,
                }));
            async Task<(JsonElement Plain, JsonElement Ctrl)> Hover(string word)
            {
                Drain();
                window.Post(new { type = "smoke", action = "charBox", text = word, index = 1 });
                var box = await WaitFor("box");
                var (x, y) = (Real(box, "x"), Real(box, "y"));
                await Move(x, y, 0);
                await Task.Delay(150);
                Drain();
                window.Post(new { type = "smoke", action = "pointAt", x, y });
                var plain = await WaitFor("point");
                await Move(x + 1, y, 2); // Ctrl
                await Task.Delay(150);
                Drain();
                window.Post(new { type = "smoke", action = "pointAt", x = x + 1, y });
                var ctrl = await WaitFor("point");
                await Move(x, y, 0);
                return (plain, ctrl);
            }
            var (linkPlain, linkCtrl) = await Hover("마디");
            var (barePlain, bareCtrl) = await Hover("example.org");
            var (textPlain, textCtrl) = await Hover("마지막");
            static bool Shows(JsonElement point) => Flag(point, "link") && Field(point, "title") is null;
            Check("링크 알아보기 — 링크 · 글 속의 맨 주소는 링크(말풍선 없이), Ctrl을 누르면 손 모양, 그냥은 글자 커서",
                Shows(linkPlain) && Field(linkPlain, "cursor") != "pointer"
                && Shows(linkCtrl) && Field(linkCtrl, "cursor") == "pointer" && Flag(linkCtrl, "ctrl")
                && Shows(barePlain) && Field(bareCtrl, "cursor") == "pointer"
                && !Flag(textPlain, "link") && Field(textCtrl, "cursor") != "pointer",
                new { linkPlain, linkCtrl, barePlain, bareCtrl, textPlain, textCtrl });
        });

        // 2¹⁵/₁₆. 각주 — 참조 `[^1]`은 괄호가 접히고 라벨이 작은 위첨자로, 정의 줄은 `[^`와 `]: `가 접히고 라벨이 위첨자 머리로(macOS판과 같다).
        //     진짜 Ctrl+클릭으로 오간다: 참조에서 정의의 글 앞으로, 정의의 라벨에서 첫 참조 뒤로. 브라우저는 열리지 않는다(문서 안에서 움직인다).
        await Scenario("각주", async () =>
        {
            var path = Path.Combine(directory, "footnotes.md");
            const string text = "첫 문단[^1]이다.\n\n둘째 문단[^note]과 정의 없는[^없음] 참조.\n\n[^1]: 각주 글\n[^note]: 두 번째 각주\n";
            var original = Utf8(text);
            await File.WriteAllBytesAsync(path, original);
            await window.LoadFileAsync(path);
            window.Activate();
            await window.Core.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled", "{\"enabled\":true}");
            window.Post(new { type = "smoke", action = "focus" });
            async Task<JsonElement> Digest()
            {
                Drain();
                window.Post(new { type = "smoke", action = "digest" });
                return await WaitFor("digest");
            }
            Task Mouse(string kind, double x, double y, int buttons, int modifiers) =>
                window.Core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", JsonSerializer.Serialize(new
                {
                    type = kind, x, y, button = "left", buttons, clickCount = 1, modifiers,
                }));
            // 라벨 글자의 화면 자리 — 접힌 `[^` 사이에 있어도 그려진 자리를 받는다.
            async Task<(double X, double Y)> Label(string around)
            {
                Drain();
                window.Post(new { type = "smoke", action = "charBox", text = around, index = 2 });
                var box = await WaitFor("box");
                if (!Flag(box, "found")) throw new InvalidOperationException($"'{around}'의 라벨을 찾지 못했다");
                return (Real(box, "x"), Real(box, "y"));
            }
            async Task<int> CtrlClick(string around)
            {
                var (x, y) = await Label(around);
                await Mouse("mousePressed", x, y, 1, 2); // 2 = Ctrl
                await Task.Delay(60);
                await Mouse("mouseReleased", x, y, 0, 2);
                await Task.Delay(300);
                return Number(Child(await Digest(), "selection"), "from");
            }

            window.Post(new { type = "smoke", action = "caret", at = text.Length - 1 }); // 마지막 정의 줄 — 위의 줄들은 꾸민 모습
            await Task.Delay(300);
            var shown = await Digest();
            var footnotes = Child(shown, "footnotes").ValueKind == JsonValueKind.Array
                ? Child(shown, "footnotes").EnumerateArray().ToList() : [];
            // 네 자리: 참조 둘(`1` · `note`)과 정의 둘(`1` · `note` — 캐럿이 있는 정의 줄도 라벨은 위첨자다). 정의 없는 `없음`은 없다.
            Check("각주 — 참조와 정의의 라벨이 작은 위첨자(올려 그린다), 괄호는 접힌다",
                footnotes.Select(label => Field(label, "text")).SequenceEqual(new string?[] { "1", "note", "1", "note" })
                && footnotes.Select(label => Field(label, "role")).SequenceEqual(
                    new string?[] { "reference", "reference", "definition", "definition" })
                && footnotes.All(label => Field(label, "verticalAlign") != "baseline" && Field(label, "fontSize") is { } size
                    && double.Parse(size.Replace("px", ""), CultureInfo.InvariantCulture) < 15)
                && Field(shown, "firstLine") == "첫 문단1이다.",
                new
                {
                    footnotes = footnotes.Select(label => new
                    {
                        text = Field(label, "text"), role = Field(label, "role"),
                        size = Field(label, "fontSize"), align = Field(label, "verticalAlign"),
                    }),
                    firstLine = Field(shown, "firstLine"),
                });
            // 정의가 없는 `[^없음]`은 각주가 아니다 — 쓴 그대로 보인다(참조 링크와 같은 약속).
            Check("각주 — 정의 없는 참조는 위첨자가 아니라 쓴 그대로",
                footnotes.All(label => Field(label, "text") != "없음"),
                footnotes.Select(label => Field(label, "text")));

            var toDefinition = await CtrlClick("[^1]이다");
            var toReference = await CtrlClick("[^1]: ");
            Check("각주 — Ctrl+클릭으로 오간다(참조 → 정의의 글 앞, 정의 → 첫 참조 뒤)",
                toDefinition == text.IndexOf("각주 글", StringComparison.Ordinal)
                && toReference == text.IndexOf("[^1]", StringComparison.Ordinal) + "[^1]".Length,
                new { toDefinition, toReference, definition = text.IndexOf("각주 글", StringComparison.Ordinal) });

            await Capture("footnotes.png");
            var untouched = await File.ReadAllBytesAsync(path);
            Check("각주 — 오가도 파일은 그대로", untouched.AsSpan().SequenceEqual(original), new { bytes = untouched.Length });
        });

        // 3. 로그 — 따라 보기, 끝에 붙는 줄, 둘로 나눠 쓴 한 글자
        await Scenario("로그", async () =>
        {
            var path = Path.Combine(directory, "follow.log");
            await File.WriteAllBytesAsync(path, Utf8("줄 1\n줄 2\n"));
            await window.LoadFileAsync(path);
            Check("로그 — 따라 보기 · 원본 보기로 연다", window.State.Follow && window.State.Source, window.State);
            Drain();
            AppendBytes(path, Utf8("줄 3\n"));
            var first = await WaitFor("applied");
            Check("로그 — 붙은 줄을 들이고 끝을 따라간다",
                Field(first, "change") == "append" && Number(first, "lines") == 4 && Flag(first, "atEnd"), first);
            AppendBytes(path, [0x61, 0xed, 0x95]);
            var half = await WaitFor("applied");
            AppendBytes(path, [0x9c, 0x0a]);
            var rest = await WaitFor("applied");
            window.Post(new { type = "smoke", action = "digest" });
            var digest = await WaitFor("digest");
            var onDisk = await File.ReadAllBytesAsync(path);
            Check("로그 — 둘로 나눠 쓴 글자도 한 번만, 편집기 글 = 파일",
                Field(half, "change") == "append" && Field(rest, "change") == "append"
                && Field(digest, "sha256") == Sha(onDisk) && (Field(digest, "text") ?? "").EndsWith("a한\n", StringComparison.Ordinal),
                new { half, rest, digest });
            // 글 파일(로그)의 원본 보기는 고정폭 그대로 — 마크다운의 원본 보기만 본문 글꼴이다.
            var logFont = Field(Child(digest, "firstLineStyle"), "font") ?? "";
            Check("로그 — 글 파일의 원본 보기는 고정폭(IBM Plex Mono)", logFont.TrimStart().TrimStart('"').StartsWith("IBM Plex Mono", StringComparison.Ordinal),
                logFont);
        });

        // 4. 부딪침 — 고친 것이 있는데 바깥에서 바뀌면 섞지 않는다. 자동 저장도 멈춘다.
        await Scenario("부딪침", async () =>
        {
            var path = Path.Combine(directory, "conflict.md");
            var original = Utf8("원래 글\n");
            await File.WriteAllBytesAsync(path, original);
            await window.LoadFileAsync(path);
            Drain();
            window.Post(new { type = "smoke", action = "type", at = 0, text = "x" });
            await WaitFor("state", message => Flag(message, "dirty"));
            AppendBytes(path, Utf8("바깥 줄\n"));
            var applied = await WaitFor("applied");
            Check("부딪침 — 섞지 않고 띠로 묻는다", Field(applied, "change") == "conflict" && window.State.Conflict, applied);
            await Task.Delay(2500); // 자동 저장(1.5초)보다 오래
            var untouched = await File.ReadAllBytesAsync(path);
            Check("부딪침 — 고를 때까지 자동 저장이 쓰지 않는다", untouched.AsSpan().SequenceEqual(Join(original, Utf8("바깥 줄\n"))));
            window.Run("keepMine");
            await WaitFor("state", message => !Flag(message, "dirty") && !Flag(message, "conflict"));
            var mine = await File.ReadAllBytesAsync(path);
            Check("부딪침 — '내 것 지키기'는 여기 것을 쓴다", mine.AsSpan().SequenceEqual(Utf8("x원래 글\n")));
        });

        // 5. 라이브 프리뷰 · 목차 화면
        await Scenario("화면", async () =>
        {
            var path = Path.Combine(directory, "showcase.md");
            await File.WriteAllBytesAsync(path, Showcase);
            await window.LoadFileAsync(path);
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
            Drain();
            window.Run("toggleOutline");
            await WaitFor("state", message => Flag(message, "outline"));
            await Task.Delay(700);
            window.Post(new { type = "smoke", action = "digest" });
            var digest = await WaitFor("digest");
            Check("화면 — 라이브 프리뷰가 장식을 단다", Number(digest, "previewDecorations") > 10, Number(digest, "previewDecorations"));
            // 언어 꾸러미는 처음 보일 때 싣는다 — 실릴 때까지 다시 잰다.
            var colored = await DigestUntil(message => Field(message, "codeKeyword") is { } color
                && color != Field(Child(message, "colors"), "text"), seconds: 15);
            Check("화면 — 코드 블록에 문법 색(Swift의 let이 본문과 다른 색)",
                Field(colored, "codeKeyword") is { } keyword && keyword != Field(Child(colored, "colors"), "text"),
                new { keyword = Field(colored, "codeKeyword"), text = Field(Child(colored, "colors"), "text") });
            await Capture("editor.png");
            window.Run("toggleOutline");
            await WaitFor("state", message => !Flag(message, "outline"));

            // 코드 복사 단추 — 마우스를 코드 블록에 올리면 뜨고, 누르면 펜스를 뺀 코드가 클립보드에(Windows의 CRLF로). 실제 클립보드를 읽는다.
            Clipboard.SetText("복사 전");
            window.Activate();
            window.Post(new { type = "smoke", action = "hoverCode" });
            var hovered = await DigestUntil(message => Flag(Child(message, "codeCopy"), "shown"), seconds: 10);
            await Capture("codecopy.png");
            window.Post(new { type = "smoke", action = "codeCopyPress" });
            var expectedCode = "let 인사 = \"안녕\"\r\nprint(인사)";
            string? clipboard = null;
            for (var tries = 0; tries < 30 && clipboard != expectedCode; tries++)
            {
                await Task.Delay(100);
                clipboard = Clipboard.ContainsText() ? Clipboard.GetText() : null;
            }
            var pressed = Child(await Digest(), "codeCopy");
            Check("코드 복사 — 코드 블록 위에 마우스를 두면 단추가 블록 안에 뜨고, 누르면 펜스를 뺀 코드가 클립보드에(Win32, CRLF) · '복사됨'",
                Flag(Child(hovered, "codeCopy"), "shown") && Flag(Child(hovered, "codeCopy"), "inside")
                && Field(Child(hovered, "codeCopy"), "language") == "swift"
                && clipboard == expectedCode && Field(pressed, "label") == "복사됨" && Field(pressed, "via") == "host",
                new { hovered = Child(hovered, "codeCopy"), pressed, clipboard });
        });

        // 5½. 표 — 열이 많아도 한국어가 음절마다 꺾이지 않는다(머리 칸 한 줄), 넘치는 표만 가로로 굴리고 글 칸은 창 폭 그대로, 칸 안의
        // `<br>`은 줄바꿈(사용자 — "윈도우에서 표를 볼때 깨진다"). 전에는 열 열짜리 표의 열이 47px까지 좁아져 `열10`이 `열 / 1 / 0`으로 섰다. '블록' 앞에 둔다 — '모양'은 '블록'이 연
        // 문서가 창에 있다고 본다(뒤에 두었더니 굵게를 다른 문서에 눌렀다).
        await Scenario("표", async () =>
        {
            var path = Path.Combine(directory, "tables.md");
            await File.WriteAllBytesAsync(path, Utf8(TablesDocument));
            await window.LoadFileAsync(path);
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
            var digest = await DigestUntil(message =>
            {
                var tables = Child(Child(message, "tables"), "tables");
                return tables.ValueKind == JsonValueKind.Array && tables.GetArrayLength() == 3
                    && tables.EnumerateArray().All(table => Number(table, "floors") == Number(table, "columns"));
            });
            var report = Child(digest, "tables");
            var tables = Child(report, "tables").ValueKind == JsonValueKind.Array ? Child(report, "tables").EnumerateArray().ToList() : [];
            Check("표 — 열 열짜리 표도 머리 칸이 한 줄(음절마다 꺾이지 않는다), 넘치는 표는 가로로 굴리고 글 칸은 창 폭 그대로",
                tables.Count == 3 && Number(tables[2], "headerLines") == 1 && Flag(tables[2], "scrolls") && Flag(report, "editorFits"),
                report);
            Check("표 — 글 칸에 드는 표는 굴리지 않는다, 칸 안의 <br>은 줄바꿈",
                tables.Count == 3 && !Flag(tables[0], "scrolls") && !Flag(tables[1], "scrolls") && Number(tables[0], "breaks") == 1,
                report);
            await Capture("tables.png");
        });

        // 5¾. 인라인 수식 — 글 · 제목 · 목록 · 인용 · 링크 글 · 표 칸 안의 `$…$`를 KaTeX 인라인 모드로 그린다(일곱). 값(`$20`) ·
        // 인라인 코드 · 코드 블록 · 링크 주소는 수식이 아니다. 캐럿이 닿은 줄은 원문(다른 인라인 표식과 같다).
        await Scenario("인라인 수식", async () =>
        {
            List<JsonElement> Spans(JsonElement message)
            {
                var found = Child(Child(message, "inlineMath"), "spans");
                return found.ValueKind == JsonValueKind.Array ? found.EnumerateArray().ToList() : [];
            }

            var path = Path.Combine(directory, "inlinemath.md");
            await File.WriteAllBytesAsync(path, Utf8(InlineMathDocument));
            await window.LoadFileAsync(path);
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
            var digest = await DigestUntil(
                message => Spans(message) is { Count: >= 7 } found && found.All(span => Field(span, "state") != "pending"),
                seconds: 20);
            var report = Child(digest, "inlineMath");
            var spans = Spans(digest);
            Check("인라인 수식 — 글 · 제목 · 목록 · 인용 · 링크 글 · 표 칸의 `$…$` 일곱을 KaTeX로 그린다(값 · 코드 · 링크 주소는 아니다)",
                spans.Count == 7 && spans.All(span => Field(span, "state") == "ready" && Flag(span, "katex")), report);
            Check("인라인 수식 — 인라인 모드다(글줄을 깨지 않는다), 글자 크기는 둘레와 같고 글줄 안에 앉는다",
                spans.Count == 7 && spans.All(span => Number(span, "display") == 0 && Flag(span, "sameSize") && Flag(span, "onLine")),
                report);
            Check("인라인 수식 — 표 칸 안에도 그린다", spans.Count(span => Field(span, "around") == "td") == 1, report);
            await Capture("inlinemath.png");

            // 캐럿이 닿은 줄은 원문 — 제목 줄(1)로 캐럿을 보내면 그 줄의 수식 하나가 원문이 된다.
            window.Post(new { type = "smoke", action = "caret", at = 3 });
            var revealed = await DigestUntil(message => Spans(message).Count == 6, seconds: 10);
            Check("인라인 수식 — 캐럿이 닿은 줄은 원문 그대로(다른 인라인 표식과 같다)",
                Spans(revealed).Count == 6 && Number(revealed, "caretLine") == 1,
                new { spans = Spans(revealed).Count, caretLine = Number(revealed, "caretLine") });

            // 그리기만 했다 — 파일 바이트는 그대로.
            var after = await File.ReadAllBytesAsync(path);
            Check("인라인 수식 — 저장 바이트는 그대로", after.AsSpan().SequenceEqual(Utf8(InlineMathDocument)), after.Length);

            // 이 문서는 창보다 길다 — 끝으로 내려가 다른 문서를 열면 맨 위가 보여야 한다. 전에는 굴린 자리가 그대로 남아 새 문서의
            // 가운데가 보였고(`setState`는 DOM의 scrollTop을 건드리지 않는다), 다음 장면의 앞머리 카드가 화면 밖이라 그려지지 않았다.
            window.Post(new { type = "smoke", action = "scrollEnd" });
            var scrolled = await DigestUntil(message => Number(message, "scrollTop") > 0, seconds: 10);
            Check("인라인 수식 — 수식이 많은 이 문서는 창보다 길다(다음 검사의 전제)", Number(scrolled, "scrollTop") > 0, Number(scrolled, "scrollTop"));
            await window.LoadFileAsync(Path.Combine(directory, "tables.md"));
            var reopened = await DigestUntil(message => Number(message, "scrollTop") == 0, seconds: 10);
            Check("문서를 열면 맨 위에서 — 전에 굴린 자리가 남지 않는다",
                Number(reopened, "scrollTop") == 0,
                new { before = Number(scrolled, "scrollTop"), after = Number(reopened, "scrollTop") });
        });

        // 6. 블록 그림 — 앞머리 · 표 · 다이어그램 · 수식 둘 · 그림, 할 일 상자를 누르면 파일의 글자 하나가 바뀐다
        await Scenario("블록", async () =>
        {
            var folder = Path.Combine(directory, "blocks");
            Directory.CreateDirectory(Path.Combine(folder, "그림"));
            await File.WriteAllBytesAsync(Path.Combine(folder, "그림", "dot.png"), CheckerPng);
            var path = Path.Combine(folder, "blocks.md");
            await File.WriteAllBytesAsync(path, Utf8(BlocksDocument));
            await window.LoadFileAsync(path);
            // 연 그대로 — 캐럿이 앞머리 다음 줄(5)이라 앞머리가 카드다. 전에는 캐럿이 맨 처음이라 원문(YAML)이 펼쳐진 채 열렸다.
            var fresh = await Digest();
            Check("앞머리 — 파일을 열면 카드로 보인다(캐럿은 앞머리 다음 줄)",
                Number(fresh, "caretLine") == 5 && Counts(Child(Child(fresh, "blocks"), "kinds")).GetValueOrDefault("frontmatter") == 1,
                new { caretLine = Number(fresh, "caretLine"), kinds = Child(Child(fresh, "blocks"), "kinds") });
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
            var expected = new Dictionary<string, int> { ["frontmatter"] = 1, ["table"] = 1, ["mermaid"] = 1, ["math"] = 2, ["image"] = 1 };
            var digest = await DigestUntil(message =>
            {
                var states = Counts(Child(Child(message, "blocks"), "states"));
                return states.GetValueOrDefault("ready") + states.GetValueOrDefault("error") >= 6;
            });
            var blocks = Child(digest, "blocks");
            var kinds = Counts(Child(blocks, "kinds"));
            var readyStates = Counts(Child(blocks, "states"));
            Check("블록 — 앞머리 · 표 · 다이어그램 · 수식 · 그림을 그린다",
                kinds.Count == expected.Count && expected.All(pair => kinds.GetValueOrDefault(pair.Key) == pair.Value)
                && readyStates.GetValueOrDefault("ready") == 6,
                blocks);
            Check("블록 — 할 일 상자 둘 · 알림 제목", Number(digest, "tasks") == 2, Number(digest, "tasks"));
            await Capture("blocks.png");
            window.Post(new { type = "smoke", action = "scrollEnd" });
            await Task.Delay(600);
            await Capture("blocks-end.png"); // 아래쪽 — 그림 · 할 일 상자 · 알림

            Drain();
            window.Post(new { type = "smoke", action = "toggleTask" });
            await WaitFor("state", message => Flag(message, "dirty"));
            await WaitFor("state", message => !Flag(message, "dirty"), seconds: 10); // 자동 저장(1.5초)
            var written = Encoding.UTF8.GetString(await File.ReadAllBytesAsync(path));
            Check("블록 — 할 일 상자를 누르면 [ ] → [x], 나머지는 그대로",
                written == BlocksDocument.Replace("- [ ] 첫 일", "- [x] 첫 일", StringComparison.Ordinal),
                written.Length);

            // 코드 복사 — 그림 블록 여섯 아래의 블록에서도 단추가 그 블록의 그려진 상자 안에(편집기가 화면에서 잰다 — 블록 위젯의 margin이
            // 높이 지도를 어긋나게 해 단추가 블록 위로 떴던 자리), 누르면 그 블록의 코드가 클립보드에.
            Clipboard.SetText("복사 전");
            window.Activate();
            window.Post(new { type = "smoke", action = "hoverCode", last = true });
            var below = await DigestUntil(message => Flag(Child(message, "codeCopy"), "shown"), seconds: 10);
            window.Post(new { type = "smoke", action = "codeCopyPress" });
            var hostCode = "const a = 1;\r\nconst b = 2;";
            string? hostClipboard = null;
            for (var tries = 0; tries < 30 && hostClipboard != hostCode; tries++)
            {
                await Task.Delay(100);
                hostClipboard = Clipboard.ContainsText() ? Clipboard.GetText() : null;
            }
            var hostPressed = Child(await Digest(), "codeCopy");
            Check("코드 복사 — 그림 블록 여섯 아래의 블록에서도 단추가 그 블록 안 오른쪽 위에, 누르면 그 블록의 코드가 클립보드에",
                Flag(Child(below, "codeCopy"), "inside") && hostClipboard == hostCode && Field(hostPressed, "via") == "host",
                new { below = Child(below, "codeCopy"), hostPressed, hostClipboard });
        });

        // 6½. 모양 — 제목 막대(메뉴 막대 대신)와 서식 막대. 창째 찍는다(`design.png` — 제목 막대까지).
        await Scenario("모양", async () =>
        {
            var path = Path.Combine(directory, "blocks", "blocks.md");
            var text = Encoding.UTF8.GetString(await File.ReadAllBytesAsync(path));
            var word = text.IndexOf("첫 일", StringComparison.Ordinal);
            window.Activate();
            window.Post(new { type = "smoke", action = "select", from = word, to = word + "첫 일".Length });
            var shown = await DigestUntil(message => Flag(Child(message, "formatBar"), "shown"), seconds: 10);
            var bar = Child(shown, "formatBar");
            var buttons = Child(bar, "buttons").ValueKind == JsonValueKind.Array
                ? Child(bar, "buttons").EnumerateArray().Select(item => item.GetString()).ToList() : [];
            Check("서식 막대 — 글을 고르면 위에 뜬다(제목 ▾ · 꾸밈 다섯 · 목록 · 인용 · 블록)",
                Flag(bar, "shown") && buttons.Contains("bold") && buttons.Contains("heading") && buttons.Contains("table"), bar);
            await Task.Delay(300);
            WindowFrame.Capture(window, Path.Combine(directory, "design.png"));

            Drain();
            window.Post(new { type = "smoke", action = "formatPress", command = "bold" });
            await WaitFor("state", message => Flag(message, "dirty"));
            await WaitFor("state", message => !Flag(message, "dirty"), seconds: 10); // 자동 저장
            var bolded = Encoding.UTF8.GetString(await File.ReadAllBytesAsync(path));
            await Task.Delay(300);
            var toast = Child(await Digest(), "toast");
            Check("서식 막대 — 굵게를 누르면 고른 글만 **로 감싸고 자동 저장한다(자동 저장은 알림을 띄우지 않는다)",
                bolded == text.Replace("첫 일", "**첫 일**", StringComparison.Ordinal) && !Flag(toast, "shown"), new { toast, length = bolded.Length });

            // 메뉴(…) — 메뉴 막대가 하던 것. Windows 11 모양의 메뉴(Fluent)로 뜨는지 찍는다.
            window.OpenMenu(byKeyboard: false);
            await Task.Delay(500);
            var menuOpen = window.MenuIsOpen;
            WindowFrame.Capture(window, Path.Combine(directory, "menu.png"));
            window.CloseMenu();
            Check("메뉴(…) — 제목 막대의 단추로 연다", menuOpen);

            // 제목 막대 — 빈 자리는 창 끌기(2), 단추는 누르기(1), 맨 위 끝은 크기 바꾸기(12).
            var bar2 = window.Chrome;
            Point Screen(FrameworkElement element, double x, double y) => element.PointToScreen(new Point(x, y));
            var empty = WindowFrame.HitTest(window, Screen(bar2, bar2.ActualWidth * 0.55, 20));
            var search = WindowFrame.HitTest(window, Screen(bar2.Search, bar2.Search.ActualWidth / 2, bar2.Search.ActualHeight / 2));
            var top = WindowFrame.HitTest(window, Screen(bar2, bar2.ActualWidth * 0.55, 2));
            Check("제목 막대 — 빈 자리는 창을 끌고, 단추는 누르고, 맨 위 끝은 크기를 바꾼다", empty == 2 && search == 1 && top == 12,
                new { empty, search, top });

            // 최대화 — 화면 밖으로 나간 테두리만큼 안으로. 닫기 단추가 작업 영역 안에 다 보인다.
            window.WindowState = WindowState.Maximized;
            await Task.Delay(800);
            var close = bar2.CloseButton;
            var corner = Screen(close, close.ActualWidth, 0);
            var area = WindowFrame.WorkArea(window);
            var draggable = WindowFrame.HitTest(window, Screen(bar2, bar2.ActualWidth * 0.55, TitleBar.BarHeight - 4));
            Check("제목 막대 — 최대화해도 창 단추가 화면 안에, 막대 아래쪽까지 창을 끈다",
                corner.X <= area.Right + 0.5 && corner.Y >= area.Top - 0.5 && draggable == 2,
                new { corner = $"{corner.X},{corner.Y}", area = area.ToString(System.Globalization.CultureInfo.InvariantCulture), draggable });
            window.WindowState = WindowState.Normal;
            await Task.Delay(500);

            // 제목 옆의 작은 표시 — UTF-8이 아닌 인코딩은 늘 보인다(전의 상태 줄 대신).
            await window.LoadFileAsync(Path.Combine(directory, "cp949.txt"));
            await Task.Delay(300);
            Check("제목 막대 — EUC-KR 문서는 '저장하면 UTF-8'을 제목 옆에", window.Chrome.Notes.Any(note => note.StartsWith("EUC-KR", StringComparison.Ordinal)),
                window.Chrome.Notes);
            // 다음 시나리오(설정의 다크 화면)가 블록 문서를 본다.
            await window.LoadFileAsync(path);
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
        });

        // 6¾. 메뉴 막대 — 기본은 숨김. 켜면 제목 막대 아래에 메뉴 여섯과 서식 단추, 단추는 편집기의 서식 명령, 왼쪽 Alt는 첫 메뉴. 끄면 숨는다.
        await Scenario("메뉴 막대", async () =>
        {
            var path = Path.Combine(directory, "blocks", "blocks.md");
            var bar = window.Bar;
            Check("메뉴 막대 — 기본은 숨김(지금처럼 제목 막대의 …만)", !bar.IsShown && !MainWindow.Store.FlagOr("showsMenuBar", false),
                new { shown = bar.IsShown });

            Drain();
            window.Run("toggleMenuBar");
            await WaitFor("settings", message => Flag(Child(message, "settings"), "showsMenuBar"));
            await Task.Delay(400);
            var names = bar.MenuNames;
            var tools = bar.ToolCommands;
            Point Screen(FrameworkElement element, double x, double y) => element.PointToScreen(new Point(x, y));
            var menuHit = WindowFrame.HitTest(window, Screen(bar, 30, MenuBar.BarHeight / 2));
            var titleStill = WindowFrame.HitTest(window, Screen(window.Chrome, window.Chrome.ActualWidth * 0.55, 20));
            // 메뉴 이름이 다 보이는가 — 메뉴 항목 · 글자 칸이 바라는 높이만큼 자리를 받았고 막대 안에 든다. 처음엔 47px 메뉴를 38px 막대에
            // 넣어 글자의 위가 잘렸다(그림으로 봄 — 그때의 확인은 이것을 보지 않아 통과했다).
            var clipped = bar.ClippedMenuNames();
            Check("메뉴 막대 — 켜면 제목 막대 아래에 메뉴 여섯 · 서식 단추(이름이 잘리지 않게), 막대는 누르는 자리(창을 끌지 않는다)",
                bar.IsShown && names.SequenceEqual(["파일", "편집", "서식", "보기", "도구", "도움말"]) && clipped.Count == 0
                && tools.Contains("bold") && tools.Contains("heading") && tools.Contains("table") && menuHit == 1 && titleStill == 2,
                new { names, clipped, tools, menuHit, titleStill });

            // 서식 단추 — 고른 글을 굵게(편집기의 서식 명령), 자동 저장.
            var text = Encoding.UTF8.GetString(await File.ReadAllBytesAsync(path));
            var word = text.IndexOf("끝낸 일", StringComparison.Ordinal);
            window.Post(new { type = "smoke", action = "select", from = word, to = word + "끝낸 일".Length });
            await Task.Delay(300);
            Drain();
            bar.Press("bold");
            await WaitFor("state", message => Flag(message, "dirty"));
            await WaitFor("state", message => !Flag(message, "dirty"), seconds: 10);
            var bolded = Encoding.UTF8.GetString(await File.ReadAllBytesAsync(path));
            Check("메뉴 막대 — 굵게 단추가 고른 글만 **로 감싼다",
                bolded == text.Replace("끝낸 일", "**끝낸 일**", StringComparison.Ordinal), bolded.Length);

            // 키보드 — 왼쪽 Alt를 혼자 눌렀다 떼면 첫 메뉴(파일), Alt+V는 보기. 편집기가 받아 껍데기에 알린다.
            window.Activate();
            window.Post(new { type = "smoke", action = "altKey" });
            for (var tries = 0; tries < 20 && bar.OpenMenuName is null; tries++) await Task.Delay(100);
            var byAlt = bar.OpenMenuName;
            await Task.Delay(300);
            WindowFrame.Capture(window, Path.Combine(directory, "menubar.png"));
            bar.CloseMenus();
            await Task.Delay(300);
            window.Post(new { type = "smoke", action = "altKey", code = "KeyV" });
            for (var tries = 0; tries < 20 && bar.OpenMenuName is null; tries++) await Task.Delay(100);
            var byAltV = bar.OpenMenuName;
            bar.CloseMenus();
            Check("메뉴 막대 — 왼쪽 Alt는 파일, Alt+V는 보기를 연다", byAlt == "파일" && byAltV == "보기", new { byAlt, byAltV });

            Drain();
            window.Run("toggleMenuBar");
            await WaitFor("settings", message => !Flag(Child(message, "settings"), "showsMenuBar"));
            await Task.Delay(300);
            var saved = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(MainWindow.Store.Folder, "settings.json"))).RootElement;
            Check("메뉴 막대 — 끄면 숨고, settings.json에 꺼짐으로 남는다",
                !bar.IsShown && saved.TryGetProperty("showsMenuBar", out var value) && value.ValueKind == JsonValueKind.False,
                saved.GetRawText());
            // 다음 시나리오가 블록 문서를 본다 — 캐럿은 끝(블록 밖).
            window.Post(new { type = "smoke", action = "caret", at = 1_000_000 });
        });

        // 7. 명령 팔레트 · 빠른 열기
        await Scenario("고르기", async () =>
        {
            window.Run("commandPalette");
            window.Post(new { type = "smoke", action = "pickerType", query = "githb" });
            var palette = Child(await Digest(), "picker");
            var shown = Child(palette, "shown").ValueKind == JsonValueKind.Array
                ? Child(palette, "shown").EnumerateArray().Select(item => item.GetString()).ToList() : [];
            await Capture("palette.png");
            window.Post(new { type = "smoke", action = "pickerClose" });
            Check("명령 팔레트 — 띄엄띄엄 친 `githb`가 보기 ▸ 테마 ▸ GitHub를 찾는다", Flag(palette, "open") && shown.FirstOrDefault() == "GitHub", palette);

            window.Run("quickOpen");
            var loaded = await DigestUntil(message => Number(Child(message, "picker"), "items") > 0, seconds: 15);
            window.Post(new { type = "smoke", action = "pickerType", query = "showcase" });
            var quick = Child(await Digest(), "picker");
            var first = Child(quick, "shown").ValueKind == JsonValueKind.Array
                ? Child(quick, "shown").EnumerateArray().Select(item => item.GetString()).FirstOrDefault() : null;
            await Capture("quickopen.png");
            window.Post(new { type = "smoke", action = "pickerClose" });
            Check("빠른 열기 — 최근 문서에서 showcase.md를 찾는다",
                Number(Child(loaded, "picker"), "items") >= 5 && first == "showcase.md", new { items = Number(Child(loaded, "picker"), "items"), quick });
        });

        // 8. 한 번만 켜기 · madi:// — 두 번째로 켠 마디(같은 exe)가 넘기고, 켜진 마디(이 확인 실행)가 연다.
        await Scenario("링크", async () =>
        {
            var folder = Path.Combine(directory, "links");
            Directory.CreateDirectory(folder);
            var linked = Path.Combine(folder, "linked.md");
            await File.WriteAllBytesAsync(linked, Utf8("# 링크\n\n- 하나\n- 둘\n"));
            var prompts = new List<string>();
            MainWindow.Observer = (from, message) =>
            {
                if (from != window) others.Writer.TryWrite((from, message));
            };
            MainWindow.ConfirmAppendOverride = (_, text) =>
            {
                prompts.Add(text);
                return true;
            };
            try
            {
                var code = await Second(linked);
                var target = await Until(() => MainWindow.FindWindow(linked) is { State.Path: not null } found ? found : null, 20);
                Check("한 번만 켜기 — 두 번째 마디는 넘기고 끝나고(0), 켜진 마디가 새 창에 연다", code == 0 && target is not null, code);
                if (target is null) return;

                DrainOthers();
                await Second(Link("open", ("path", linked), ("line", "3")));
                target.Post(new { type = "smoke", action = "digest" });
                var atLine = await WaitForOther(target, "digest");
                // 이미 연 창이라 바로 간다 — 한 번 더 재어 늦게 온 것도 본다.
                if (Number(atLine, "caretLine") != 3)
                {
                    await Task.Delay(500);
                    target.Post(new { type = "smoke", action = "digest" });
                    atLine = await WaitForOther(target, "digest");
                }
                Check("madi://open — 열린 창으로 가서 3번째 줄", Number(atLine, "caretLine") == 3, Number(atLine, "caretLine"));

                DrainOthers();
                await Second(Link("append", ("path", linked), ("text", "- 셋")));
                await WaitForOther(target, "state", message => !Flag(message, "dirty") && prompts.Count == 1, seconds: 15);
                await Task.Delay(300);
                var appended = Encoding.UTF8.GetString(await File.ReadAllBytesAsync(linked));
                Check("madi://append — 묻고(한 번), 목록 끝에 빈 줄 없이 잇고, 자동 저장",
                    prompts.Count == 1 && appended == "# 링크\n\n- 하나\n- 둘\n- 셋\n", new { prompts, appended });

                DrainOthers();
                var before = MainWindow.OpenWindows.ToList();
                await Second(Link("new", ("title", "회의"), ("text", "안건 #1 + 100%")));
                var composed = await Until(() => MainWindow.OpenWindows.Except(before).FirstOrDefault(), 20);
                JsonElement draft = default;
                if (composed is not null)
                {
                    await WaitForOther(composed, "state", message => Flag(message, "dirty"), seconds: 20);
                    composed.Post(new { type = "smoke", action = "digest" });
                    draft = await WaitForOther(composed, "digest");
                }
                Check("madi://new — 제목과 글로 새 창(고친 상태, `#` · `+` · `%`는 글 그대로)",
                    Field(draft, "text") == "# 회의\n\n안건 #1 + 100%", Field(draft, "text"));

                var created = Path.Combine(folder, "created.md");
                await Second(Link("new", ("path", created), ("text", "새 글")));
                var createdWindow = await Until(() => MainWindow.FindWindow(created), 20);
                Check("madi://new?path — 새 파일을 만들어 연다(줄바꿈으로 맺음)",
                    createdWindow is not null && File.Exists(created) && await File.ReadAllTextAsync(created) == "새 글\n");
                var exists = await Second(Link("new", ("path", created), ("text", "덮어쓰기")));
                await Task.Delay(800);
                Check("madi://new?path — 있는 파일은 덮지 않는다",
                    await File.ReadAllTextAsync(created) == "새 글\n" && MainWindow.SmokeNotes.Any(note => note.Contains("덮어쓰지 않습니다")), exists);

                var notesBefore = MainWindow.SmokeNotes.Count;
                await Second(Link("open", ("path", @"\\madi-smoke-host\share\a.md")));
                await Task.Delay(800);
                var refused = MainWindow.SmokeNotes.Skip(notesBefore).ToList();
                Check("madi:// — 네트워크 경로는 열지 않는다(자격 증명이 나가지 않게)",
                    refused.Any(note => note.Contains("네트워크 경로")), refused);
            }
            finally
            {
                MainWindow.Observer = null;
                MainWindow.ConfirmAppendOverride = null;
                foreach (var extra in MainWindow.OpenWindows.Where(other => other != window).ToList()) extra.Close();
            }
        });

        // 8½. 창 크기 — 가장자리 여덟 곳(위 · 아래 · 왼쪽 · 오른쪽 · 네 모서리)에서 크기를 바꾼다. 편집기(WebView2)는 따로 된 창이라 그 위의
        //     점은 Windows가 껍데기가 아니라 편집기 창에 묻는다 — 껍데기 창에 바로 묻던 제목 막대 확인은 그것을 보지 못해, 위 끝만 되고 왼쪽 ·
        //     오른쪽 · 아래 · 모서리는 안 되는 것을 놓쳤다(사용자 — "위아래 늘리고 줄이고 되는데 가로세로 늘리는게 안된다"). 그래서 Windows처럼
        //     묻고(그 점의 맨 위 창에 WM_NCHITTEST), 진짜 마우스로 오른쪽 아래 모서리를 끌어 본다.
        await Scenario("창 크기", async () =>
        {
            window.WindowState = WindowState.Normal;
            window.Activate();
            await Task.Delay(500);
            var scale = System.Windows.Media.VisualTreeHelper.GetDpi(window).DpiScaleX;
            var bounds = WindowFrame.Bounds(window);
            const double inside = 2;
            var left = bounds.Left + inside;
            var right = bounds.Right - 1 - inside;
            var top = bounds.Top + inside;
            var bottom = bounds.Bottom - 1 - inside;
            var middleX = Math.Round(bounds.Left + bounds.Width / 2);
            var middleY = Math.Round(bounds.Top + bounds.Height / 2);
            var close = window.Chrome.CloseButton;
            var closeCenter = close.PointToScreen(new Point(close.ActualWidth / 2, close.ActualHeight / 2));
            // HTLEFT 10 · HTRIGHT 11 · HTTOP 12 · HTTOPLEFT 13 · HTTOPRIGHT 14 · HTBOTTOM 15 · HTBOTTOMLEFT 16 · HTBOTTOMRIGHT 17, 글 영역 1
            var spots = new (string Name, Point At, int Expected)[]
            {
                ("왼쪽", new Point(left, middleY), 10),
                ("오른쪽", new Point(right, middleY), 11),
                ("아래", new Point(middleX, bottom), 15),
                ("위 — 닫기 단추 위", new Point(closeCenter.X, top), 12),
                ("왼쪽 위", new Point(left, top), 13),
                ("오른쪽 위 — 닫기 단추 모서리", new Point(right, top), 14),
                ("왼쪽 아래", new Point(left, bottom), 16),
                ("오른쪽 아래", new Point(right, bottom), 17),
                ("오른쪽 — 제목 막대 높이(닫기 단추 옆)", new Point(right, closeCenter.Y), 11),
                ("편집기 — 왼쪽 끝에서 조금 안", new Point(bounds.Left + Math.Ceiling(14 * scale), middleY), 1),
                ("닫기 단추 가운데", closeCenter, 1),
            };
            var answers = spots.Select(spot =>
            {
                var (code, shell, owner) = WindowFrame.SystemHitTest(window, spot.At);
                return new { spot.Name, at = $"{spot.At.X},{spot.At.Y}", code, spot.Expected, shell, owner };
            }).ToList();
            // 조금 안쪽은 편집기 창이 받는다(껍데기의 빈 띠가 아니라 — 띠가 너무 넓으면 편집기 끝을 누를 수 없다).
            Check("창 크기 — 가장자리 여덟 곳은 크기 바꾸기(편집기 위도), 조금 안쪽은 편집기, 닫기 단추는 누르기",
                answers.All(answer => answer.code == answer.Expected) && answers.Single(answer => answer.Name.StartsWith("편집기")).shell == false,
                answers);

            // 진짜 마우스 — 오른쪽 아래 모서리를 왼쪽 위로 끈다. 가로 · 세로가 함께 줄고 창의 왼쪽 위는 그대로.
            var (width, height) = (window.ActualWidth, window.ActualHeight);
            var from = new Point(right, bottom);
            await Task.Run(() => WindowFrame.Drag(from, new Point(from.X - 80, from.Y - 60)));
            await Task.Delay(500);
            var dragged = WindowFrame.Bounds(window);
            Check("창 크기 — 진짜 마우스로 오른쪽 아래 모서리를 끌면 가로 · 세로가 함께 바뀐다",
                Math.Abs(bounds.Width - dragged.Width - 80) <= 3 && Math.Abs(bounds.Height - dragged.Height - 60) <= 3
                && dragged.Left == bounds.Left && dragged.Top == bounds.Top,
                new { before = Box(bounds), after = Box(dragged) });
            window.Width = width;
            window.Height = height;
            await Task.Delay(300);

            // 최대화 — 띠를 거두고 편집기는 화면 끝까지. 화면 맨 위 줄의 닫기 단추는 누르기(띠가 남으면 창 끌기다).
            window.WindowState = WindowState.Maximized;
            await Task.Delay(800);
            var area = WindowFrame.WorkArea(window);
            var closeX = close.PointToScreen(new Point(close.ActualWidth / 2, 0)).X;
            var closeAtTop = WindowFrame.SystemHitTest(window, new Point(closeX, area.Top));
            var editorAtEdge = WindowFrame.SystemHitTest(window, new Point(area.Left, Math.Round(area.Top + area.Height / 2)));
            window.WindowState = WindowState.Normal;
            await Task.Delay(500);
            Check("창 크기 — 최대화하면 띠가 없다: 화면 맨 위 줄의 닫기 단추는 누르기, 편집기는 화면 왼쪽 끝까지",
                closeAtTop.Code == 1 && editorAtEdge.Code == 1 && !editorAtEdge.Shell,
                // 튜플은 JSON에 이름이 남지 않는다 — 풀어서 적는다.
                new
                {
                    closeAtTop = new { closeAtTop.Code, closeAtTop.Shell, closeAtTop.Class },
                    editorAtEdge = new { editorAtEdge.Code, editorAtEdge.Shell, editorAtEdge.Class },
                });
        });

        // 9. 설정 — 테마 · 다크 · 글자 크기. 편집기가 정한 값을 껍데기가 저장한다. 마지막 화면(CI가 창째 한 장 더 찍는다).
        await Scenario("설정", async () =>
        {
            Drain();
            window.Run("setTheme", "github");
            window.Run("setAppearance", "dark");
            window.Run("textBigger");
            await WaitFor("settings", message =>
            {
                var value = Child(message, "settings");
                return Field(value, "appearance") == "dark" && Number(value, "bodySize") == 16;
            });
            await Task.Delay(500);
            var digest = await Digest();
            var colors = Child(digest, "colors");
            Check("설정 — GitHub 다크 · 16px이 편집기에 쓰인다",
                Field(colors, "background") == "rgb(13, 17, 23)" && Field(colors, "scheme") == "dark" && Field(digest, "fontSize") == "16px",
                new { colors, fontSize = Field(digest, "fontSize") });
            var saved = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(MainWindow.Store.Folder, "settings.json"))).RootElement;
            Check("설정 — settings.json에 남는다",
                Field(saved, "theme") == "github" && Field(saved, "appearance") == "dark" && Number(saved, "bodySize") == 16,
                saved.GetRawText());
            await DigestUntil(message => Counts(Child(Child(message, "blocks"), "states")).GetValueOrDefault("ready") >= 6, seconds: 20);
            await Capture("blocks-dark.png");
            var titleColor = ChromeColors.Hex(window.Chrome.Colors.Background);
            Check("설정 — 제목 막대도 GitHub 다크(편집기와 같은 바탕)", titleColor == "#0D1117", titleColor);
            window.Activate();
            await Task.Delay(300);
            WindowFrame.Capture(window, Path.Combine(directory, "design-dark.png"));
        });

        // 10. 업데이트 — 받아 둔 것을 끌 때 깐다. 받기는 지나가지 않는다(github.com 밖으로 나가는 길을 확인 실행용으로 열지
        // 않는다 — 허용 목록은 실제 앱과 똑같다). 설치 프로그램을 돌리는 자리만 갈아 끼워(`Updates.LaunchOverride`) 어떤
        // 명령이 나가는지 본다. CI(.github/workflows/windows.yml)가 아래 `installArguments`를 그대로 써서 정말 깔아 본다.
        await Scenario("업데이트", async () =>
        {
            var updates = Path.Combine(directory, "updates");
            Directory.CreateDirectory(updates);
            var installer = Path.Combine(updates, ReleaseFeed.InstallerName("v9.9.9"));
            await File.WriteAllBytesAsync(installer, Utf8("설치 파일인 척하는 바이트\n"));
            var old = Path.Combine(updates, ReleaseFeed.InstallerName("v9.9.8"));
            await File.WriteAllBytesAsync(old, Utf8("지난번에 받다 만 것\n"));
            var version = ReleaseVersion.Parse("9.9.9")!;

            // 받기가 지나갈 수 있는 곳은 확인 실행에서도 그대로다 — 가짜 피드로 가는 길을 열지 않았다.
            Check("업데이트 — 받기는 github.com과 GitHub가 넘기는 두 곳만 지난다(확인 실행도 같다)",
                UpdateDownload.IsAllowedHop(new Uri("https://github.com/ddiiwoong/madi/releases/download/v9.9.9/x.exe"))
                && UpdateDownload.IsAllowedHop(new Uri("https://release-assets.githubusercontent.com/x"))
                && !UpdateDownload.IsAllowedHop(new Uri("https://evil.example/x.exe"))
                && !UpdateDownload.IsAllowedHop(new Uri("http://github.com/x.exe")),
                UpdateDownload.AllowedHosts);

            ProcessStartInfo? launched = null;
            Updates.LaunchOverride = info =>
            {
                launched = info;
                return true;
            };
            try
            {
                // (가) 저절로 받아 둔 것 — 끌 때 조용히 깔고 다시 켜지 않는다.
                MainWindow.Store.SetHostText("installedUpdate", null);
                Updates.SetPendingForTesting(new PreparedUpdate(version, "v9.9.9", installer));
                Updates.InstallOnExit();
                var quiet = launched;
                Check("업데이트 — 끌 때 받아 둔 설치 파일을 조용히 돌린다(다시 켜지 않는다)",
                    quiet?.FileName == installer
                    && quiet.ArgumentList.SequenceEqual(UpdateInstall.Arguments(UpdateInstall.LogPath(updates), relaunch: false))
                    && MainWindow.Store.HostText("installedUpdate") == "9.9.9"
                    && Updates.Pending is null,
                    new { quiet?.FileName, arguments = quiet?.ArgumentList, notice = MainWindow.Store.HostText("installedUpdate") });

                // (나) '지금 설치'를 누른 지 5분 안 — 설치가 끝나면 마디를 다시 켠다. 그때는 알릴 것을 적지 않는다(켜진 판이 보인다).
                MainWindow.Store.SetHostText("installedUpdate", null);
                launched = null;
                Updates.SetPendingForTesting(new PreparedUpdate(version, "v9.9.9", installer) { RequestedAt = DateTimeOffset.UtcNow });
                Updates.InstallOnExit();
                var now = launched;
                Check("업데이트 — '지금 설치'는 /relaunch=1을 붙인다(Madi.iss의 [Run]이 이때만 켠다)",
                    now?.ArgumentList.Contains(UpdateInstall.RelaunchParameter) == true
                    && now.ArgumentList.SequenceEqual(UpdateInstall.Arguments(UpdateInstall.LogPath(updates), relaunch: true))
                    && MainWindow.Store.HostText("installedUpdate") is null,
                    new { arguments = now?.ArgumentList, notice = MainWindow.Store.HostText("installedUpdate") });

                // (다) 받아 둔 것이 없으면 아무것도 돌리지 않는다.
                launched = null;
                Updates.InstallOnExit();
                Check("업데이트 — 받아 둔 것이 없으면 아무것도 돌리지 않는다", launched is null, launched?.FileName);
            }
            finally
            {
                Updates.LaunchOverride = null;
                Updates.SetPendingForTesting(null);
                MainWindow.Store.SetHostText("installedUpdate", null);
            }

            // (라) 켤 때 비운다 — 체크섬을 다시 견줄 수 없는 파일은 돌리지 않는다. 기록은 남긴다.
            await File.WriteAllTextAsync(UpdateInstall.LogPath(updates), "기록\n");
            UpdateInstall.Sweep(updates);
            Check("업데이트 — 켤 때 받아 둔 폴더를 비운다(기록만 남는다)",
                Directory.GetFiles(updates).Select(path => Path.GetFileName(path)!).SequenceEqual(new[] { "install.log" }),
                Directory.GetFiles(updates).Select(path => Path.GetFileName(path)!));

            // CI가 쓴다 — 앱이 쓰는 그 인수 그대로 설치 파일을 돌려 본다(/LOG=은 CI가 제 자리로 바꾼다).
            installArguments = UpdateInstall.Arguments(UpdateInstall.LogPath(updates), relaunch: false);
            installArgumentsRelaunch = UpdateInstall.Arguments(UpdateInstall.LogPath(updates), relaunch: true);
        });

        // 10½. 번역 — **진짜 릴리스에서 앱의 받기 길로 모델을 받아** 이 PC 안에서 옮긴다(Bergamot wasm, `editor/translate.ts`).
        //      가짜 번역기로 가릴 수 없는 것을 여기서 가린다: 받기 길이 실제로 통하는가, 받아 둔 폴더를 편집기가 읽을 수 있는가
        //      (`WebResourceRequested` 길이 정말 걸리는가 — 이 Mac에는 WebView2가 없어 CI만 잴 수 있다), wasm이 WebView2에서
        //      도는가, 그리고 옮긴 글이 **마크업을 그대로 지키는가**.
        await Scenario("번역", async () =>
        {
            var source = string.Join("\n", [
                "# 마디",
                "",
                "**굵게**와 `인라인 코드`, [문서 링크](https://example.com/guide)가 든 문단입니다.",
                "",
                "- 목록 항목 하나",
                "- 목록 항목 둘",
                "",
                "| 이름 | 뜻 |",
                "| --- | --- |",
                "| 마디 | 토막이나 이음매 |",
                "",
                "```swift",
                "let code = \"번역되지 않는다\"",
                "```",
                "",
                "수식 $x^2 + y^2$ 도 그대로 남습니다.",
                "",
            ]);
            var path = Path.Combine(directory, "translate.md");
            await File.WriteAllBytesAsync(path, Utf8(source));
            await window.LoadFileAsync(path);

            // 아직 받은 모델이 없다 — 명령은 있고, 누르면 받을지 묻는다(확인 실행에서는 묻지 않고 받는다).
            var before = await Digest();
            var readyBefore = Strings(Child(before, "translation"), "ready");
            Check("번역 — 모델을 받기 전에는 받아 둔 방향이 없다", readyBefore.Count == 0, readyBefore);

            // 1) 문서 전체 — 새 창으로. 받기(약 66MB)와 wasm 싣기와 번역이 모두 이 한 번에 든다.
            //
            // **원문 창을 최대화해 둔다** — 사용자가 "번역완료하면 새창에 있다고 하는데 안보이는데?"라고 한 자리다
            // (2026-12-06). 최대화한 창은 화면을 다 덮으므로, 새 창이 앞에 오지 않으면 그 뒤에 숨는다.
            window.WindowState = WindowState.Maximized;
            window.Activate();
            await Task.Delay(500);
            var windowsBefore = MainWindow.OpenWindows.ToList();
            var started = Stopwatch.StartNew();
            MainWindow.Observer = (from, message) =>
            {
                if (from != window) others.Writer.TryWrite((from, message));
            };
            MainWindow? translated = null;
            JsonElement result = default;
            var notesBefore = MainWindow.SmokeNotes.Count;
            try
            {
                DrainOthers();
                window.Run("translate");
                // 새 창을 기다리되, **알림이 뜨면 바로 멈춘다** — 번역이 실패했으면 그 까닭이 알림에 있고, 그것 없이
                // 10분을 기다리면 무엇이 잘못됐는지 어디에도 남지 않는다.
                var deadline = DateTime.UtcNow.AddMinutes(10);
                while (DateTime.UtcNow < deadline)
                {
                    translated = MainWindow.OpenWindows.Except(windowsBefore).FirstOrDefault();
                    if (translated is not null || MainWindow.SmokeNotes.Count > notesBefore) break;
                    await Task.Delay(300);
                }
                if (translated is not null)
                {
                    await WaitForOther(translated, "state", message => Flag(message, "dirty"), seconds: 120);
                    translated.Post(new { type = "smoke", action = "digest" });
                    result = await WaitForOther(translated, "digest", seconds: 60);
                }
            }
            finally
            {
                MainWindow.Observer = null;
            }
            var elapsed = started.Elapsed;
            if (translated is null)
            {
                Check("번역 — 문서 전체를 옮겨 새 창으로", false, new
                {
                    seconds = Math.Round(elapsed.TotalSeconds, 1),
                    notes = MainWindow.SmokeNotes.Skip(notesBefore).ToList(),
                    // 모델 길로 무엇을 주었는가 — 비어 있으면 가로채기가 걸리지 않았다는 뜻이다.
                    route = MainWindow.ReadTranslationRouteLog(),
                });
                return;
            }
            var text = translated is null ? "" : Field(result, "text") ?? "";
            notes.Add($"번역 ko→en: 받기+싣기+번역 {elapsed.TotalSeconds:F1}초, 원문 {source.Length}자 → {text.Length}자");

            // 모델이 그 자리에 있고, 앱에 적어 둔 크기와 같다.
            var koen = TranslationModels.For("ko", "en");
            var fetched = koen is not null && TranslationModels.IsReady(koen);
            var route = MainWindow.ReadTranslationRouteLog();
            Check("번역 — 진짜 릴리스에서 받은 모델이 적어 둔 크기 · 해시로 그 폴더에 있다", fetched,
                new { folder = koen is null ? null : TranslationModels.FolderFor(koen), ready = fetched });
            // 일꾼이 그 폴더를 **우리가 준 길로** 읽었다 — 비어 있으면 가로채기가 걸리지 않은 것이다.
            Check("번역 — 편집기는 껍데기가 준 길로만 모델을 읽는다",
                route.Count >= 3 && route.All(line => line.EndsWith("200", StringComparison.Ordinal)), route);

            // 마크업이 그대로다 — 번역기가 자리표를 잃었으면 여기서 빨개진다(링크 글이 사라지고 조각이 문장 끝에 붙는다).
            var links = Regex.Matches(text, @"\[[^\]]+\]\(https://example\.com/guide\)").Count;
            var bold = Regex.Matches(text, @"\*\*[^*]+\*\*").Count;
            var code = Regex.Matches(text, "`[^`]+`").Count;
            var leftovers = Regex.Matches(text, @"\{\{\d+\}\}|⟦\d+⟧|§\d+§").Count;
            Check("번역 — 링크 · 굵게 · 인라인 코드 · 수식이 그대로, 자리표는 하나도 남지 않는다",
                links == 1 && bold == 1 && code >= 1 && leftovers == 0 && text.Contains("$x^2 + y^2$"),
                new { links, bold, code, leftovers, math = text.Contains("$x^2 + y^2$") });
            // 건드리지 않는 것 — 코드 블록 안의 글과 표 구분선은 원문 그대로다.
            Check("번역 — 코드 블록과 표 구분선은 번역기를 거치지 않는다",
                text.Contains("let code = \"번역되지 않는다\"") && text.Contains("| --- | --- |"),
                new { codeBlock = text.Contains("let code = \"번역되지 않는다\""), delimiter = text.Contains("| --- | --- |") });
            // 표의 칸 수가 그대로다 — 자리표가 옮겨지면 칸이 늘거나 줄어든다.
            var rows = text.Split('\n').Where(line => line.StartsWith("| ", StringComparison.Ordinal)).ToList();
            Check("번역 — 표의 칸 수가 그대로다", rows.Count == 3 && rows.All(row => row.Count(ch => ch == '|') == 3),
                rows.Select(row => row.Count(ch => ch == '|')));
            // 실제로 영어가 됐다 — 같은 글이 그대로 돌아온 것을 '번역했다'로 읽지 않는다.
            var latin = text.Count(char.IsAsciiLetter);
            Check("번역 — 글이 실제로 영어가 됐다", latin > 120 && text != source, new { latin, same = text == source });
            // 문서 전체 번역은 0.1.9부터 **원문 창 옆의 새 창**으로 연다(나란히 보기) — 창 자리와 잇기는 다음 장면이 잰다.
            Check("번역 — 번역본은 원본을 덮지 않고 원문 창 옆의 새 창으로 열린다(이름은 foo.en.md)",
                translated is not null && Field(result, "text") != source && File.ReadAllText(path) == source,
                new { opened = translated is not null, name = translated?.State.Name });
            if (translated is not null)
            {
                // 번역본 창이 **사람 눈에** 떴는가 — 최대화한 원문 창 뒤에 숨지 않았는가(사용자가 말한 그 자리).
                await Task.Delay(700);
                notes.Add($"번역 — 새 창(원문 최대화): {Measure(window, translated)}");
                WindowFrame.CaptureScreen(Path.Combine(directory, "translated-front.png"));
                await Capture("translated.png");
                translated.Close();
            }
            await Task.Delay(500);
            window.WindowState = WindowState.Normal;
            window.Activate();
            await Task.Delay(300);

            // 2) 고른 글 — 그 자리를 바꾸고, 실행 취소 한 번으로 돌아온다. 방향은 글에서 짐작한다(영어 → 한국어).
            var englishPath = Path.Combine(directory, "translate-en.md");
            const string english = "Madi is a native Markdown editor. You edit the rendered document itself.\n";
            await File.WriteAllBytesAsync(englishPath, Utf8(english));
            await window.LoadFileAsync(englishPath);
            Drain();
            window.Post(new { type = "smoke", action = "select", from = 0, to = english.TrimEnd('\n').Length });
            var selected = Stopwatch.StartNew();
            var notesBeforeInPlace = MainWindow.SmokeNotes.Count;
            window.Run("translate");
            // **한글이 들어왔는지**로 기다린다. 전에는 "digest의 글이 원문과 다르면 끝난 것"으로 보았는데, digest의 `text`는
            // 파일 그대로여서 끝의 줄바꿈이 붙어 있다 — 첫 digest에서 바로 "다르다"가 되어 번역을 기다리지 않고 지나갔다
            // (그래서 0.0초가 적혔고 `replaced`가 영어 그대로였다). 무엇이 와야 하는지로 기다리면 그 꼴의 실수가 막힌다.
            var untilInPlace = DateTime.UtcNow.AddMinutes(10);
            JsonElement inPlace = default;
            while (DateTime.UtcNow < untilInPlace)
            {
                inPlace = await Digest();
                if (Hangul(Field(inPlace, "text") ?? "") > 10) break;
                if (MainWindow.SmokeNotes.Count > notesBeforeInPlace) break;
                await Task.Delay(500);
            }
            notes.Add($"번역 en→ko: 받기+싣기+번역 {selected.Elapsed.TotalSeconds:F1}초");
            var replaced = Field(inPlace, "text") ?? "";
            if (MainWindow.SmokeNotes.Count > notesBeforeInPlace)
            {
                Check("번역 — 고른 글은 그 자리가 한국어로 바뀐다", false, new
                {
                    notes = MainWindow.SmokeNotes.Skip(notesBeforeInPlace).ToList(),
                    route = MainWindow.ReadTranslationRouteLog(),
                });
                return;
            }
            var hangul = Hangul(replaced);
            // 고른 자리만 바뀌었다 — 끝의 줄바꿈은 고르지 않았으므로 그대로 남고, 영어 원문은 한 글자도 남지 않는다.
            Check("번역 — 고른 글은 그 자리가 한국어로 바뀐다",
                hangul > 10 && replaced.EndsWith('\n') && !replaced.Contains("You edit the rendered", StringComparison.Ordinal),
                new { hangul, replaced });

            // 실행 취소 한 번 — 기대값은 digest의 꼴, 곧 **파일 그대로**(끝 줄바꿈 포함)다.
            window.Run("undo");
            var undone = await DigestUntil(message => Field(message, "text") == english, seconds: 30);
            Check("번역 — 실행 취소 한 번으로 원문이 돌아온다", Field(undone, "text") == english, Field(undone, "text"));

            var after = await Digest();
            var readyAfter = Strings(Child(after, "translation"), "ready");
            Check("번역 — 받은 뒤에는 두 방향 모두 바로 번역할 수 있다",
                readyAfter.Contains("ko-en") && readyAfter.Contains("en-ko"), readyAfter);
            Check("번역 — 끝나면 진행 창이 사라진다", !Flag(Child(after, "translation"), "shown"), Child(after, "translation"));
        });


        // 10¾. 원문·번역 나란히 보기 — 번역본을 **원문 창 옆의 새 창 · 새 파일**로(`도구 ▸ 원문·번역 나란히 보기`, Ctrl+Alt+T).
        //      번역 장면이 모델을 이미 받아 두었으므로 여기서는 창과 잇기만 잰다: 두 창이 한 모니터의 왼쪽 · 오른쪽 절반에
        //      겹치지 않고 있는가, 한쪽을 굴리면 다른 쪽이 **맞는 블록으로** 따라오는가, 원문을 고치면 띠가 뜨고 다시 번역이
        //      되는가, 끄면 원문 창이 원래 자리로 오는가. 화면 전체를 한 장 찍는다 — 창 하나가 아니라 **둘이 옆에 붙은 모습**이
        //      이 기능의 증거다.
        await Scenario("나란히 보기", async () =>
        {
            // 블록이 여럿이고 창보다 긴 문서 — 굴려서 따라오는지를 보려면 굴릴 자리가 있어야 한다.
            var source = "# 나란히 보기\n\n" + string.Concat(Enumerable.Range(1, 12).Select(number => string.Join("\n", [
                $"## 절 {number}",
                "",
                $"{number}번째 절입니다. **굵게**와 `인라인 코드`가 든 문단이고, 번역해도 블록 구조는 그대로입니다.",
                "",
                $"- 항목 {number}-가",
                $"- 항목 {number}-나",
                "",
                "",
            ])));
            var path = Path.Combine(directory, "sidebyside.md");
            await File.WriteAllBytesAsync(path, Utf8(source));
            await window.LoadFileAsync(path);
            window.WindowState = WindowState.Normal;
            // 되돌리기가 **정말** 되돌리는지 보려면 원래 크기가 절반 자리와도, 창의 가장 작은 폭과도 달라야 한다.
            // 전에는 이 창의 폭이 마침 가장 작은 폭(520)이었다 — 되돌릴 때 그 값을 돌려받는 것만으로 '원래 크기'가 되어
            // 검사가 우연히 초록이었다(CI 47655231990의 before · restored가 둘 다 520x720).
            window.Width = 700;
            window.Height = 600;
            window.Activate();
            await Task.Delay(400);
            var before = WindowFrame.Bounds(window);

            var windowsBefore = MainWindow.OpenWindows.ToList();
            var notesBefore = MainWindow.SmokeNotes.Count;
            MainWindow? translated = null;
            MainWindow.Observer = (from, message) =>
            {
                if (from != window) others.Writer.TryWrite((from, message));
            };
            try
            {
                DrainOthers();
                var started = Stopwatch.StartNew();
                window.Run("translateSideBySide");
                // 알림이 뜨면 바로 멈춘다 — 번역이 실패했으면 그 까닭이 알림에 있다.
                var deadline = DateTime.UtcNow.AddMinutes(8);
                while (DateTime.UtcNow < deadline)
                {
                    translated = MainWindow.OpenWindows.Except(windowsBefore).FirstOrDefault();
                    if (translated is not null || MainWindow.SmokeNotes.Count > notesBefore) break;
                    await Task.Delay(300);
                }
                if (translated is null)
                {
                    Check("나란히 보기 — 번역본이 원문 창 옆의 새 창으로 열린다", false, new
                    {
                        seconds = Math.Round(started.Elapsed.TotalSeconds, 1),
                        notes = MainWindow.SmokeNotes.Skip(notesBefore).ToList(),
                        route = MainWindow.ReadTranslationRouteLog(),
                    });
                    return;
                }
                var pane = translated;
                await WaitForOther(pane, "state", message => Flag(message, "dirty"), seconds: 180);
                notes.Add($"나란히 보기: 번역 {started.Elapsed.TotalSeconds:F1}초, 원문 {source.Length}자");

                // 1) 두 창이 한 모니터의 왼쪽 · 오른쪽 절반에, 겹치지 않고.
                await Task.Delay(600);
                var area = WindowFrame.WorkArea(window);
                var left = WindowFrame.Bounds(window);
                var right = WindowFrame.Bounds(pane);
                var overlap = System.Windows.Rect.Intersect(left, right);
                var side = new
                {
                    area = Box(area), left = Box(left), right = Box(right),
                    overlap = overlap.IsEmpty ? "없음" : Box(overlap),
                };
                Check("나란히 보기 — 두 창이 한 모니터의 왼쪽 · 오른쪽 절반에 겹치지 않고 있다",
                    Math.Abs(left.Left - area.Left) <= 2 && Math.Abs(right.Right - area.Right) <= 2
                    && left.Right <= right.Left + 2 && Math.Abs(left.Top - right.Top) <= 2
                    && Math.Abs(left.Height - right.Height) <= 2
                    && (overlap.IsEmpty || overlap.Width <= 2),
                    side);
                // 번역본 창이 **사람 눈에** 떴는가 — 앞에 · 화면 안에 · 원문 창에 덮이지 않고.
                var normal = Measure(window, pane);
                notes.Add($"나란히 보기 — 원문 보통: {normal}");
                Check("나란히 보기 — 번역본 창이 맨 앞에 · 화면 안에 뜨고 원문 창에 덮이지 않는다",
                    normal.Front && normal.Clear && normal.SourceInside, normal.ToString());
                Check("나란히 보기 — 번역본은 저장하지 않은 새 파일이고 이름은 원문 이름에 대상 언어를 끼운 것이다",
                    pane.State.Name == "sidebyside.en.md" && pane.State.Path is null && pane.State.Dirty,
                    new { name = pane.State.Name, path = pane.State.Path, dirty = pane.State.Dirty });
                Check("나란히 보기 — 원문 파일은 그대로다", File.ReadAllText(path) == source);

                // 2) 원문을 굴리면 번역본이 **맞는 블록으로** 따라온다. 블록 좌표로 견준다(픽셀로는 두 문서의 높이가 다르다).
                async Task<JsonElement> Other(MainWindow from)
                {
                    from.Post(new { type = "smoke", action = "digest" });
                    return await WaitForOther(from, "digest", seconds: 60);
                }
                var mineBefore = await Digest();
                var theirsBefore = await Other(pane);
                // 영어 번역본 창만 본문 글꼴이 Segoe UI다(사용자 — "영어 번역본 창만 Segoe UI 쓰게 해줘"). 원문 창은 그대로 Pretendard.
                // 계산된 font-family는 적은 목록일 뿐이라, 그 글꼴이 이 PC에 정말 있는지(폭이 고정폭과 다른지)도 함께 본다.
                static string FirstFont(JsonElement digest) =>
                    (Field(Child(digest, "firstLineStyle"), "font") ?? "").TrimStart().TrimStart('"');
                var fonts = new
                {
                    source = FirstFont(mineBefore), translation = FirstFont(theirsBefore),
                    language = Field(theirsBefore, "documentLanguage"), present = Flag(theirsBefore, "englishFontPresent"),
                };
                Check("나란히 보기 — 영어 번역본 창의 본문 글꼴은 Segoe UI(이 PC에 있다), 원문 창은 그대로 Pretendard",
                    fonts.translation.StartsWith("Segoe UI", StringComparison.Ordinal) && fonts.present && fonts.language == "en"
                    && fonts.source.StartsWith("Pretendard", StringComparison.Ordinal),
                    fonts);
                window.Post(new { type = "smoke", action = "scrollEnd" });
                await Task.Delay(1200);
                var mineEnd = await Digest();
                var theirsEnd = await Other(pane);
                double Position(JsonElement digest) => Real(Child(digest, "sideBySide"), "position");
                int Blocks(JsonElement digest) => Number(Child(digest, "sideBySide"), "blocks");
                var followed = new
                {
                    beforeSource = Position(mineBefore), beforeTarget = Position(theirsBefore),
                    afterSource = Position(mineEnd), afterTarget = Position(theirsEnd),
                    blocks = new { source = Blocks(mineEnd), target = Blocks(theirsEnd) },
                    roles = new { source = Field(Child(mineEnd, "sideBySide"), "role"), target = Field(Child(theirsEnd, "sideBySide"), "role") },
                };
                Check("나란히 보기 — 원문을 굴리면 번역본이 같은 블록으로 따라온다",
                    Field(Child(mineEnd, "sideBySide"), "role") == "source"
                    && Field(Child(theirsEnd, "sideBySide"), "role") == "translation"
                    && Position(mineBefore) <= 0.05 && Position(theirsBefore) <= 0.05
                    && Position(mineEnd) > 1 && Math.Abs(Position(mineEnd) - Position(theirsEnd)) <= 1.0,
                    followed);

                // 3) 원문을 고치면 번역본 창에 띠가 뜬다. 되돌려 같아지면 띠도 사라진다.
                Check("나란히 보기 — 고치기 전에는 띠가 없다", !Flag(Child(theirsEnd, "sideBySide"), "band"),
                    Child(theirsEnd, "sideBySide"));
                window.Post(new { type = "smoke", action = "type", at = 0, text = "덧붙인 글. " });
                var withBand = default(JsonElement);
                var bandUntil = DateTime.UtcNow.AddSeconds(20);
                while (DateTime.UtcNow < bandUntil)
                {
                    withBand = await Other(pane);
                    if (Flag(Child(withBand, "sideBySide"), "band")) break;
                    await Task.Delay(400);
                }
                Check("나란히 보기 — 원문이 바뀌면 번역본 창에 '원문이 바뀌었습니다 · 다시 번역' 띠가 뜬다",
                    Flag(Child(withBand, "sideBySide"), "band"), Child(withBand, "sideBySide"));
                window.Run("undo");
                await Task.Delay(800);
                var undone = await Other(pane);
                Check("나란히 보기 — 되돌려 원문이 같아지면 띠도 사라진다",
                    !Flag(Child(undone, "sideBySide"), "band"), Child(undone, "sideBySide"));

                // 4) 다시 번역 — 띠의 단추를 사람이 누른 것처럼. 바뀐 문단만 번역기에 가므로 짧다.
                window.Post(new { type = "smoke", action = "type", at = 0, text = "새 문단입니다.\n\n" });
                await Task.Delay(800);
                var textBefore = Field(await Other(pane), "text") ?? "";
                pane.Post(new { type = "smoke", action = "sideBySideRetranslate" });
                var retranslated = "";
                var retryUntil = DateTime.UtcNow.AddMinutes(5);
                while (DateTime.UtcNow < retryUntil)
                {
                    var now = await Other(pane);
                    retranslated = Field(now, "text") ?? "";
                    if (retranslated != textBefore && !Flag(Child(now, "sideBySide"), "band")) break;
                    await Task.Delay(700);
                }
                Check("나란히 보기 — 띠의 '다시 번역'은 번역본을 새로 채우고 띠를 거둔다",
                    retranslated != textBefore && retranslated.Length > 0,
                    new { before = textBefore.Length, after = retranslated.Length });

                // 4½) 짝지은 동안은 **두 창 다** 최대화하지 않는다(사용자 — "나란히 볼때 최대화 안되게 해주면 안됨?").
                //     길마다 창마다: SystemCommands(시스템 메뉴와 같은 SC_MAXIMIZE를 올린다) · 단추 누르기 · WM_SYSCOMMAND를 바로 ·
                //     코드의 WindowState. 뒤에는 두 창 다 보통 · 우리가 놓은 자리 그대로 · 겹침 없음 · WS_MAXIMIZEBOX 없음 · 단추 꺼짐.
                //     어느 막이 잡았는지(훅이 삼킴 · StateChanged가 되돌림)를 함께 적는다 — 망가뜨려 보기가 그것을 가린다.
                bool Placed(MainWindow target) => target.SideBySideAssigned is { } at
                    && SideBySideLayout.StillPlaced(at, new System.Windows.Rect(target.Left, target.Top, target.Width, target.Height));
                bool Locked(MainWindow target) => WindowFrame.Style(target) is { } style
                    && (style & SideBySideLayout.MaximizeBox) == 0 && !target.Chrome.Maximize.IsEnabled;
                string StyleText(MainWindow target) => WindowFrame.Style(target) is { } style ? $"0x{style:X8}" : "없음";
                Check("나란히 보기 — 짝지으면 두 창 다 최대화 단추가 꺼지고(툴팁으로 까닭을) WS_MAXIMIZEBOX가 빠진다",
                    Locked(window) && Locked(pane)
                    && Equals(window.Chrome.Maximize.ToolTip, TitleBar.MaximizeLockedTip) && Equals(pane.Chrome.Maximize.ToolTip, TitleBar.MaximizeLockedTip)
                    && System.Windows.Controls.ToolTipService.GetShowOnDisabled(pane.Chrome.Maximize),
                    new { source = StyleText(window), translation = StyleText(pane), tip = pane.Chrome.Maximize.ToolTip });
                (string Way, Action<MainWindow> Act)[] ways =
                [
                    ("SystemCommands.MaximizeWindow", target => SystemCommands.MaximizeWindow(target)),
                    ("최대화 단추 누르기", target => target.Chrome.Maximize.RaiseEvent(
                        new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent))),
                    ("WM_SYSCOMMAND SC_MAXIMIZE", target => WindowFrame.SendSysCommand(target, SideBySideLayout.ScMaximize)),
                    ("WindowState = Maximized", target => target.WindowState = WindowState.Maximized),
                ];
                foreach (var (role, target) in new[] { ("원문", window), ("번역본", pane) })
                {
                    foreach (var (way, act) in ways)
                    {
                        var swallowed = target.SideBySideMaximizeSwallowed;
                        var reverted = target.SideBySideMaximizeReverted;
                        act(target);
                        await Task.Delay(800);
                        var overlapNow = SideBySideLayout.OverlapArea(WindowFrame.Bounds(window), WindowFrame.Bounds(pane));
                        Check($"나란히 보기 — 짝지은 동안 {role} 창은 {way}로 최대화되지 않는다",
                            window.WindowState == WindowState.Normal && pane.WindowState == WindowState.Normal
                            && Placed(window) && Placed(pane) && overlapNow <= 2 * 2 && Locked(window) && Locked(pane),
                            new
                            {
                                source = window.WindowState.ToString(), translation = pane.WindowState.ToString(),
                                placed = new { source = Placed(window), translation = Placed(pane) }, overlap = overlapNow,
                                style = new { source = StyleText(window), translation = StyleText(pane) },
                                swallowed = target.SideBySideMaximizeSwallowed - swallowed,
                                reverted = target.SideBySideMaximizeReverted - reverted,
                            });
                    }
                }
                // 화면 전체 한 장 — 두 창이 옆에 붙은 모습(꺼진 최대화 단추가 두 창에 보인다).
                WindowFrame.CaptureScreen(Path.Combine(directory, "sidebyside.png"));

                // OS의 길 — Win+↑ · 제목 막대를 위 끝으로 끌기. 진짜 키보드 · 마우스라 맨 앞 창이어야 한다(번역본 창에서 잰다 —
                // 원문 창은 끌면 자리가 바뀌어 '끄면 원래 자리' 검사가 다른 것을 보게 된다).
                {
                    pane.Activate();
                    await Task.Delay(500);
                    var front = WindowFrame.IsForeground(pane);
                    var swallowed = pane.SideBySideMaximizeSwallowed;
                    var reverted = pane.SideBySideMaximizeReverted;
                    WindowFrame.PressWindowsUp();
                    await Task.Delay(1000);
                    var detail = new
                    {
                        front, state = pane.WindowState.ToString(), placed = Placed(pane), bounds = Box(WindowFrame.Bounds(pane)),
                        swallowed = pane.SideBySideMaximizeSwallowed - swallowed, reverted = pane.SideBySideMaximizeReverted - reverted,
                    };
                    notes.Add($"나란히 보기 — Win+↑: {detail}");
                    Check("나란히 보기 — 짝지은 동안 Win+↑로 번역본 창이 최대화되지 않는다",
                        pane.WindowState == WindowState.Normal && Placed(pane), detail);
                }
                {
                    pane.Activate();
                    await Task.Delay(500);
                    Point Screen(FrameworkElement element, double x, double y) => element.PointToScreen(new Point(x, y));
                    var grip = Screen(pane.Chrome, 80, 20);
                    var hit = WindowFrame.HitTest(pane, grip);
                    var front = WindowFrame.IsForeground(pane);
                    var swallowed = pane.SideBySideMaximizeSwallowed;
                    var reverted = pane.SideBySideMaximizeReverted;
                    var areaTop = WindowFrame.WorkArea(pane).Top;
                    await Task.Run(() => WindowFrame.Drag(grip, new Point(grip.X, areaTop)));
                    await Task.Delay(1000);
                    var detail = new
                    {
                        front, hit, from = $"{grip.X},{grip.Y}", to = $"{grip.X},{areaTop}", state = pane.WindowState.ToString(),
                        bounds = Box(WindowFrame.Bounds(pane)),
                        swallowed = pane.SideBySideMaximizeSwallowed - swallowed, reverted = pane.SideBySideMaximizeReverted - reverted,
                    };
                    notes.Add($"나란히 보기 — 위 끝으로 끌기: {detail}");
                    Check("나란히 보기 — 짝지은 동안 제목 막대를 위 끝으로 끌어도 번역본 창이 최대화되지 않는다",
                        pane.WindowState == WindowState.Normal, detail);
                }

                // 5) 끄면 번역본 창이 닫히고 원문 창이 원래 자리로 온다.
                window.Run("translateSideBySide");
                var closed = await Until(() => MainWindow.OpenWindows.Contains(pane) ? null : "닫힘", 20);
                await Task.Delay(800);
                var restored = WindowFrame.Bounds(window);
                Check("나란히 보기 — 끄면 번역본 창이 닫히고 원문 창이 원래 자리 · 크기로 돌아온다",
                    closed is not null && Math.Abs(restored.Left - before.Left) <= 3 && Math.Abs(restored.Top - before.Top) <= 3
                    && Math.Abs(restored.Width - before.Width) <= 3 && Math.Abs(restored.Height - before.Height) <= 3,
                    new { closed, before = Box(before), afterPlacing = Box(left), restored = Box(restored) });
                var ended = await Digest();
                Check("나란히 보기 — 끄면 원문 창의 짝도 끊긴다",
                    Field(Child(ended, "sideBySide"), "role") == "none" && window.SideBySidePartner is null,
                    Child(ended, "sideBySide"));

                // 끄면 바로 다시 최대화할 수 있다 — 스타일 · 단추 · 툴팁이 돌아오고 SystemCommands로 정말 최대화된다(그리고 되돌린다).
                {
                    var styleAfter = WindowFrame.Style(window) ?? 0;
                    var enabledAfter = window.Chrome.Maximize.IsEnabled;
                    var tipAfter = window.Chrome.Maximize.ToolTip as string;
                    SystemCommands.MaximizeWindow(window);
                    var maximizedAgain = await Until(() => window.WindowState == WindowState.Maximized ? "최대화" : null, 5);
                    window.WindowState = WindowState.Normal;
                    await Task.Delay(500);
                    Check("나란히 보기 — 끄면 최대화가 다시 된다(WS_MAXIMIZEBOX · 단추 켜짐 · SystemCommands로 최대화)",
                        (styleAfter & SideBySideLayout.MaximizeBox) != 0 && enabledAfter && tipAfter == "최대화" && maximizedAgain is not null,
                        new { style = $"0x{styleAfter:X8}", enabled = enabledAfter, tip = tipAfter, maximizedAgain });

                    // 대조 — 짝 없는 창에 같은 Win+↑ · 같은 끌기(제목 막대 (80, 20)에서 위 끝으로). 이것이 최대화하면 위의 두 검사가
                    // 정말 OS의 길을 잰 것이다(그러지 않으면 이 러너에서 그 길이 아예 안 도는 것). 검사가 아니라 기록이다 —
                    // 러너의 Windows 설정(창 끌어 붙이기)에 따라 다를 수 있다.
                    var placedBefore = (window.Left, window.Top, window.Width, window.Height);
                    window.Activate();
                    await Task.Delay(500);
                    var frontNow = WindowFrame.IsForeground(window);
                    WindowFrame.PressWindowsUp();
                    var byKey = await Until(() => window.WindowState == WindowState.Maximized ? "최대화" : null, 3);
                    window.WindowState = WindowState.Normal;
                    await Task.Delay(500);
                    var grip = window.Chrome.PointToScreen(new Point(80, 20));
                    var gripHit = WindowFrame.HitTest(window, grip);
                    var gripTop = WindowFrame.WorkArea(window).Top;
                    await Task.Run(() => WindowFrame.Drag(grip, new Point(grip.X, gripTop)));
                    var byDrag = await Until(() => window.WindowState == WindowState.Maximized ? "최대화" : null, 3);
                    var dragBounds = Box(WindowFrame.Bounds(window));
                    window.WindowState = WindowState.Normal;
                    (window.Left, window.Top, window.Width, window.Height) = placedBefore;
                    await Task.Delay(500);
                    notes.Add($"나란히 보기 — 대조(짝 없는 원문 창): Win+↑ 앞 창 {frontNow} → {byKey ?? "최대화 안 됨"}"
                        + $" · 위 끝으로 끌기 hit {gripHit} {grip.X},{grip.Y}→{grip.X},{gripTop} → {byDrag ?? "최대화 안 됨"} ({dragBounds})");
                }

                // 6) **원문 창이 최대화돼 있을 때** — 사용자가 "새 창이 안 보인다"고 한 자리다. 최대화한 창은 화면을 다
                //    덮으므로, 번역본 창이 앞에 오지 않으면 그 뒤에 숨는다. 같은 문서를 다시 옮기므로 번역은 캐시에서 온다
                //    (`core/translation/cache.ts`) — 받기도 wasm 싣기도 다시 하지 않는다.
                window.WindowState = WindowState.Maximized;
                window.Activate();
                await Task.Delay(700);
                var maximizedBefore = WindowFrame.Bounds(window);
                var windowsBeforeMaximized = MainWindow.OpenWindows.ToList();
                var notesBeforeMaximized = MainWindow.SmokeNotes.Count;
                MainWindow? second = null;
                DrainOthers();
                var again = Stopwatch.StartNew();
                window.Run("translateSideBySide");
                var secondDeadline = DateTime.UtcNow.AddMinutes(5);
                while (DateTime.UtcNow < secondDeadline)
                {
                    second = MainWindow.OpenWindows.Except(windowsBeforeMaximized).FirstOrDefault();
                    if (second is not null || MainWindow.SmokeNotes.Count > notesBeforeMaximized) break;
                    await Task.Delay(300);
                }
                if (second is null)
                {
                    Check("나란히 보기 — 원문 창이 최대화돼 있어도 번역본 창이 앞에 · 화면 안에 뜬다", false, new
                    {
                        seconds = Math.Round(again.Elapsed.TotalSeconds, 1),
                        notes = MainWindow.SmokeNotes.Skip(notesBeforeMaximized).ToList(),
                    });
                    return;
                }
                await WaitForOther(second, "state", message => Flag(message, "dirty"), seconds: 180);
                await Task.Delay(900);
                var maximized = Measure(window, second);
                notes.Add($"나란히 보기 — 원문 최대화({again.Elapsed.TotalSeconds:F1}초, 캐시): {maximized}");
                WindowFrame.CaptureScreen(Path.Combine(directory, "sidebyside-maximized.png"));
                Check("나란히 보기 — 원문 창이 최대화돼 있어도 번역본 창이 앞에 · 화면 안에 뜬다",
                    maximized.Front && maximized.Clear, maximized.ToString());
                Check("나란히 보기 — 최대화였던 원문 창도 풀려 번역본 창과 겹치지 않는다",
                    window.WindowState == WindowState.Normal && maximized.SourceInside && maximized.Overlap <= 2 * 2,
                    new { state = window.WindowState.ToString(), maximized.Overlap, maximized.SourceInside });
                {
                    var swallowed = window.SideBySideMaximizeSwallowed;
                    WindowFrame.SendSysCommand(window, SideBySideLayout.ScMaximize);
                    await Task.Delay(800);
                    Check("나란히 보기 — 최대화였던 원문 창도 짝지은 동안은 최대화되지 않는다(두 창 다 잠김)",
                        Locked(window) && Locked(second) && window.WindowState == WindowState.Normal && Placed(window),
                        new
                        {
                            source = StyleText(window), translation = StyleText(second), state = window.WindowState.ToString(),
                            swallowed = window.SideBySideMaximizeSwallowed - swallowed,
                        });
                }

                // 끄면 원문 창이 **최대화로** 돌아온다 — 켜기 전 상태가 그것이었다.
                window.Run("translateSideBySide");
                var secondClosed = await Until(() => MainWindow.OpenWindows.Contains(second) ? null : "닫힘", 20);
                await Task.Delay(900);
                var restoredMaximized = WindowFrame.Bounds(window);
                Check("나란히 보기 — 최대화였던 원문 창은 끄면 다시 최대화된다",
                    secondClosed is not null && window.WindowState == WindowState.Maximized
                    && Math.Abs(restoredMaximized.Width - maximizedBefore.Width) <= 3,
                    new { secondClosed, state = window.WindowState.ToString(), before = Box(maximizedBefore), restored = Box(restoredMaximized) });
                window.WindowState = WindowState.Normal;
                await Task.Delay(300);
            }
            finally
            {
                MainWindow.Observer = null;
                foreach (var extra in MainWindow.OpenWindows.Where(other => other != window).ToList()) extra.Close();
            }
        });

        // 11. PDF — 다크에서 내보내도 흰 종이 · 문서 전체. 끝나면 다크로 돌아온다. 마지막 화면.
        await Scenario("PDF", async () =>
        {
            // 블록 문서와 같은 폴더 — 그림(`그림/dot.png`)이 풀리게.
            var path = Path.Combine(directory, "blocks", "long.md");
            var longer = BlocksDocument + string.Concat(Enumerable.Range(1, 160).Select(line => $"\n줄 {line} — 쪽을 넘기는 글"));
            await File.WriteAllBytesAsync(path, Utf8(longer + "\n"));
            await window.LoadFileAsync(path);
            window.Post(new { type = "smoke", action = "caret", at = 0 }); // 캐럿이 메타데이터 안 — 내보낼 때는 상관없어야 한다
            await DigestUntil(message => Counts(Child(Child(message, "blocks"), "states")).GetValueOrDefault("pending") == 0, seconds: 20);

            Drain();
            window.Post(new { type = "output", action = "begin", id = 900 });
            var ready = await WaitFor("outputReady", seconds: 60);
            var output = await Digest();
            await Capture("output.png");
            window.Post(new { type = "output", action = "end" });
            var colors = Child(output, "colors");
            var blocks = Counts(Child(Child(output, "blocks"), "kinds"));
            var drawn = Counts(Child(Child(output, "blocks"), "states"));
            Check("PDF — 내보내는 동안 흰 종이 · 기본 색 · 문서 전체 · 메타데이터 없음 · 블록 다섯 모두 그려짐",
                Flag(output, "output") && Field(colors, "background") == "rgb(255, 255, 255)"
                && drawn.GetValueOrDefault("ready") == 5 && drawn.Count == 1
                // 블록 그림이 갈아 끼운 줄(메타데이터 4 · 표 4 · 다이어그램 4 · 수식 6 · 그림 1)만 빠진다 — 보이는 화면만 그렸다면 수십 줄이다.
                && Number(output, "renderedLines") >= Number(ready, "lines") - 30
                && !blocks.ContainsKey("frontmatter") && blocks.GetValueOrDefault("mermaid") == 1,
                new { lines = Number(ready, "lines"), rendered = Number(output, "renderedLines"), colors, blocks, drawn });

            var pdf = Path.Combine(directory, "export.pdf");
            var written = await window.ExportPdfToAsync(pdf);
            var bytes = written && File.Exists(pdf) ? await File.ReadAllBytesAsync(pdf) : [];
            var text = Encoding.Latin1.GetString(bytes);
            var pages = Regex.Matches(text, @"/Type\s*/Page(?![a-zA-Z])").Count;
            Check("PDF — 파일을 쓰고, 보이는 화면이 아니라 문서 전체가 여러 쪽", written && text.StartsWith("%PDF-", StringComparison.Ordinal) && pages >= 3,
                new { written, bytes = bytes.Length, pages });

            await Task.Delay(500);
            var after = await DigestUntil(message => !Flag(message, "output"), seconds: 10);
            Check("PDF — 끝나면 다크(GitHub)로 돌아온다", Field(Child(after, "colors"), "background") == "rgb(13, 17, 23)",
                Child(after, "colors"));
            await DigestUntil(message => Counts(Child(Child(message, "blocks"), "states")).GetValueOrDefault("pending") == 0, seconds: 20);
        });

        var fonts = ready.TryGetProperty("fonts", out var fontsValue) ? fontsValue : default;
        var fontsLoaded = fonts.ValueKind == JsonValueKind.Object && Flag(fonts, "pretendard") && Flag(fonts, "plexMono");
        // 실렸어도 다른 규칙에 밀리면 쓰이지 않는다 — 0단계의 처음 빌드가 그랬다(고정폭 기본 글꼴, 여백 없음).
        var editorFont = Field(ready, "editorFont");
        var fontApplied = editorFont?.TrimStart().TrimStart('"').StartsWith("Pretendard", StringComparison.Ordinal) == true;
        ok &= fontsLoaded && fontApplied;
        watchdog?.Stop();
        Write(new
        {
            ok,
            webView2 = window.Core.Environment.BrowserVersionString,
            userAgent = Field(ready, "userAgent"),
            fontsLoaded,
            fontApplied,
            editorFont,
            editorPaddingLeft = Field(ready, "editorPaddingLeft"),
            // MSIX로 깔아 돌렸으면 꾸러미 계열 이름 — CI가 정말 꾸러미 안에서 돌았는지 본다.
            packageFamilyName = PackageIdentity.FamilyName,
            // 끌 때 설치 파일을 돌릴 인수 — CI가 이것을 그대로 써서 깔아 본다.
            installArguments,
            installArgumentsRelaunch,
            cases,
            scenarios,
            notes,
            smokeNotes = MainWindow.SmokeNotes,
        });
        window.Finish(ok ? 0 : 1, TimeSpan.FromSeconds(5));
    }

    public void WriteFailure(string message)
    {
        watchdog?.Stop();
        // 껍데기가 적어 둔 것도 함께 — 그것이 없으면 '왜 멈췄는지'가 어디에도 남지 않는다(번역이 실패했을 때 그랬다).
        Write(new { ok = false, error = message, notes, smokeNotes = MainWindow.SmokeNotes });
    }

    private void Write(object result)
    {
        Directory.CreateDirectory(directory);
        File.WriteAllText(Path.Combine(directory, "result.json"), JsonSerializer.Serialize(result, JsonOptions));
    }
}
