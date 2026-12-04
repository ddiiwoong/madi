using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;

namespace Madi;

/// <summary>
/// 새 판 확인과 업데이트 — 켤 때와 켜 둔 동안 하루 한 번(설정 <c>checksForUpdates</c>, 기본 켜짐), 그리고
/// 도움말 ▸ 업데이트 확인…(묻는다 — 최신일 때와 실패했을 때도 알린다). 묻는 GET 하나를 보낸다(로그인 없는 GitHub API).
///
/// <b>자동 업데이트</b>(설정 <c>installsUpdatesAutomatically</c>, 기본 켜짐 — macOS판과 같다): 저절로 한 확인이 새 판을
/// 찾으면 묻지 않고 뒤에서 설치 파일을 받아 체크섬까지 확인해 두고, 마디를 <b>끌 때</b> 조용히 깐다(<see cref="InstallOnExit"/>).
/// 다시 켜지는 않는다 — 사용자가 끄려고 끈 것이다. 다음에 켜면 바뀐 판을 한 번 알린다. 뒤에서 받지 못하면 알리지 않고
/// 다음 날 다시 한다. 메뉴로 확인하면 늘 묻는다.
///
/// <b>서명은 없다</b>(Authenticode 인증서가 없다). 받은 파일이 진짜인지는 github.com의 이 저장소 릴리스에서 받았고 GitHub가
/// 그 파일에 적어 둔 SHA-256과 같다는 것으로 가린다 — 릴리스 페이지에서 사람이 직접 받는 것과 같은 수준이다
/// (<see cref="ReleaseFeed"/> · <see cref="UpdateDownload"/> · <see cref="UpdateInstall"/>). 압축 파일을 풀어 쓰는 마디와
/// Microsoft Store판(MSIX)은 바꿔 넣지 않고 전처럼 받는 페이지만 연다.
/// </summary>
public static class Updates
{
    public static ReleaseVersion Current { get; } =
        ReleaseVersion.Parse(typeof(Updates).Assembly.GetName().Version?.ToString(3)) ?? ReleaseVersion.Parse("0.0.0")!;

    private const string Title = "마디 업데이트";

    private static DispatcherTimer? timer;
    private static bool checking;
    private static PreparedUpdate? pending;
    private static ReleaseVersion? downloading;

    /// <summary>설치 파일을 돌리는 대신 — 확인 실행만(인수를 적어 두고 돌리지 않는다). 받는 주소의 규칙은 바꾸지 않는다.</summary>
    internal static Func<ProcessStartInfo, bool>? LaunchOverride { get; set; }

    /// <summary>받아 둔 새 판. 없으면 null.</summary>
    internal static PreparedUpdate? Pending => pending;

    /// <summary>확인 실행용 — 받아 둔 것을 정해 둔다.</summary>
    internal static void SetPendingForTesting(PreparedUpdate? value) => pending = value;

    /// <summary>자동 업데이트(받아 두고 끌 때 설치) — 기본 켜짐. 새 판 확인을 끄면 이것도 하지 않는다.</summary>
    public static bool Automatic => MainWindow.Store.FlagOr("installsUpdatesAutomatically", true);

    public static void CheckAtLaunch(Window owner)
    {
        Announce(owner);
        // 받아 둔 폴더는 비운다 — 지난번에 쓰지 못한 설치 파일은 체크섬을 다시 견줄 수 없으므로 돌리지 않는다.
        UpdateInstall.Sweep(UpdateInstall.Folder);
        if (Due()) _ = CheckAsync(owner, interactive: false);
        // 며칠씩 켜 두는 사람에게도 — 시간마다 차례인지 본다(확인은 하루 한 번).
        timer ??= new DispatcherTimer(TimeSpan.FromHours(1), DispatcherPriority.Background, (_, _) =>
        {
            if (Due() && MainWindow.OpenWindows.LastOrDefault() is { } window) _ = CheckAsync(window, interactive: false);
        }, owner.Dispatcher);
    }

    private static bool Due()
    {
        if (!MainWindow.Store.FlagOr("checksForUpdates", true)) return false;
        if (pending is not null || downloading is not null) return false;
        var last = DateTimeOffset.TryParse(MainWindow.Store.HostText("lastUpdateCheck"), CultureInfo.InvariantCulture,
            DateTimeStyles.RoundtripKind, out var parsed) ? parsed : (DateTimeOffset?)null;
        return ReleaseFeed.IsCheckDue(last, DateTimeOffset.UtcNow);
    }

    // MARK: 지난번 설치의 결과

