using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using Madi;
using Xunit;

namespace Madi.Tests;

/// <summary>
/// 받아서 깔기 — 받기가 지나갈 수 있는 곳, 체크섬, 받아 두는 자리, 조용히 깔 인수, 설치 파일로 깐 마디인지, 켤 때 한 번만 알리기.
/// 받기는 가짜 전송(<see cref="Transport"/>)으로 실제 길을 지난다 — 허용 목록은 가짜에서도 똑같이 거친다.
/// </summary>
public sealed class UpdateTests : IDisposable
{
    private readonly string folder = Path.Combine(Path.GetTempPath(), "madi-update-" + Guid.NewGuid().ToString("N"));

    public UpdateTests() => Directory.CreateDirectory(folder);

    public void Dispose() => Directory.Delete(folder, recursive: true);

    private const string Download = "https://github.com/ddiiwoong/madi/releases/download/v0.2.0/Madi-0.2.0-windows-x64-setup.exe";
    private const string Assets = "https://release-assets.githubusercontent.com/github-production-release-asset/1/x?sig=abc";

    private static string Sha256(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    // MARK: 지나갈 수 있는 곳

    [Fact]
    public void 받기는_github_com과_GitHub가_넘기는_두_곳만_지난다()
    {
        // 2026-12-04에 실제로 재 보았다 — github.com의 받기 주소는 release-assets.githubusercontent.com 한 곳으로 넘어간다.
        Assert.Equal(new[] { "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com" },
            UpdateDownload.AllowedHosts);
        Assert.True(UpdateDownload.IsAllowedHop(new Uri(Download)));
        Assert.True(UpdateDownload.IsAllowedHop(new Uri(Assets)));
        Assert.True(UpdateDownload.IsAllowedHop(new Uri("https://objects.githubusercontent.com/x")));
        // 비슷해 보이는 곳은 안 된다.
        Assert.False(UpdateDownload.IsAllowedHop(new Uri("https://github.com.evil.example/x")));
        Assert.False(UpdateDownload.IsAllowedHop(new Uri("https://evil.githubusercontent.com/x")));
        Assert.False(UpdateDownload.IsAllowedHop(new Uri("https://raw.githubusercontent.com/x")));
        Assert.False(UpdateDownload.IsAllowedHop(new Uri("http://github.com/x")), "https만");
        Assert.False(UpdateDownload.IsAllowedHop(new Uri("https://github.com:8443/x")), "기본 포트만");
        Assert.False(UpdateDownload.IsAllowedHop(new Uri("https://a:b@github.com/x")), "로그인 정보가 붙은 주소는 안 된다");
        Assert.False(UpdateDownload.IsAllowedHop(new Uri("file:///C:/x.exe")));
    }

    [Fact]
    public void 넘겨_주는_곳은_상대_주소도_풀고_목록_밖이면_null()
    {
        var from = new Uri(Download);
        Assert.Equal(new Uri(Assets), UpdateDownload.NextHop(from, new Uri(Assets)));
        Assert.Equal(new Uri("https://github.com/다른/자리"), UpdateDownload.NextHop(from, new Uri("/다른/자리", UriKind.Relative)));
        Assert.Null(UpdateDownload.NextHop(from, new Uri("https://evil.example/x")));
        Assert.Null(UpdateDownload.NextHop(from, new Uri("http://github.com/x")));
        Assert.Null(UpdateDownload.NextHop(from, null));
    }

    // MARK: 받기와 체크섬

    [Fact]
    public async Task 받으면_넘겨_주는_곳을_한_곳씩_보고_체크섬이_같을_때만_남긴다()
    {
        var bytes = Encoding.UTF8.GetBytes("설치 파일인 척하는 바이트");
        var transport = new Transport { Redirect = new Uri(Assets), Body = bytes };
        var installer = await UpdateDownload.FetchAsync(new Uri(Download), Sha256(bytes), folder,
            "Madi-0.2.0-windows-x64-setup.exe", "0.1.6", transport: transport);

        Assert.Equal(Path.Combine(folder, "Madi-0.2.0-windows-x64-setup.exe"), installer);
        Assert.Equal(bytes, await File.ReadAllBytesAsync(installer));
        Assert.Equal(Sha256(bytes), UpdateDownload.Sha256(installer));
        // 넘겨 준 곳으로 다시 물었다.
        Assert.Equal(new[] { new Uri(Download), new Uri(Assets) }, transport.Asked);
        // 받다 만 파일은 남지 않는다.
        Assert.Empty(Directory.GetFiles(folder, "*" + UpdateInstall.PartialSuffix));
    }

    [Fact]
    public async Task 체크섬이_다르면_버리고_아무것도_남기지_않는다()
    {
        var bytes = Encoding.UTF8.GetBytes("바뀐 바이트");
        var failure = await Assert.ThrowsAsync<UpdateDownload.Failure>(() => UpdateDownload.FetchAsync(
            new Uri(Download), new string('a', 64), folder, "Madi-0.2.0-windows-x64-setup.exe", "0.1.6",
            transport: new Transport { Body = bytes }));
        Assert.Contains("체크섬", failure.Message);
        Assert.Empty(Directory.GetFiles(folder));
    }

    [Fact]
    public async Task 목록_밖으로_넘기면_받지_않는다()
    {
        var evil = await Assert.ThrowsAsync<UpdateDownload.Failure>(() => UpdateDownload.FetchAsync(
            new Uri(Download), new string('a', 64), folder, "setup.exe", "0.1.6",
            transport: new Transport { Redirect = new Uri("https://evil.example/setup.exe"), Body = [1, 2, 3] }));
        Assert.Contains("evil.example", evil.Message);
        Assert.Empty(Directory.GetFiles(folder));

        // 첫 주소가 목록 밖이면 아예 묻지 않는다.
        var transport = new Transport { Body = [1, 2, 3] };
        await Assert.ThrowsAsync<UpdateDownload.Failure>(() => UpdateDownload.FetchAsync(
            new Uri("https://evil.example/setup.exe"), new string('a', 64), folder, "setup.exe", "0.1.6", transport: transport));
        Assert.Empty(transport.Asked);
    }

    [Fact]
    public async Task 너무_큰_파일과_모자란_파일은_받지_않는다()
    {
        var bytes = Encoding.UTF8.GetBytes("조금");
        var tooBig = await Assert.ThrowsAsync<UpdateDownload.Failure>(() => UpdateDownload.FetchAsync(
            new Uri(Download), Sha256(bytes), folder, "setup.exe", "0.1.6",
            transport: new Transport { Body = bytes, DeclaredLength = UpdateDownload.MaxBytes + 1 }));
        Assert.Contains("너무 큽니다", tooBig.Message);

        var truncated = await Assert.ThrowsAsync<UpdateDownload.Failure>(() => UpdateDownload.FetchAsync(
            new Uri(Download), Sha256(bytes), folder, "setup.exe", "0.1.6",
            transport: new Transport { Body = bytes, DeclaredLength = bytes.Length + 10 }));
        Assert.Contains("다 받지 못했습니다", truncated.Message);

        var empty = await Assert.ThrowsAsync<UpdateDownload.Failure>(() => UpdateDownload.FetchAsync(
            new Uri(Download), Sha256([]), folder, "setup.exe", "0.1.6", transport: new Transport { Body = [] }));
        Assert.Contains("빈 파일", empty.Message);

        var notFound = await Assert.ThrowsAsync<UpdateDownload.Failure>(() => UpdateDownload.FetchAsync(
            new Uri(Download), Sha256(bytes), folder, "setup.exe", "0.1.6",
            transport: new Transport { Body = bytes, Status = HttpStatusCode.NotFound }));
        Assert.Contains("HTTP 404", notFound.Message);
        Assert.Empty(Directory.GetFiles(folder));
    }

    // MARK: 받아 두는 자리

    [Fact]
    public void 받아_두는_곳은_LOCALAPPDATA의_Madi_Updates()
    {
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        Assert.Equal(Path.Combine(local, "Madi", "Updates"), UpdateInstall.Folder);
        Assert.Equal(Path.Combine(UpdateInstall.Folder, "install.log"), UpdateInstall.LogPath(UpdateInstall.Folder));
        Assert.Equal(".partial", UpdateInstall.PartialSuffix);
        Assert.Equal("Madi-0.2.0-windows-x64-setup.exe", ReleaseFeed.InstallerName("v0.2.0"));
    }

    [Fact]
    public void 옛_판의_받은_파일은_지우고_기록은_남긴다()
    {
        string[] names = ["Madi-0.1.7-windows-x64-setup.exe", "Madi-0.2.0-windows-x64-setup.exe",
                          "Madi-0.2.0-windows-x64-setup.exe.partial", "install.log"];
        Assert.Equal(new[] { "Madi-0.1.7-windows-x64-setup.exe", "Madi-0.2.0-windows-x64-setup.exe.partial" },
            UpdateInstall.Stale(names, keep: "Madi-0.2.0-windows-x64-setup.exe"));
        Assert.Equal(new[] { "Madi-0.1.7-windows-x64-setup.exe", "Madi-0.2.0-windows-x64-setup.exe",
                             "Madi-0.2.0-windows-x64-setup.exe.partial" },
            UpdateInstall.Stale(names, keep: null));

        foreach (var name in names) File.WriteAllText(Path.Combine(folder, name), "x");
        UpdateInstall.Sweep(folder, keep: "Madi-0.2.0-windows-x64-setup.exe");
        // 차례는 바이트 차례로 못박는다 — 문화권에 따라 'install.log'가 'Madi-…' 앞에 올 수 있다.
        Assert.Equal(new[] { "Madi-0.2.0-windows-x64-setup.exe", "install.log" },
            Directory.GetFiles(folder).Select(path => Path.GetFileName(path)!).Order(StringComparer.Ordinal));
        UpdateInstall.Sweep(folder);
        Assert.Equal(new[] { "install.log" }, Directory.GetFiles(folder).Select(path => Path.GetFileName(path)!));
    }

    // MARK: 조용히 깔 인수

    [Fact]
    public void 조용히_깔_인수는_창도_물음도_다시_켜기도_없다()
    {
        var log = @"C:\Users\마디\AppData\Local\Madi\Updates\install.log";
        Assert.Equal(new[]
        {
            "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-",
            "/CLOSEAPPLICATIONS", "/FORCECLOSEAPPLICATIONS", "/NORESTARTAPPLICATIONS",
            $"/LOG={log}",
        }, UpdateInstall.Arguments(log, relaunch: false));
        // 다시 켜는 것은 설치 프로그램의 Restart Manager가 아니라 이 인수다(Madi.iss의 WantsRelaunch).
        string[] withRelaunch = [.. UpdateInstall.Arguments(log, relaunch: false), "/relaunch=1"];
        Assert.Equal(withRelaunch, UpdateInstall.Arguments(log, relaunch: true));
        Assert.Equal("/relaunch=1", UpdateInstall.RelaunchParameter);
    }

    [Fact]
    public void 다시_켜는_것은_지금_설치를_누른_지_오분_안일_때만()
    {
        var now = new DateTimeOffset(2026, 12, 4, 9, 0, 0, TimeSpan.Zero);
        var prepared = new PreparedUpdate(ReleaseVersion.Parse("0.2.0")!, "v0.2.0", @"C:\x\setup.exe");
        // 저절로 받아 둔 것 — 끌 때 깔고 다시 켜지 않는다.
        Assert.False(prepared.Relaunches(now));
        Assert.True((prepared with { RequestedAt = now.AddMinutes(-1) }).Relaunches(now));
        Assert.False((prepared with { RequestedAt = now.AddMinutes(-6) }).Relaunches(now), "한참 뒤에 끈 것은 사람이 그냥 끈 것이다");
        Assert.Equal(TimeSpan.FromMinutes(5), UpdateInstall.RelaunchWindow);
    }

    [Fact]
    public void 끄기를_취소하면_지금_설치는_하지_않는다()
    {
        var now = new DateTimeOffset(2026, 12, 4, 9, 0, 0, TimeSpan.Zero);
        var requested = new PreparedUpdate(ReleaseVersion.Parse("0.2.0")!, "v0.2.0", @"C:\x\setup.exe")
        {
            RequestedAt = now.AddSeconds(-5),
        };
        // 자동 업데이트가 켜져 있으면 다음에 끌 때 들어가고, 그때는 다시 켜지 않는다.
        var kept = UpdateInstall.AfterCancel(requested, automatic: true, now);
        Assert.NotNull(kept);
        Assert.False(kept!.Relaunches(now));
        // 꺼져 있으면 사람이 그만둔 것이니 받아 둔 것도 버린다.
        Assert.Null(UpdateInstall.AfterCancel(requested, automatic: false, now));
        // 업데이트와 상관없는 닫기(저절로 받아 둔 것이 있을 뿐)는 그대로 — 받아 둔 것을 버리지 않는다.
        var background = requested with { RequestedAt = DateTimeOffset.MinValue };
        Assert.Equal(background, UpdateInstall.AfterCancel(background, automatic: false, now));
        Assert.Null(UpdateInstall.AfterCancel(null, automatic: true, now));
    }

    // MARK: 설치 파일로 깐 마디인가

    [Fact]
    public void 설치_파일로_깐_마디만_바꿔_넣는다()
    {
        const string app = @"C:\Users\마디\AppData\Local\Programs\Madi";
        Assert.True(UpdateInstall.IsSameFolder(app, app));
        Assert.True(UpdateInstall.IsSameFolder(app + @"\", app), "레지스트리의 값은 \\로 끝날 수 있다");
        Assert.True(UpdateInstall.IsSameFolder(app.ToUpperInvariant(), app), "Windows의 경로는 대소문자를 가리지 않는다");
        Assert.True(UpdateInstall.IsSameFolder($" {app} ", app));
        // 압축 파일을 풀어 쓰는 마디 — 설치 파일은 다른 자리에 깔아 두 벌이 된다.
        Assert.False(UpdateInstall.IsSameFolder(app, @"C:\Users\마디\Downloads\Madi-windows-x64"));
        Assert.False(UpdateInstall.IsSameFolder(app, app + @"\editor"));
        Assert.False(UpdateInstall.IsSameFolder(null, app), "레지스트리에 항목이 없다 — 깐 것이 아니다");
        Assert.False(UpdateInstall.IsSameFolder("  ", app));
        Assert.False(UpdateInstall.IsSameFolder(app, null));
        Assert.Equal(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\{6F0D6A52-3C1B-4E5B-9D7A-2A9E1C4B8F31}_is1",
            UpdateInstall.UninstallKey);
    }

    [Fact]
    public void 바꿔_넣을_수_없으면_받는_페이지만()
    {
        var release = ReleaseFeed.Parse(Feed(digest: new string('a', 64)));
        Assert.Equal(UpdateBlocker.None, UpdateInstall.BlockerFor(release, installed: true, packaged: false));
        Assert.Equal(UpdateBlocker.NotInstalled, UpdateInstall.BlockerFor(release, installed: false, packaged: false));
        Assert.Equal(UpdateBlocker.Packaged, UpdateInstall.BlockerFor(release, installed: true, packaged: true));
        var noDigest = ReleaseFeed.Parse(Feed(digest: null));
        Assert.Null(noDigest.InstallerSha256);
        Assert.Equal(UpdateBlocker.NoDigest, UpdateInstall.BlockerFor(noDigest, installed: true, packaged: false));
        // 화면에 나오는 까닭 — '확인하지 못했다' 같은 말은 쓰지 않는다.
        foreach (var blocker in new[] { UpdateBlocker.NotInstalled, UpdateBlocker.NoDigest, UpdateBlocker.Packaged })
        {
            Assert.NotEqual("", UpdateInstall.Explain(blocker));
        }
        Assert.Equal("", UpdateInstall.Explain(UpdateBlocker.None));
    }

    // MARK: 설정과 알림

    [Fact]
    public void 자동_업데이트는_기본_켜짐_꺼짐만_받는다()
    {
        var store = new SettingsStore(Path.Combine(folder, "settings"));
        Assert.True(store.FlagOr("installsUpdatesAutomatically", true), "설정 파일이 없으면 켜짐");
        Save(store, """{"installsUpdatesAutomatically":false}""");
        Assert.False(store.FlagOr("installsUpdatesAutomatically", true));
        Save(store, """{"installsUpdatesAutomatically":"no"}""");
        Assert.True(store.FlagOr("installsUpdatesAutomatically", true), "깨진 값이 자동 설치를 끄지 않는다");
        Save(store, """{"checksForUpdates":false}""");
        Assert.True(store.FlagOr("installsUpdatesAutomatically", true));
        Assert.False(store.FlagOr("checksForUpdates", true));
    }

    [Fact]
    public void 업데이트했습니다는_켤_때_한_번만()
    {
        var store = new SettingsStore(Path.Combine(folder, "notice"));
        Assert.Equal(UpdateInstall.Notice.None, UpdateInstall.TakeNotice(store, "0.2.0").Notice);

        store.SetHostText("installedUpdate", "0.2.0");
        var first = UpdateInstall.TakeNotice(store, "0.2.0");
        Assert.Equal(UpdateInstall.Notice.Installed, first.Notice);
        Assert.Equal("0.2.0", first.Version);
        Assert.Equal(UpdateInstall.Notice.None, UpdateInstall.TakeNotice(store, "0.2.0").Notice);
        Assert.Null(store.HostText("installedUpdate"));

        // 적어 둔 판이 아니면 들어가지 못한 것이다 — 그 판으로 켜졌는지로 가린다.
        store.SetHostText("installedUpdate", "0.2.0");
        Assert.Equal(UpdateInstall.Notice.Failed, UpdateInstall.TakeNotice(store, "0.1.6").Notice);

        // 설치 프로그램을 돌리지도 못했다.
        store.SetHostText("updateInstallFailure", "돌리지 못했습니다");
        var failed = UpdateInstall.TakeNotice(store, "0.2.0");
        Assert.Equal(UpdateInstall.Notice.Failed, failed.Notice);
        Assert.Equal("돌리지 못했습니다", failed.Failure);
        Assert.Equal(UpdateInstall.Notice.None, UpdateInstall.TakeNotice(store, "0.2.0").Notice);
    }

    private static void Save(SettingsStore store, string json)
    {
        using var document = System.Text.Json.JsonDocument.Parse(json);
        Assert.True(store.Save(document.RootElement));
    }

    private static string Feed(string? digest)
    {
        var asset = digest is null
            ? $$"""{"name":"{{ReleaseFeed.InstallerName("v0.2.0")}}","browser_download_url":"{{Download}}"}"""
            : $$"""{"name":"{{ReleaseFeed.InstallerName("v0.2.0")}}","browser_download_url":"{{Download}}","digest":"sha256:{{digest}}"}""";
        return $$"""
            {"tag_name":"v0.2.0","draft":false,"prerelease":false,
             "html_url":"https://github.com/ddiiwoong/madi/releases/tag/v0.2.0","assets":[{{asset}}]}
            """;
    }

    /// <summary>가짜 전송 — 한 번 넘겨 주고 바이트를 준다. 물어 온 주소를 적어 둔다.</summary>
    private sealed class Transport : HttpMessageHandler
    {
        public Uri? Redirect { get; init; }
        public byte[] Body { get; init; } = [];
        public long? DeclaredLength { get; init; }
        public HttpStatusCode Status { get; init; } = HttpStatusCode.OK;
        public List<Uri> Asked { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Asked.Add(request.RequestUri!);
            if (Redirect is { } next && Asked.Count == 1)
            {
                var moved = new HttpResponseMessage(HttpStatusCode.Found);
                moved.Headers.Location = next;
                return Task.FromResult(moved);
            }
            var response = new HttpResponseMessage(Status) { Content = new ByteArrayContent(Body) };
            response.Content.Headers.ContentLength = DeclaredLength ?? Body.Length;
            return Task.FromResult(response);
        }
    }
}
