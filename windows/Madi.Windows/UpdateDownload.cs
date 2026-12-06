using System.IO;
using System.Net.Http;

namespace Madi;

/// <summary>
/// 새 판의 설치 파일을 받아 확인한다 — 받는 주소는 <see cref="ReleaseFeed"/>가 이미 github.com의 이 저장소 릴리스인지 보았고,
/// 받는 길에서는 <b>지나가는 곳마다</b> 다시 본다(<see cref="HashedDownload"/>).
///
/// 받기 규칙 자체는 <see cref="HashedDownload"/>에 있다 — 번역 모델도 같은 길로 받는다. 여기 남은 것은 설치 파일의 한계
/// (크기 · 시간)와 오류 갈래다. 서명은 보지 않는다(없다) — 체크섬이 가리는 것은 "github.com의 이 저장소 릴리스에 있는 그 파일"이다.
/// </summary>
public static class UpdateDownload
{
    /// <summary>설치 파일은 20MB 남짓이다 — 이보다 크면 받지 않는다.</summary>
    public const long MaxBytes = 200L * 1024 * 1024;

    public static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);

    /// <summary>넘겨 주는 곳을 따라가는 횟수 — 실제로는 한 번이다.</summary>
    public const int MaxHops = 5;

    /// <summary>받기가 지나갈 수 있는 곳.</summary>
    public static readonly string[] AllowedHosts = HashedDownload.GithubHosts;

    public sealed class Failure(string message) : Exception(message);

    private static HashedDownload.Limits Limits => new(MaxBytes, Timeout, MaxHops, AllowedHosts);

    /// <summary>지나갈 수 있는 주소인가 — https, 기본 포트, 로그인 정보 없이, 위 세 곳 가운데 하나.</summary>
    public static bool IsAllowedHop(Uri url) => HashedDownload.IsAllowedHop(url, AllowedHosts);

    /// <summary>넘겨 주는 곳을 풀어 본다 — 상대 주소도 받는다. 지나갈 수 없는 곳이면 <c>null</c>.</summary>
    public static Uri? NextHop(Uri from, Uri? location) => HashedDownload.NextHop(from, location, AllowedHosts);

    /// <summary>
    /// 받아서 확인까지. 끝나면 설치 파일의 전체 경로를 돌려준다. 받다가 틀어지면 <see cref="Failure"/>를 던지고 받던 것을 지운다.
    /// 설치 파일의 크기는 판마다 다르므로 앱에 적어 두지 않는다 — 체크섬만 본다(GitHub가 릴리스에 적어 둔 값).
    /// </summary>
    /// <param name="transport">시험이 넣는 가짜 전송(<c>Madi.Windows.Tests</c>). null이면 진짜.</param>
    public static Task<string> FetchAsync(Uri url, string expectedSha256, string folder, string fileName,
        string userAgentVersion, CancellationToken token = default, HttpMessageHandler? transport = null) =>
        HashedDownload.FetchAsync(url, expectedSha256, expectedBytes: null, folder, fileName, userAgentVersion,
            Limits, message => new Failure(message), progress: null, token, transport);

    public static string Sha256(string path) => HashedDownload.Sha256(path);
}
