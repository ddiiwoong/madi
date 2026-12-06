using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using Madi;
using Xunit;

namespace Madi.Tests;

/// <summary>
/// 기기 안 번역의 껍데기 쪽 — 모델 목록(크기 · 해시가 앱에 고정돼 있는가), 받기(가짜 전송으로 실제 길을 지난다), 두는 자리,
/// 이미 받은 것 다시 쓰기, 편집기에 열어 주는 길이 목록에 있는 그 파일만 주는가.
///
/// 번역 규칙(무엇을 넘길지 · 자리표 · 다시 번역)은 편집기의 Node 시험에 있다(<c>editor/test/translation-*.test.ts</c>) —
/// macOS판 Core의 사례를 같은 입력 · 같은 기대값으로 옮긴 것이다.
/// </summary>
public sealed class TranslationTests : IDisposable
{
    private readonly string root = Path.Combine(Path.GetTempPath(), "madi-translation-" + Guid.NewGuid().ToString("N"));

    public TranslationTests() => Directory.CreateDirectory(root);

    public void Dispose() => Directory.Delete(root, recursive: true);

    private static TranslationModels.ModelDirection KoEn =>
        TranslationModels.For("ko", "en") ?? throw new InvalidOperationException("ko→en 모델이 목록에 없다");

    private static string Sha256(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    // MARK: 목록

    [Fact]
    public void 목록은_이번_판의_두_방향과_방향마다_세_파일을_가진다()
    {
        Assert.Equal(new[] { "ko→en", "en→ko" }, TranslationModels.Directions.Select(direction => direction.Label));
        foreach (var direction in TranslationModels.Directions)
        {
            Assert.Equal(new[] { "model", "lex", "vocab" }, direction.Files.Select(file => file.Role));
            foreach (var file in direction.Files)
            {
                Assert.True(file.Bytes > 0, file.Name);
                // SHA-256은 소문자 열여섯 진수 64자다 — 자리 표시(0으로 채운 것)나 대문자가 섞이면 받기 비교가 엉킨다.
                Assert.Matches("^[0-9a-f]{64}$", file.Sha256);
            }
        }
    }

    [Fact]
    public void 크기와_해시는_앱에_고정돼_있다()
    {
        // 2026-12-06에 릴리스의 파일에서 잰 값. 받은 릴리스가 적어 둔 digest를 믿지 않고 이 값과 견준다 — 릴리스가 바뀌어도
        // 앱이 받는 바이트는 바뀌지 않아야 한다. 이 값이 바뀌면 받아 둔 모델이 '맞지 않음'이 되어 다시 받는다(그것이 맞다).
        var koen = KoEn;
        Assert.Equal("translation-models-1", TranslationModels.Release);
        Assert.Equal(new Uri("https://github.com/ddiiwoong/madi/releases/download/translation-models-1/"),
            TranslationModels.BaseUrl);
        Assert.Equal(59504955L, koen.Files.Single(file => file.Role == "model").Bytes);
        Assert.Equal("1c902d6f7a8d7e3efe6ff4f7d4960a369957bca4ce2ce4a6e8572c231d525090",
            koen.Files.Single(file => file.Role == "model").Sha256);
        Assert.Equal(8617080L, koen.Files.Single(file => file.Role == "lex").Bytes);
        Assert.Equal(1410063L, koen.Files.Single(file => file.Role == "vocab").Bytes);
        Assert.Equal(69532098L, koen.TotalBytes);
        Assert.Equal("약 66MB", TranslationModels.SizeText(koen.TotalBytes));
    }

    [Fact]
    public void 모르는_방향은_목록에_없다()
    {
        Assert.NotNull(TranslationModels.For("en", "ko"));
        Assert.NotNull(TranslationModels.For("KO", "EN"));
        Assert.Null(TranslationModels.For("ko", "ja"));
        Assert.Null(TranslationModels.For("", ""));
    }

    // MARK: 두는 자리

    [Fact]
    public void 두는_자리에_릴리스_태그가_들어간다()
    {
        // 모델이 바뀌면 폴더가 달라진다 — 옛 모델로 번역하지 않는다.
        Assert.Equal(Path.Combine("C:/base", "Madi", "Translation", "translation-models-1"),
            TranslationModels.RootIn("C:/base"));
        Assert.Equal(Path.Combine(root, "koen"), TranslationModels.FolderFor(KoEn, root));
        Assert.Equal(Path.Combine(root, "koen", "model.koen.intgemm.alphas.bin"),
            TranslationModels.PathFor(KoEn, KoEn.Files.Single(file => file.Role == "model"), root));
        // 평소의 자리는 %LOCALAPPDATA% 아래다(MSIX에서는 꾸러미의 자기 자리로 바뀐다 — 같은 코드다).
        Assert.Equal(TranslationModels.RootIn(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)),
            TranslationModels.Root);
    }

