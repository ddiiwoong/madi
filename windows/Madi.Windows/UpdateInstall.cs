using System.IO;
using Microsoft.Win32;

namespace Madi;

/// <summary>
/// 받아서 확인을 마친 새 판 하나 — 설치 파일이 <c>%LOCALAPPDATA%\Madi\Updates\</c>에 있다.
/// </summary>
/// <param name="Version">받아 둔 판.</param>
/// <param name="Tag">그 판의 태그(<c>v0.1.7</c>) — 릴리스 페이지를 여는 데 쓴다.</param>
/// <param name="Installer">설치 파일의 전체 경로.</param>
public sealed record PreparedUpdate(ReleaseVersion Version, string Tag, string Installer)
{
    /// <summary>
    /// 사람이 '지금 설치'를 누른 때. 저절로 받아 둔 것은 <see cref="DateTimeOffset.MinValue"/>다 — 끌 때 바꿔 넣고 다시 켜지
    /// 않는다(사용자가 끄려고 끈 것이다).
    /// </summary>
    public DateTimeOffset RequestedAt { get; init; } = DateTimeOffset.MinValue;

    /// <summary>설치가 끝나면 마디를 다시 켤지 — 누른 지 <see cref="UpdateInstall.RelaunchWindow"/> 안에 꺼졌으면.</summary>
    public bool Relaunches(DateTimeOffset now) => now - RequestedAt < UpdateInstall.RelaunchWindow;
}

/// <summary>바꿔 넣을 수 없는 까닭 — 그때는 전처럼 알리고 받는 페이지만 연다.</summary>
public enum UpdateBlocker
{
    None,
    /// <summary>Microsoft Store판(MSIX) — Store가 업데이트한다. 여기까지 오지 않는다(메뉴에도 없다).</summary>
    Packaged,
    /// <summary>설치 파일로 깔지 않았다(압축 파일을 풀어 쓰는 마디) — 설치 파일은 다른 자리에 깔아 두 벌이 된다.</summary>
    NotInstalled,
    /// <summary>GitHub가 그 파일의 SHA-256을 적어 두지 않았다 — 받은 것이 온전한지 가릴 길이 없다.</summary>
    NoDigest,
}

/// <summary>
/// 받아 둔 설치 파일을 돌리는 규칙 — 자리, 인수, 설치 파일로 깐 마디인지.
///
/// <b>서명은 없다</b>(Authenticode 인증서가 없다). 받은 파일이 진짜인지는 <b>github.com의 이 저장소 릴리스에서 받았고, GitHub가
/// 그 파일에 적어 둔 SHA-256과 같다</b>는 것으로만 가린다 — 릴리스 페이지에서 사람이 직접 받는 것과 같은 수준이다. 처음 돌릴 때
/// SmartScreen이 묻는 것도 그대로다(조용히 돌리므로 사람에게는 보이지 않는다).
/// </summary>
public static class UpdateInstall
{
    /// <summary><c>installer/Madi.iss</c>의 <c>AppId</c>.</summary>
    public const string AppId = "6F0D6A52-3C1B-4E5B-9D7A-2A9E1C4B8F31";

    /// <summary>Inno Setup이 남기는 지우기 항목 — 사용자별 설치라 HKCU에 있다(관리자로 깔면 HKLM).</summary>
    public static readonly string UninstallKey =
        $@"Software\Microsoft\Windows\CurrentVersion\Uninstall\{{{AppId}}}_is1";

    /// <summary>
    /// 설치가 끝나면 마디를 다시 켜라 — <c>Madi.iss</c>의 <c>[Run]</c> 항목이 이 인수가 있을 때만 켠다. 사람이 설치 파일을
    /// 그냥 실행할 때는 전처럼 마지막 화면의 '마디 켜기'다.
    /// </summary>
    public const string RelaunchParameter = "/relaunch=1";

    /// <summary>'지금 설치'를 누른 뒤 이만큼 안에 꺼지면 설치한 다음 다시 켠다(macOS판과 같다).</summary>
    public static readonly TimeSpan RelaunchWindow = TimeSpan.FromMinutes(5);

