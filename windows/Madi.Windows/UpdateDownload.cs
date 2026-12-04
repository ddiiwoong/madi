using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace Madi;

/// <summary>
/// 새 판의 설치 파일을 받아 확인한다 — 받는 주소는 <see cref="ReleaseFeed"/>가 이미 github.com의 이 저장소 릴리스인지 보았고,
/// 여기서는 <b>지나가는 곳마다</b> 다시 본다(GitHub는 받기 주소를 저장소 밖의 파일 서버로 넘긴다).
///
/// 차례: <c>&lt;이름&gt;.partial</c>로 받는다 → 받으면서 SHA-256을 센다 → GitHub가 적어 둔 값과 같을 때만 꼬리를 떼
/// 남긴다. 다르면 지운다. 서명은 보지 않는다(없다) — 체크섬이 가리는 것은 "github.com의 이 저장소 릴리스에 있는 그 파일"이다.
/// </summary>
public static class UpdateDownload
{
    /// <summary>설치 파일은 20MB 남짓이다 — 이보다 크면 받지 않는다.</summary>
    public const long MaxBytes = 200L * 1024 * 1024;

    public static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);

    /// <summary>넘겨 주는 곳을 따라가는 횟수 — 실제로는 한 번이다(아래).</summary>
    public const int MaxHops = 5;

    /// <summary>
    /// 받기가 지나갈 수 있는 곳. 2026-12-04에 실제로 재 보았다 —
    /// <c>github.com/ddiiwoong/madi/releases/download/v0.1.6/Madi-0.1.6-windows-x64-setup.exe</c>는
    /// <c>release-assets.githubusercontent.com</c> 한 곳으로만 넘어간다. <c>objects.githubusercontent.com</c>은 GitHub가 전에
    /// 쓰던 자리로, 옛 판을 받을 때 나올 수 있어 함께 둔다. 이 밖의 곳으로 넘기면 받지 않는다.
    /// </summary>
    public static readonly string[] AllowedHosts =
    [
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
    ];

    public sealed class Failure(string message) : Exception(message);

    /// <summary>지나갈 수 있는 주소인가 — https, 기본 포트, 로그인 정보 없이, 위 세 곳 가운데 하나.</summary>
    public static bool IsAllowedHop(Uri url) =>
        url.Scheme == Uri.UriSchemeHttps && url.IsDefaultPort && url.UserInfo.Length == 0
        && AllowedHosts.Contains(url.Host, StringComparer.OrdinalIgnoreCase);

    /// <summary>넘겨 주는 곳을 풀어 본다 — 상대 주소도 받는다. 지나갈 수 없는 곳이면 <c>null</c>.</summary>
    public static Uri? NextHop(Uri from, Uri? location) =>
        location is null ? null
        : Uri.TryCreate(from, location, out var next) && IsAllowedHop(next) ? next
        : null;

    private static bool IsRedirect(HttpStatusCode code) =>
        code is HttpStatusCode.MovedPermanently or HttpStatusCode.Found or HttpStatusCode.SeeOther
             or HttpStatusCode.TemporaryRedirect or HttpStatusCode.PermanentRedirect;

    /// <summary>
    /// 받아서 확인까지. 끝나면 설치 파일의 전체 경로를 돌려준다. 받다가 틀어지면 <see cref="Failure"/>를 던지고 받던 것을 지운다.
    /// </summary>
    /// <param name="transport">
    /// 시험이 넣는 가짜 전송(<c>Madi.Windows.Tests</c>). null이면 진짜 — 넘겨 주는 곳은 저절로 따라가지 않고 하나씩 본다.
    /// 어느 쪽이든 <see cref="IsAllowedHop"/>은 똑같이 거친다.
    /// </param>
    public static async Task<string> FetchAsync(Uri url, string expectedSha256, string folder, string fileName,
        string userAgentVersion, CancellationToken token = default, HttpMessageHandler? transport = null)
    {
        if (!IsAllowedHop(url)) throw new Failure($"받을 수 있는 주소가 아닙니다: {url.Host}");
        Directory.CreateDirectory(folder);
        var partial = Path.Combine(folder, fileName + UpdateInstall.PartialSuffix);
        var target = Path.Combine(folder, fileName);
        try
        {
            var actual = await WriteAsync(url, partial, userAgentVersion, transport, token);
            if (!string.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase))
            {
                throw new Failure("받은 파일이 GitHub가 적어 둔 체크섬과 다릅니다");
            }
            File.Move(partial, target, overwrite: true);
            return target;
        }
        catch
        {
            Delete(partial);
            throw;
        }
    }

    /// <summary>받아 쓰면서 SHA-256을 센다 — 다 쓴 뒤 다시 읽지 않는다.</summary>
    private static async Task<string> WriteAsync(Uri url, string partial, string userAgentVersion,
        HttpMessageHandler? transport, CancellationToken token)
    {
        using var client = new HttpClient(transport ?? new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false },
            disposeHandler: transport is null) { Timeout = Timeout };
        for (var hop = 0; ; hop++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            request.Headers.UserAgent.Add(new ProductInfoHeaderValue("Madi-Windows", userAgentVersion));
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/octet-stream"));
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
            if (IsRedirect(response.StatusCode))
            {
                if (hop >= MaxHops) throw new Failure("넘겨 주는 곳이 너무 많습니다");
                // 넘겨 준 곳도 허용한 곳이어야 한다 — 주소는 적지 않는다(받기 주소에 한 번 쓰는 서명이 붙어 있다).
                url = NextHop(url, response.Headers.Location)
                      ?? throw new Failure($"받을 수 있는 주소가 아닙니다: {response.Headers.Location?.Host ?? "(없음)"}");
                continue;
            }
            if (response.StatusCode != HttpStatusCode.OK) throw new Failure($"HTTP {(int)response.StatusCode}");
            var declared = response.Content.Headers.ContentLength;
            if (declared > MaxBytes) throw new Failure($"설치 파일이 너무 큽니다: {declared}바이트");

            Delete(partial);
            await using var source = await response.Content.ReadAsStreamAsync(token);
            await using var file = new FileStream(partial, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            using var hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[1 << 20];
            long written = 0;
            while (true)
            {
                var read = await source.ReadAsync(buffer, token);
                if (read == 0) break;
                written += read;
                if (written > MaxBytes) throw new Failure($"설치 파일이 너무 큽니다: {written}바이트 넘음");
                hasher.AppendData(buffer, 0, read);
                await file.WriteAsync(buffer.AsMemory(0, read), token);
            }
            if (declared is { } expected && written != expected) throw new Failure($"다 받지 못했습니다: {written}/{expected}바이트");
            if (written == 0) throw new Failure("빈 파일을 받았습니다");
            return Convert.ToHexStringLower(hasher.GetHashAndReset());
        }
    }

    public static string Sha256(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexStringLower(SHA256.HashData(stream));
    }

    private static void Delete(string path)
    {
        try
        {
            File.Delete(path);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // 다음에.
        }
    }
}