    [Fact]
    public void 파일이_다_있고_크기가_맞아야_번역할_수_있다()
    {
        var koen = KoEn;
        Assert.False(TranslationModels.IsReady(koen, root), "아무것도 없다");
        Assert.Empty(TranslationModels.ReadyDirections(root));

        Directory.CreateDirectory(TranslationModels.FolderFor(koen, root));
        foreach (var file in koen.Files.Take(2)) Write(koen, file, file.Bytes);
        Assert.False(TranslationModels.IsReady(koen, root), "한 파일이 모자라다");

        var vocab = koen.Files.Single(file => file.Role == "vocab");
        Write(koen, vocab, vocab.Bytes - 1);
        Assert.False(TranslationModels.IsReady(koen, root), "크기가 다르면 받다 끊긴 것이다");

        Write(koen, vocab, vocab.Bytes);
        Assert.True(TranslationModels.IsReady(koen, root));
        Assert.Equal(new[] { "ko→en" }, TranslationModels.ReadyDirections(root).Select(direction => direction.Label));
    }

    /// <summary>크기만 그 길이인 빈 파일 — `IsReady`가 보는 것은 크기다(해시는 쓸 때 셌다).</summary>
    private void Write(TranslationModels.ModelDirection direction, TranslationModels.ModelFile file, long bytes)
    {
        var path = TranslationModels.PathFor(direction, file, root);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        using var stream = new FileStream(path, FileMode.Create, FileAccess.Write);
        stream.SetLength(bytes);
    }

    // MARK: 받기

    /// <summary>목록의 크기와 해시를 시험이 쓸 수 있는 작은 값으로 바꾼 방향 — 받기 길을 실제로 지나려면 70MB를 쓸 수 없다.</summary>
    private static (TranslationModels.ModelDirection Direction, Dictionary<string, byte[]> Bodies) Small()
    {
        var bodies = new Dictionary<string, byte[]>
        {
            ["model.bin"] = Encoding.UTF8.GetBytes("모델인 척하는 바이트"),
            ["lex.bin"] = Encoding.UTF8.GetBytes("단어 목록"),
            ["vocab.spm"] = Encoding.UTF8.GetBytes("어휘"),
        };
        var files = new List<TranslationModels.ModelFile>
        {
            new("model", "model.bin", bodies["model.bin"].Length, Sha256(bodies["model.bin"])),
            new("lex", "lex.bin", bodies["lex.bin"].Length, Sha256(bodies["lex.bin"])),
            new("vocab", "vocab.spm", bodies["vocab.spm"].Length, Sha256(bodies["vocab.spm"])),
        };
        return (new TranslationModels.ModelDirection("ko", "en", "koen", files), bodies);
    }

    private static readonly Uri Base = new("https://github.com/ddiiwoong/madi/releases/download/translation-models-1/");