    /// <summary>
    /// 조용히 깔 인수(Inno Setup 6 — <c>jrsoftware.org/inno-setup/documentation/topic_setupcmdline.htm</c>).
    /// <list type="bullet">
    /// <item><c>/VERYSILENT /SUPPRESSMSGBOXES /SP-</c> — 창도 물음도 없이</item>
    /// <item><c>/NORESTART</c> — 컴퓨터를 다시 켜지 않는다</item>
    /// <item><c>/CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS</c> — 끌 때 돌리므로 닫을 것이 없지만, 남은 마디가 있으면
    /// 반쯤 깔린 채로 끝나지 않게 닫는다(한 번만 켜기라 사람의 다른 마디는 없다)</item>
    /// <item><c>/NORESTARTAPPLICATIONS</c> — 설치 프로그램이 닫은 것을 저절로 다시 켜지 않는다. 다시 켜는 것은
    /// <see cref="RelaunchParameter"/>로 우리가 정한다</item>
    /// <item><c>/LOG=…</c> — 실패했을 때 까닭이 남는다(다음에 켤 때 알린다)</item>
    /// </list>
    /// 인수는 <c>ArgumentList</c>로 하나씩 넘긴다 — 빈칸이 든 경로는 Windows가 따옴표로 감싼다.
    /// </summary>
    public static string[] Arguments(string logPath, bool relaunch)
    {
        string[] fixedArguments =
        [
            "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-",
            "/CLOSEAPPLICATIONS", "/FORCECLOSEAPPLICATIONS", "/NORESTARTAPPLICATIONS",
            $"/LOG={logPath}",
        ];
        return relaunch ? [.. fixedArguments, RelaunchParameter] : fixedArguments;
    }

    /// <summary>받아 두는 곳 — 설정(<c>%APPDATA%</c>)과 달리 떠다니는 프로필에 실리지 않게 <c>%LOCALAPPDATA%</c>에.</summary>
    public static string Folder =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Madi", "Updates");

    public static string LogPath(string folder) => Path.Combine(folder, "install.log");

    /// <summary>받다가 만 파일의 꼬리 — 다 받아 해시가 맞을 때만 이 꼬리를 뗀다.</summary>
    public const string PartialSuffix = ".partial";

    /// <summary>
    /// 지울 것 — 받아 둔 폴더에서 <paramref name="keep"/>만 남긴다(켤 때는 <c>null</c>로 다 지운다: 해시를 다시 견줄 수 없는
    /// 파일을 돌리지 않는다). 기록(<c>install.log</c>)은 남긴다.
    /// </summary>
    public static IEnumerable<string> Stale(IEnumerable<string> names, string? keep) =>
        names.Where(name => !string.Equals(name, "install.log", StringComparison.OrdinalIgnoreCase)
                            && !string.Equals(name, keep, StringComparison.OrdinalIgnoreCase));

    /// <summary>받아 둔 폴더를 치운다. 지우지 못한 것은 넘어간다(다음에 다시 해 본다).</summary>
    public static void Sweep(string folder, string? keep = null)
    {
        string[] names;
        try
        {
            names = Directory.Exists(folder) ? Directory.GetFiles(folder).Select(Path.GetFileName).OfType<string>().ToArray() : [];
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return;
        }
        foreach (var name in Stale(names, keep))
        {
            try
            {
                File.Delete(Path.Combine(folder, name));
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                // 쓰는 중이거나 권한이 없다 — 다음에.
            }
        }
    }

    /// <summary>
    /// 설치 파일로 깐 마디인가 — Inno Setup이 적어 둔 <c>InstallLocation</c>이 지금 실행 파일의 폴더와 같은 자리인가.
    /// 압축 파일(<c>Madi-windows-x64</c>)을 풀어 쓰는 마디는 다르다: 설치 파일은 <c>%LOCALAPPDATA%\Programs\Madi</c>에 깔아
    /// 마디가 두 벌이 되고, 지금 켜진 것은 바뀌지 않는다. 그래서 그때는 바꿔 넣지 않고 받는 페이지만 연다.
    /// </summary>
    public static bool IsSameFolder(string? installLocation, string? executableFolder)
    {
        var installed = Normalize(installLocation);
        var running = Normalize(executableFolder);
        return installed is not null && running is not null
            && string.Equals(installed, running, StringComparison.OrdinalIgnoreCase);
    }

    private static string? Normalize(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        try
        {
            return Path.TrimEndingDirectorySeparator(Path.GetFullPath(path.Trim()));
        }
        catch (Exception error) when (error is ArgumentException or NotSupportedException or PathTooLongException or IOException)
        {
            return null;
        }
    }