    /// <summary>
    /// 지난번에 끌 때 깐 것을 한 번 알린다. 적어 둔 판으로 켜졌으면 '업데이트했습니다', 아니면 들어가지 못한 것이다
    /// (설치 프로그램이 실패했다 · 사람이 멈췄다) — 그때는 받는 페이지를 준다. 어느 쪽이든 적어 둔 것은 지운다(한 번만).
    /// </summary>
    private static void Announce(Window owner)
    {
        var (notice, version, failure) = UpdateInstall.TakeNotice(MainWindow.Store, Current.ToString());
        if (notice == UpdateInstall.Notice.Installed)
        {
            var answer = MessageBox.Show(owner,
                "지난번에 끌 때 새 판으로 바꿔 넣었습니다. 바뀐 점을 볼까요?\n\n" +
                "자동 업데이트는 도움말 ▸ 새 판을 자동으로 받아 끌 때 설치에서 끕니다.",
                $"마디를 업데이트했습니다 — {version}", MessageBoxButton.YesNo, MessageBoxImage.Information);
            if (answer == MessageBoxResult.Yes) OpenPage(TagPage(version!));
            return;
        }
        if (notice != UpdateInstall.Notice.Failed) return;
        var detail = failure is not null ? $"\n\n{failure}" : "";
        var wanted = version is not null ? $" (받아 둔 판: {version})" : "";
        var answer2 = MessageBox.Show(owner,
            $"지난번 업데이트가 끝나지 못했습니다{wanted}. 지금 켜진 것은 전의 판({Current})입니다.{detail}\n\n" +
            "받는 페이지를 열까요?",
            Title, MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (answer2 == MessageBoxResult.Yes) OpenPage(version is not null ? TagPage(version) : ReleasesPage);
    }

    private static string ReleasesPage => $"https://github.com/{ReleaseFeed.Repository}/releases";

    private static string TagPage(string version) => $"{ReleasesPage}/tag/v{version}";

    private static void OpenPage(string url) => Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });

    // MARK: 확인

    public static async Task CheckAsync(Window owner, bool interactive)
    {
        if (interactive && pending is { } ready)
        {
            OfferReady(owner, ready);
            return;
        }
        if (interactive && downloading is { } version)
        {
            MessageBox.Show(owner, $"마디 {version}을 받는 중입니다. 다 받으면 마디를 끌 때 깝니다.",
                Title, MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        if (checking || downloading is not null || pending is not null) return;
        checking = true;
        try
        {
            var release = await FetchAsync();
            MainWindow.Store.SetHostText("lastUpdateCheck", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
            if (release is null || !ReleaseFeed.IsNewer(release, Current))
            {
                if (!interactive) return;
                var latest = release is null ? "아직 낸 판이 없습니다"
                    : release.Installer is null ? $"마지막 판 {release.Version}에는 Windows판이 없습니다"
                    : $"마지막 판 {release.Version}";
                MessageBox.Show(owner, $"최신입니다 — 지금 {Current}. {latest}.", Title, MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }
            var blocker = UpdateInstall.BlockerFor(release, UpdateInstall.IsInstalled(), PackageIdentity.IsPackaged);
            if (blocker != UpdateBlocker.None)
            {
                OfferPage(owner, release, blocker);
                return;
            }
            // 저절로 한 확인이고 자동 업데이트가 켜져 있으면 묻지 않는다 — 뒤에서 받아 두고 끌 때 깐다.
            if (!interactive && Automatic) Start(release, owner: null, requested: false);
            else Offer(owner, release);
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException or ReleaseFeed.ParseError)
        {
            if (interactive)
            {
                MessageBox.Show(owner, $"새 판을 확인하지 못했습니다: {error.Message}", Title, MessageBoxButton.OK, MessageBoxImage.Warning);
            }
        }
        finally
        {
            checking = false;
        }
    }

    /// <summary>맨 마지막 판. 낸 판이 아직 없으면(404) null.</summary>
    private static async Task<AvailableRelease?> FetchAsync()
    {
        using var client = new HttpClient(new SocketsHttpHandler { UseCookies = false }) { Timeout = TimeSpan.FromSeconds(15) };
        using var request = new HttpRequestMessage(HttpMethod.Get, ReleaseFeed.LatestUrl);
        // GitHub API는 User-Agent가 없으면 받지 않는다.
        request.Headers.UserAgent.Add(new ProductInfoHeaderValue("Madi-Windows", Current.ToString()));
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
        using var response = await client.SendAsync(request);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        response.EnsureSuccessStatusCode();
        return ReleaseFeed.Parse(await response.Content.ReadAsStringAsync());
    }

    // MARK: 묻기

    /// <summary>바꿔 넣을 수 없다 — 전처럼 알리고 받는 페이지만 연다.</summary>
    private static void OfferPage(Window owner, AvailableRelease release, UpdateBlocker blocker)
    {
        var answer = MessageBox.Show(owner,
            $"마디 Windows판 {release.Version}이(가) 나왔습니다(지금 {Current}).\n\n{UpdateInstall.Explain(blocker)}",
            Title, MessageBoxButton.YesNo, MessageBoxImage.Information);
        if (answer == MessageBoxResult.Yes) OpenPage(release.Page.AbsoluteUri);
    }

    /// <summary>
    /// 새 판이 있다 — 지금 설치할지, 끌 때 설치할지, 나중에 할지. WPF의 메시지 창은 단추 이름을 고를 수 없어(예 · 아니요 ·
    /// 취소) 어느 단추가 무엇인지 글로 적는다.
    /// </summary>
    private static void Offer(Window owner, AvailableRelease release)
    {
        var answer = MessageBox.Show(owner,
            $"마디 Windows판 {release.Version}이(가) 나왔습니다(지금 {Current}).\n\n" +
            "[예] 지금 받아 설치하고 마디를 다시 엽니다 — 열어 둔 문서는 저장하고 닫습니다.\n" +
            "[아니요] 뒤에서 받아 두고 마디를 끌 때 조용히 설치합니다.\n" +
            "[취소] 나중에.",
            Title, MessageBoxButton.YesNoCancel, MessageBoxImage.Information);
        if (answer == MessageBoxResult.Yes) Start(release, owner, requested: true);
        else if (answer == MessageBoxResult.No) Start(release, owner: null, requested: false);
    }

    /// <summary>받아 둔 것이 있는데 메뉴로 확인했다 — 지금 설치할지, 끌 때 둘지.</summary>
    private static void OfferReady(Window owner, PreparedUpdate ready)
    {
        var answer = MessageBox.Show(owner,
            $"마디 {ready.Version}을 받아 두었습니다(지금 {Current}). 마디를 끌 때 설치합니다.\n\n" +
            "지금 설치하고 다시 열까요? 열어 둔 문서는 저장하고 닫습니다.",
            Title, MessageBoxButton.YesNo, MessageBoxImage.Information);
        if (answer != MessageBoxResult.Yes) return;
        pending = ready with { RequestedAt = DateTimeOffset.UtcNow };
        CloseAll();
    }

    // MARK: 받기

    private static void Start(AvailableRelease release, Window? owner, bool requested)
    {
        if (release.Installer is not { } url || release.InstallerSha256 is not { } digest) return;
        var folder = UpdateInstall.Folder;
        var name = ReleaseFeed.InstallerName(release.Tag);
        UpdateInstall.Sweep(folder, keep: name);
        var source = new CancellationTokenSource();
        downloading = release.Version;
        var progress = owner is null ? null : Progress.Show(owner, release.Version, () => source.Cancel());
        _ = RunAsync();

        async Task RunAsync()
        {
            try
            {
                var installer = await UpdateDownload.FetchAsync(url, digest, folder, name, Current.ToString(), source.Token);
                Finish();
                if (source.IsCancellationRequested)
                {
                    UpdateInstall.Sweep(folder);
                    return;
                }
                pending = new PreparedUpdate(release.Version, release.Tag, installer)
                {
                    RequestedAt = requested ? DateTimeOffset.UtcNow : DateTimeOffset.MinValue,
                };
                if (requested) CloseAll();
            }
            catch (Exception error) when (error is UpdateDownload.Failure or HttpRequestException or IOException
                                              or TaskCanceledException or OperationCanceledException)
            {
                var cancelled = source.IsCancellationRequested;
                Finish();
                UpdateInstall.Sweep(folder);
                // 저절로 받다 실패한 것은 알리지 않는다 — 다음 날 다시 한다.
                if (cancelled || owner is null) return;
                var answer = MessageBox.Show(owner, $"새 판을 받지 못했습니다: {error.Message}\n\n받는 페이지를 열까요?",
                    Title, MessageBoxButton.YesNo, MessageBoxImage.Warning);
                if (answer == MessageBoxResult.Yes) OpenPage(release.Page.AbsoluteUri);
            }
            finally
            {
                source.Dispose();
            }

            void Finish()
            {
                downloading = null;
                progress?.Done();
            }
        }
    }

    /// <summary>열린 창을 평소의 닫기 길로 닫는다 — 이름 있는 문서는 저장하고, 저장한 적 없는 문서는 묻는다.</summary>
    private static void CloseAll()
    {
        foreach (var window in MainWindow.OpenWindows.ToList()) window.Close();
    }

    /// <summary>
    /// 끄기를 취소했다(저장 묻기에서 취소) — <see cref="MainWindow"/>가 부른다. '지금 설치'가 시킨 닫기였으면 지금은 깔지
    /// 않는다(<see cref="UpdateInstall.AfterCancel"/>). 업데이트와 상관없는 닫기면 받아 둔 것은 그대로다.
    /// </summary>
    internal static void CloseCancelled()
    {
        var next = UpdateInstall.AfterCancel(pending, Automatic, DateTimeOffset.UtcNow);
        if (next is null) UpdateInstall.Sweep(UpdateInstall.Folder);
        pending = next;
    }

    // MARK: 끌 때 설치

    /// <summary>
    /// 마지막 창이 닫혀 마디가 끝날 때(<see cref="Program"/>). 받아 둔 설치 파일을 조용히 돌리고 곧 끝난다 — 설치 프로그램은
    /// 따로 된 프로세스라 마디가 끝나도 이어 간다. '지금 설치'를 누른 지 5분 안이면 설치가 끝난 뒤 마디를 다시 켠다
    /// (<c>Madi.iss</c>의 <c>[Run]</c> 항목이 <see cref="UpdateInstall.RelaunchParameter"/>가 있을 때만 켠다).
    ///
    /// 끄는 중이라 결과를 알릴 수 없다 — 적어 두고 다음에 켤 때 알린다(<see cref="Announce"/>).
    /// </summary>
    public static void InstallOnExit(DateTimeOffset? now = null)
    {
        if (pending is not { } ready) return;
        pending = null;
        var relaunch = ready.Relaunches(now ?? DateTimeOffset.UtcNow);
        var folder = Path.GetDirectoryName(ready.Installer) ?? UpdateInstall.Folder;
        var info = new ProcessStartInfo(ready.Installer) { UseShellExecute = false, WorkingDirectory = folder };
        foreach (var argument in UpdateInstall.Arguments(UpdateInstall.LogPath(folder), relaunch)) info.ArgumentList.Add(argument);
        // 다시 켜면 켜진 판이 곧 보인다 — 알릴 것은 저절로 깐 것뿐이다. 들어가지 못했으면 다음에 켤 때 그 판이 아니라서 알려진다.
        if (!relaunch) MainWindow.Store.SetHostText("installedUpdate", ready.Version.ToString());
        try
        {
            if (LaunchOverride is { } hook)
            {
                hook(info);
                return;
            }
            Process.Start(info);
        }
        catch (Exception error) when (error is System.ComponentModel.Win32Exception or IOException or InvalidOperationException)
        {
            MainWindow.Store.SetHostText("installedUpdate", null);
            MainWindow.Store.SetHostText("updateInstallFailure", $"설치 프로그램을 돌리지 못했습니다: {error.Message}");
        }
    }

    /// <summary>받는 동안의 작은 창 — 사람이 '지금 설치'를 눌렀을 때만. 임자 창이 닫히면 함께 닫힌다.</summary>
    private sealed class Progress
    {
        private Window? window;

        public static Progress Show(Window owner, ReleaseVersion version, Action onCancel)
        {
            var text = new TextBlock { Text = $"마디 {version} 받는 중…", Margin = new Thickness(0, 0, 0, 10) };
            var bar = new ProgressBar { IsIndeterminate = true, Height = 6 };
            var stop = new Button { Content = "취소", Width = 80, Margin = new Thickness(0, 12, 0, 0), HorizontalAlignment = HorizontalAlignment.Right };
            var panel = new StackPanel { Margin = new Thickness(18) };
            panel.Children.Add(text);
            panel.Children.Add(bar);
            panel.Children.Add(stop);
            var shown = new Window
            {
                Title = Title,
                Content = panel,
                Owner = owner,
                Width = 360,
                SizeToContent = SizeToContent.Height,
                ResizeMode = ResizeMode.NoResize,
                ShowInTaskbar = false,
                WindowStartupLocation = WindowStartupLocation.CenterOwner,
            };
            var progress = new Progress { window = shown };
            stop.Click += (_, _) =>
            {
                onCancel();
                progress.Done();
            };
            shown.Show();
            return progress;
        }

        /// <summary>곧 닫는다 — 이 창이 남아 있으면 마지막 문서 창을 닫아도 마디가 끝나지 않는다(<c>OnLastWindowClose</c>).</summary>
        public void Done()
        {
            var shown = window;
            window = null;
            shown?.Close();
        }
    }
}