    [Fact]
    public async Task 받으면_파일마다_크기와_해시를_보고_남긴다()
    {
        var (direction, bodies) = Small();
        var transport = new FileTransport(bodies) { Redirect = new Uri("https://release-assets.githubusercontent.com/x?sig=abc") };
        // `Progress<T>`는 스레드 풀에서 부른다 — 받으면서 자주 알리므로 목록이 섞여 터졌다(CI에서 봄). 바로 부르는 것으로 센다.
        var seen = new Collect();
        await TranslationModels.FetchAsync(direction, "0.1.7", seen,
            transport: transport, baseUrl: Base, root: root);

        Assert.True(TranslationModels.IsReady(direction, root));
        foreach (var file in direction.Files)
        {
            var path = TranslationModels.PathFor(direction, file, root);
            Assert.Equal(bodies[file.Name], await File.ReadAllBytesAsync(path));
            Assert.Equal(file.Sha256, UpdateDownload.Sha256(path));
        }
        // 받다 만 파일은 남지 않는다.
        Assert.Empty(Directory.GetFiles(TranslationModels.FolderFor(direction, root), "*" + UpdateInstall.PartialSuffix));
        // 넘겨 준 곳으로 다시 물었다 — 파일마다 두 번(원래 주소 · 넘겨 준 곳).
        Assert.Equal(6, transport.Asked.Count);
        // 진행은 0에서 1까지 **뒤로 가지 않고** 1에서 끝난다 — 진행 막대가 1까지 갔다가 되돌아가지 않게
        // (망가뜨려 보기 실행에서 `Progress<long>`의 늦은 보고가 그렇게 만드는 것을 봤다).
        var reported = seen.Seen;
        Assert.NotEmpty(reported);
        Assert.Equal(1.0, reported[^1], 3);
        Assert.All(reported, fraction => Assert.InRange(fraction, 0, 1));
        Assert.Equal(reported.OrderBy(fraction => fraction), reported);
    }

    /// <summary>진행을 바로 세는 받개 — <c>Progress&lt;T&gt;</c>는 스레드 풀에서 불러 목록이 섞인다.</summary>
    private sealed class Collect : IProgress<double>
    {
        private readonly List<double> seen = [];

        public IReadOnlyList<double> Seen
        {
            get
            {
                lock (seen) return seen.ToList();
            }
        }

        public void Report(double value)
        {
            lock (seen) seen.Add(value);
        }
    }

    [Fact]
    public async Task 해시가_다르면_그_파일을_버리고_그_방향은_받아지지_않은_채로_남는다()
    {
        var (direction, bodies) = Small();
        // 크기는 그대로 두고 내용만 바꾼다 — 크기 검사가 아니라 **해시**가 잡는지 보려면 둘을 갈라야 한다.
        var swapped = new Dictionary<string, byte[]>(bodies)
        {
            ["lex.bin"] = Enumerable.Repeat((byte)0x7a, bodies["lex.bin"].Length).ToArray(),
        };
        Assert.Equal(bodies["lex.bin"].Length, swapped["lex.bin"].Length);
        Assert.NotEqual(Sha256(bodies["lex.bin"]), Sha256(swapped["lex.bin"]));
        var failure = await Assert.ThrowsAsync<TranslationModels.Failure>(() => TranslationModels.FetchAsync(
            direction, "0.1.7", transport: new FileTransport(swapped), baseUrl: Base, root: root));
        Assert.Contains("체크섬", failure.Message);
        Assert.False(TranslationModels.IsReady(direction, root));
        Assert.DoesNotContain(Directory.GetFiles(TranslationModels.FolderFor(direction, root)),
            path => Path.GetFileName(path) == "lex.bin");
    }

    [Fact]
    public async Task 크기가_다르면_받기_전에_가린다()
    {
        var (direction, bodies) = Small();
        var transport = new FileTransport(bodies) { ExtraLength = 10 };
        var failure = await Assert.ThrowsAsync<TranslationModels.Failure>(() => TranslationModels.FetchAsync(
            direction, "0.1.7", transport: transport, baseUrl: Base, root: root));
        Assert.Contains("크기", failure.Message);
        Assert.False(TranslationModels.IsReady(direction, root));
    }