    /// <summary>레지스트리에 적힌 깐 자리. HKCU(사용자별 설치)를 먼저, 없으면 HKLM.</summary>
    public static string? InstallLocation()
    {
        foreach (var root in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            try
            {
                using var key = root.OpenSubKey(UninstallKey);
                if (key?.GetValue("InstallLocation") is string value && value.Trim().Length > 0) return value;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.Security.SecurityException)
            {
                // 읽을 수 없다 — 깐 것이 아닌 것으로 본다(받는 페이지만 연다).
            }
        }
        return null;
    }

    /// <summary>지금 켜진 마디가 설치 파일로 깐 것인가.</summary>
    public static bool IsInstalled() => !PackageIdentity.IsPackaged && IsSameFolder(InstallLocation(), AppContext.BaseDirectory);

    /// <summary>바꿔 넣을 수 없는 까닭. 없으면 <see cref="UpdateBlocker.None"/>.</summary>
    public static UpdateBlocker BlockerFor(AvailableRelease release, bool installed, bool packaged)
    {
        if (packaged) return UpdateBlocker.Packaged;
        if (!installed) return UpdateBlocker.NotInstalled;
        if (release.Installer is null || release.InstallerSha256 is null) return UpdateBlocker.NoDigest;
        return UpdateBlocker.None;
    }

    /// <summary>그 까닭을 사람에게 — 받는 페이지를 여는 창에 붙인다.</summary>
    public static string Explain(UpdateBlocker blocker) => blocker switch
    {
        UpdateBlocker.Packaged => "Microsoft Store판은 Store가 업데이트합니다.",
        UpdateBlocker.NotInstalled =>
            "이 마디는 설치 파일로 깔지 않아(압축 파일을 풀어 쓰는 마디) 바꿔 넣지 않습니다. 받는 페이지를 열까요?",
        UpdateBlocker.NoDigest =>
            "GitHub가 이 판의 설치 파일에 체크섬을 적어 두지 않아 받은 것을 확인할 수 없습니다. 받는 페이지를 열까요?",
        _ => "",
    };

    /// <summary>다음에 켤 때 알릴 것 — <see cref="TakeNotice"/>.</summary>
    public enum Notice
    {
        /// <summary>알릴 것이 없다.</summary>
        None,
        /// <summary>끌 때 바꿔 넣었고, 적어 둔 그 판으로 켜졌다.</summary>
        Installed,
        /// <summary>적어 둔 판이 아니거나 설치 프로그램을 돌리지 못했다 — 들어가지 못했다.</summary>
        Failed,
    }

    /// <summary>
    /// 지난번 끌 때의 결과를 꺼내고 <b>그 자리에서 지운다</b> — 켤 때 한 번만 알린다(두 번째 호출은
    /// <see cref="Notice.None"/>). <paramref name="current"/>는 지금 켜진 판: 적어 둔 판과 같으면 들어간 것이고, 다르면
    /// 설치가 끝나지 못한 것이다(사람이 멈췄다 · 설치 프로그램이 실패했다).
    /// </summary>
    public static (Notice Notice, string? Version, string? Failure) TakeNotice(SettingsStore store, string current)
    {
        var installed = store.HostText("installedUpdate");
        var failure = store.HostText("updateInstallFailure");
        if (installed is null && failure is null) return (Notice.None, null, null);
        store.SetHostText("installedUpdate", null);
        store.SetHostText("updateInstallFailure", null);
        var notice = failure is null && installed == current ? Notice.Installed : Notice.Failed;
        return (notice, installed, failure);
    }

    /// <summary>
    /// 끄기를 취소했다(저장 묻기에서 취소) — 받아 둔 것을 어떻게 할지.
    /// <list type="bullet">
    /// <item>'지금 설치'가 시킨 닫기가 아니면(<see cref="RelaunchWindow"/> 밖) 그대로 — 사람이 그냥 창을 닫다 취소한 것이다</item>
    /// <item>'지금 설치'였고 자동 업데이트가 켜져 있으면 다음에 끌 때 들어간다. 그때는 다시 켜지 않는다(<c>RequestedAt</c>을 되돌린다)</item>
    /// <item>'지금 설치'였고 자동 업데이트가 꺼져 있으면 사람이 그만둔 것이니 받아 둔 것도 버린다(<c>null</c>)</item>
    /// </list>
    /// </summary>
    public static PreparedUpdate? AfterCancel(PreparedUpdate? pending, bool automatic, DateTimeOffset now)
    {
        if (pending is null || !pending.Relaunches(now)) return pending;
        return automatic ? pending with { RequestedAt = DateTimeOffset.MinValue } : null;
    }
}
