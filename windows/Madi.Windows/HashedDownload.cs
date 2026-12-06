using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace Madi;

/// <summary>
/// github.com의 이 저장소 릴리스에서 파일 하나를 받아 <b>적어 둔 SHA-256과 크기가 맞을 때만</b> 남긴다.
///
/// 두 곳이 쓴다 — 새 판의 설치 파일(<see cref="UpdateDownload"/>)과 번역 모델(<see cref="TranslationModels"/>). 전에는 받기
/// 길이 업데이트 쪽에만 있었고, 번역 모델을 넣을 때 그것을 복사하면 리디렉트 허용 목록 · 크기 상한 · <c>.partial</c> 같은
/// 규칙이 두 벌이 되어 한쪽만 고치는 일이 생긴다. 그래서 규칙을 여기 한 곳에 두고 둘이 나눠 쓴다.
///
/// 차례: <c>&lt;이름&gt;.partial</c>로 받는다 → 받으면서 SHA-256을 센다 → 적어 둔 값과 같을 때만 꼬리를 떼 남긴다. 다르면 지운다.
/// <b>넘겨 주는 곳마다 다시 본다</b> — GitHub는 받기 주소를 저장소 밖의 파일 서버로 넘긴다.
/// </summary>
public static class HashedDownload
{
    /// <summary>
    /// 받기가 지나갈 수 있는 곳. 2026-12-04에 실제로 재 보았다 — 릴리스의 받기 주소는
    /// <c>release-assets.githubusercontent.com</c> 한 곳으로만 넘어간다. <c>objects.githubusercontent.com</c>은 GitHub가 전에
    /// 쓰던 자리로, 옛 판을 받을 때 나올 수 있어 함께 둔다. 이 밖의 곳으로 넘기면 받지 않는다.
    /// </summary>
    public static readonly string[] GithubHosts =
    [
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
    ];

    /// <summary>한 번 받기의 한계 — 크기 · 시간 · 넘겨 주는 횟수 · 지나갈 수 있는 곳.</summary>
    public sealed record Limits(long MaxBytes, TimeSpan Timeout, int MaxHops, IReadOnlyList<string> AllowedHosts);

    /// <summary>지나갈 수 있는 주소인가 — https, 기본 포트, 로그인 정보 없이, 허용한 곳 가운데 하나.</summary>
    public static bool IsAllowedHop(Uri url, IReadOnlyList<string> hosts) =>
        url.Scheme == Uri.UriSchemeHttps && url.IsDefaultPort && url.UserInfo.Length == 0
        && hosts.Contains(url.Host, StringComparer.OrdinalIgnoreCase);

    /// <summary>넘겨 주는 곳을 풀어 본다 — 상대 주소도 받는다. 지나갈 수 없는 곳이면 <c>null</c>.</summary>
    public static Uri? NextHop(Uri from, Uri? location, IReadOnlyList<string> hosts) =>
        location is null ? null
        : Uri.TryCreate(from, location, out var next) && IsAllowedHop(next, hosts) ? next
        : null;

    private static bool IsRedirect(HttpStatusCode code) =>
        code is HttpStatusCode.MovedPermanently or HttpStatusCode.Found or HttpStatusCode.SeeOther
             or HttpStatusCode.TemporaryRedirect or HttpStatusCode.PermanentRedirect;

    /// <summary>
    /// 받아서 확인까지. 끝나면 받은 파일의 전체 경로를 돌려준다. 받다가 틀어지면 <paramref name="fail"/>이 만든 오류를 던지고
    /// 받던 것을 지운다.
    /// </summary>
    /// <param name="expectedBytes">앱에 적어 둔 크기. null이면 크기는 보지 않는다(설치 파일은 판마다 다르다).</param>
    /// <param name="fail">부르는 쪽의 오류 갈래 — 업데이트와 번역이 각자의 것을 쓴다.</param>
    /// <param name="progress">받은 바이트 수. 진행 창이 읽는다.</param>
    /// <param name="transport">시험이 넣는 가짜 전송. 어느 쪽이든 <see cref="IsAllowedHop"/>은 똑같이 거친다.</param>
    public static async Task<string> FetchAsync(Uri url, string expectedSha256, long? expectedBytes, string folder,
        string fileName, string userAgentVersion, Limits limits, Func<string, Exception> fail,
        IProgress<long>? progress = null, CancellationToken token = default, HttpMessageHandler? transport = null)
    {
        if (!IsAllowedHop(url, limits.AllowedHosts)) throw fail($"받을 수 있는 주소가 아닙니다: {url.Host}");
        Directory.CreateDirectory(folder);
        var partial = Path.Combine(folder, fileName + UpdateInstall.PartialSuffix);
        var target = Path.Combine(folder, fileName);
        try
        {
            var actual = await WriteAsync(url, partial, expectedBytes, userAgentVersion, limits, fail, progress, transport, token);
            if (!string.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase))
            {
                throw fail($"받은 파일이 적어 둔 체크섬과 다릅니다: {fileName}");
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
    private static async Task<string> WriteAsync(Uri url, string partial, long? expectedBytes, string userAgentVersion,
        Limits limits, Func<string, Exception> fail, IProgress<long>? progress, HttpMessageHandler? transport,
        CancellationToken token)
    {
        using var client = new HttpClient(transport ?? new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false },
            disposeHandler: transport is null) { Timeout = limits.Timeout };
        for (var hop = 0; ; hop++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            request.Headers.UserAgent.Add(new ProductInfoHeaderValue("Madi-Windows", userAgentVersion));
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/octet-stream"));
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
            if (IsRedirect(response.StatusCode))
            {
                if (hop >= limits.MaxHops) throw fail("넘겨 주는 곳이 너무 많습니다");
                // 넘겨 준 곳도 허용한 곳이어야 한다 — 주소는 적지 않는다(받기 주소에 한 번 쓰는 서명이 붙어 있다).
                url = NextHop(url, response.Headers.Location, limits.AllowedHosts)
                      ?? throw fail($"받을 수 있는 주소가 아닙니다: {response.Headers.Location?.Host ?? "(없음)"}");
                continue;
            }
            if (response.StatusCode != HttpStatusCode.OK) throw fail($"HTTP {(int)response.StatusCode}");
            var declared = response.Content.Headers.ContentLength;
            if (declared > limits.MaxBytes) throw fail($"받을 파일이 너무 큽니다: {declared}바이트");
            // 앱에 크기를 적어 둔 파일(번역 모델)은 **받기 전에** 가린다 — 다른 파일을 받아 끝까지 읽고 버릴 이유가 없다.
            if (expectedBytes is { } wanted && declared is { } said && said != wanted)
            {
                throw fail($"받을 파일의 크기가 적어 둔 것과 다릅니다: {said}/{wanted}바이트");
            }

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
                if (written > limits.MaxBytes) throw fail($"받을 파일이 너무 큽니다: {written}바이트 넘음");
                hasher.AppendData(buffer, 0, read);
                await file.WriteAsync(buffer.AsMemory(0, read), token);
                progress?.Report(written);
            }
            if (declared is { } expected && written != expected) throw fail($"다 받지 못했습니다: {written}/{expected}바이트");
            if (expectedBytes is { } size && written != size) throw fail($"받은 크기가 적어 둔 것과 다릅니다: {written}/{size}바이트");
            if (written == 0) throw fail("빈 파일을 받았습니다");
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