    [Fact]
    public async Task 목록_밖으로_넘기면_받지_않는다()
    {
        var (direction, bodies) = Small();
        var failure = await Assert.ThrowsAsync<TranslationModels.Failure>(() => TranslationModels.FetchAsync(
            direction, "0.1.7", transport: new FileTransport(bodies) { Redirect = new Uri("https://evil.example/model.bin") },
            baseUrl: Base, root: root));
        Assert.Contains("evil.example", failure.Message);
        Assert.False(TranslationModels.IsReady(direction, root));

        // 받는 곳 자체가 목록 밖이면 아예 묻지 않는다.
        var transport = new FileTransport(bodies);
        await Assert.ThrowsAsync<TranslationModels.Failure>(() => TranslationModels.FetchAsync(
            direction, "0.1.7", transport: transport, baseUrl: new Uri("https://evil.example/models/"), root: root));
        Assert.Empty(transport.Asked);
    }

    [Fact]
    public async Task 취소하면_멈추고_받아지지_않은_채로_남는다()
    {
        var (direction, bodies) = Small();
        using var cancel = new CancellationTokenSource();
        var transport = new FileTransport(bodies) { BeforeSend = () => cancel.Cancel() };
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => TranslationModels.FetchAsync(
            direction, "0.1.7", transport: transport, token: cancel.Token, baseUrl: Base, root: root));
        Assert.False(TranslationModels.IsReady(direction, root));
    }

    [Fact]
    public async Task 이미_받아_둔_것은_다시_받지_않는다()
    {
        var (direction, bodies) = Small();
        var transport = new FileTransport(bodies);
        await TranslationModels.FetchAsync(direction, "0.1.7", transport: transport, baseUrl: Base, root: root);
        var asked = transport.Asked.Count;

        // 방향 전체가 받아져 있으면 아무것도 묻지 않는다.
        await TranslationModels.FetchAsync(direction, "0.1.7", transport: transport, baseUrl: Base, root: root);
        Assert.Equal(asked, transport.Asked.Count);

        // 한 파일만 없어지면 **그 파일만** 다시 받는다 — 처음부터 받지 않는다.
        File.Delete(TranslationModels.PathFor(direction, direction.Files[1], root));
        await TranslationModels.FetchAsync(direction, "0.1.7", transport: transport, baseUrl: Base, root: root);
        Assert.Equal(asked + 1, transport.Asked.Count);
        Assert.True(TranslationModels.IsReady(direction, root));
    }

    // MARK: 편집기에 열어 주는 길

    [Fact]
    public void 편집기에는_목록에_있는_그_파일만_열어_준다()
    {
        var koen = KoEn;
        foreach (var file in koen.Files) Write(koen, file, file.Bytes);
        var model = koen.Files.Single(file => file.Role == "model");

        Assert.Equal(TranslationModels.PathFor(koen, model, root),
            TranslationModels.ResolveRequest($"koen/{model.Name}", root));

        // 목록에 없는 이름 · 폴더 · 칸 수는 주지 않는다. 경로를 거슬러 올라가는 길도 없다.
        Assert.Null(TranslationModels.ResolveRequest("koen/secret.txt", root));
        Assert.Null(TranslationModels.ResolveRequest($"other/{model.Name}", root));
        Assert.Null(TranslationModels.ResolveRequest($"koen/sub/{model.Name}", root));
        Assert.Null(TranslationModels.ResolveRequest($"../../{model.Name}", root));
        Assert.Null(TranslationModels.ResolveRequest($"koen/../koen/{model.Name}", root));
        Assert.Null(TranslationModels.ResolveRequest("", root));
        Assert.Null(TranslationModels.ResolveRequest("koen", root));
        // 목록에 있어도 파일이 없으면 주지 않는다(받지 않은 방향).
        Assert.Null(TranslationModels.ResolveRequest($"enko/{TranslationModels.For("en", "ko")!.Files[0].Name}", root));
    }

    [Fact]
    public void 편집기가_읽는_길은_편집기와_같은_출처다()
    {
        // 다른 출처(두 번째 가상 호스트)로 두면 CORS를 열어야 하고, 그러면 그 폴더가 출처를 가리지 않고 열린다.
        Assert.Equal("/translation-models/", MainWindow.TranslationPath);
        Assert.Equal("/bergamot/", MainWindow.EnginePath);
    }

    [Fact]
    public void 엔진_파일도_같은_길로_주고_목록에_있는_다섯만_준다()
    {
        // 가상 호스트 매핑을 Deny로 둔 채로는 **일꾼의 fetch가 막힌다**(CI 47615944282에서 Failed to fetch로 봄).
        // 그래서 wasm과 일꾼도 이 길로 준다 — 매핑을 Allow로 넓히지 않는다.
        Assert.Equal(
            new[]
            {
                "bergamot-translator-worker.js", "bergamot-translator-worker.wasm", "translator-worker.js", "worker.js",
            },
            MainWindow.EngineFiles.Keys.OrderBy(name => name, StringComparer.Ordinal));
        // wasm은 instantiateStreaming이 받는 형식이어야 한다 — 다른 형식이면 바이트로 다시 싣느라 느려지거나 터진다.
        Assert.Equal("application/wasm", MainWindow.EngineFiles["bergamot-translator-worker.wasm"]);
        foreach (var name in new[] { "worker.js", "translator-worker.js", "bergamot-translator-worker.js" })
        {
            Assert.StartsWith("text/javascript", MainWindow.EngineFiles[name]);
        }

        // 길 가리기: 우리 길이 아니면 둘 다 null(매핑이 준다), 우리 길인데 목록에 없으면 404.
        (string? Path, string? Type) none = (null, null);
        (string? Path, string? Type) notListed = (null, "");
        Assert.Equal(none, MainWindow.Resolve("/index.html"));
        Assert.Equal(none, MainWindow.Resolve("/main.js"));
        Assert.Equal(notListed, MainWindow.Resolve("/bergamot/secret.txt"));
        Assert.Equal(notListed, MainWindow.Resolve("/bergamot/../index.html"));
        Assert.Equal(notListed, MainWindow.Resolve("/bergamot/LICENSE-MPL-2.0.txt"));
        // 목록에 있는 이름은 형식이 붙는다(파일은 깐 뒤에만 있다 — 여기서는 경로가 null이어도 형식이 온다).
        Assert.Equal("application/wasm", MainWindow.Resolve("/bergamot/bergamot-translator-worker.wasm").Type);
        Assert.Equal("application/octet-stream", MainWindow.Resolve("/translation-models/koen/x").Type);
    }

    /// <summary>파일 이름으로 바이트를 주는 가짜 전송. 허용 목록 · 리디렉트 · 크기 검사는 가짜에서도 똑같이 거친다.</summary>
    private sealed class FileTransport(Dictionary<string, byte[]> bodies) : HttpMessageHandler
    {
        public Uri? Redirect { get; init; }
        /// <summary>적어 놓는 길이에 더할 값 — 크기가 다른 파일을 흉내 낸다.</summary>
        public long ExtraLength { get; init; }
        public Action? BeforeSend { get; init; }
        public List<Uri> Asked { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            BeforeSend?.Invoke();
            token.ThrowIfCancellationRequested();
            var url = request.RequestUri!;
            Asked.Add(url);
            var name = url.Segments[^1];
            if (Redirect is { } next && !url.Host.Contains("release-assets", StringComparison.Ordinal)
                && !url.Host.Contains("evil", StringComparison.Ordinal))
            {
                var moved = new HttpResponseMessage(HttpStatusCode.Found);
                moved.Headers.Location = new Uri(next, "?name=" + name);
                return Task.FromResult(moved);
            }
            // 넘겨 준 주소에서는 물음표의 이름으로 찾는다.
            var wanted = url.Query.StartsWith("?name=", StringComparison.Ordinal) ? url.Query[6..] : name;
            if (!bodies.TryGetValue(wanted, out var body))
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
            }
            var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(body) };
            response.Content.Headers.ContentLength = body.Length + ExtraLength;
            return Task.FromResult(response);
        }
    }
}
