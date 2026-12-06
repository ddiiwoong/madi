using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Madi;

/// <summary>
/// 기기 안 번역에 쓰는 모델 — 어떤 방향에 어떤 파일이 들고, 그것이 이 PC에 있는가, 없으면 어떻게 받는가.
///
/// 목록은 손으로 적지 않는다. <c>windows/translation-models.json</c> 하나뿐이고 <b>껍데기와 편집기가 같은 파일을 읽는다</b>
/// (편집기는 <c>src/core/translation/models.ts</c>). 언어를 늘릴 때는 그 JSON에 줄만 더하고 코드는 고치지 않는다.
///
/// 크기와 SHA-256은 앱에 <b>고정해 넣는다</b> — 받은 릴리스가 적어 둔 digest를 믿지 않는다. 릴리스가 바뀌어도 앱이 받는
/// 바이트는 바뀌지 않아야 한다.
///
/// 받는 길은 설치 파일과 같다(<see cref="HashedDownload"/>) — 리디렉트 허용 목록 · 크기 상한 · <c>.partial</c> · SHA-256.
/// 자리는 <c>%LOCALAPPDATA%\Madi\Translation\&lt;릴리스&gt;\&lt;방향&gt;\</c>이고, 편집기는 <b>그 폴더만</b> 읽을 수 있다
/// (<see cref="MainWindow"/>의 <c>translation-models</c> 길).
/// </summary>
public static class TranslationModels
{
    public sealed record ModelFile(
        [property: JsonPropertyName("role")] string Role,
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("bytes")] long Bytes,
        [property: JsonPropertyName("sha256")] string Sha256);

    public sealed record ModelDirection(
        [property: JsonPropertyName("source")] string Source,
        [property: JsonPropertyName("target")] string Target,
        [property: JsonPropertyName("folder")] string Folder,
        [property: JsonPropertyName("files")] IReadOnlyList<ModelFile> Files)
    {
        public string Label => $"{Source}→{Target}";
        public long TotalBytes => Files.Sum(file => file.Bytes);
    }

    private sealed record Catalog(
        [property: JsonPropertyName("release")] string Release,
        [property: JsonPropertyName("baseUrl")] string BaseUrl,
        [property: JsonPropertyName("directions")] IReadOnlyList<ModelDirection> Directions);

    /// <summary>모델이 올라가 있는 릴리스의 태그. 받는 자리의 폴더 이름도 이것이다 — 모델이 바뀌면 폴더가 달라진다.</summary>
    public static string Release => Loaded.Release;

    public static Uri BaseUrl => new(Loaded.BaseUrl);

    /// <summary>마디가 모델을 가지고 있는 방향들. 이번 판은 한↔영 둘이다.</summary>
    public static IReadOnlyList<ModelDirection> Directions => Loaded.Directions;

    /// <summary>한 방향의 모델 셋이 다 받아지지 않았으면 그 방향은 번역할 수 없다.</summary>
    public const long MaxBytes = 400L * 1024 * 1024;

    public static readonly TimeSpan Timeout = TimeSpan.FromMinutes(20);

    public sealed class Failure(string message) : Exception(message);

    private static Catalog? loaded;

    private static Catalog Loaded => loaded ??= Read();

    private static Catalog Read()
    {
        var assembly = typeof(TranslationModels).Assembly;
        using var stream = assembly.GetManifestResourceStream(ResourceName)
                           ?? throw new InvalidOperationException($"번역 모델 목록이 앱에 없습니다: {ResourceName}");
        return JsonSerializer.Deserialize<Catalog>(stream)
               ?? throw new InvalidOperationException("번역 모델 목록을 읽지 못했습니다");
    }

    internal const string ResourceName = "Madi.translation-models.json";

    public static ModelDirection? For(string source, string target) =>
        Directions.FirstOrDefault(direction =>
            string.Equals(direction.Source, source, StringComparison.OrdinalIgnoreCase)
            && string.Equals(direction.Target, target, StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// 모델을 두는 곳. MSIX에서는 <c>LocalApplicationData</c>가 꾸러미의 자기 자리로 바뀐다 — 같은 코드가 두 판에서 돈다.
    ///
    /// 폴더 이름에 릴리스 태그가 들어간다 — 모델이 바뀌면 폴더가 달라지므로 옛 모델로 번역하지 않는다.
    /// </summary>
    public static string Root => RootIn(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));

    /// <summary>자리를 정하는 규칙 하나 — 시험은 임시 폴더를 넣어 같은 규칙을 거친다(집 폴더에 쓰지 않게).</summary>
    public static string RootIn(string localAppData) => Path.Combine(localAppData, "Madi", "Translation", Release);

    public static string FolderFor(ModelDirection direction, string? root = null) =>
        Path.Combine(root ?? Root, direction.Folder);

    public static string PathFor(ModelDirection direction, ModelFile file, string? root = null) =>
        Path.Combine(FolderFor(direction, root), file.Name);

    /// <summary>
    /// 이 방향을 지금 번역할 수 있는가 — 파일 셋이 다 있고 <b>크기가 적어 둔 것과 같은가</b>.
    ///
    /// 켤 때마다 140MB를 다시 해싱하지 않는다(메뉴가 그만큼 늦는다). 해시는 <b>쓸 때</b> 센다 — 받으면서 세고 다르면 남기지
    /// 않으므로(<see cref="HashedDownload"/>), 여기 있는 파일은 이미 한 번 맞은 것이다. 크기 검사는 받다 끊긴 것과 사람이
    /// 다른 파일을 넣어 둔 것을 가린다.
    /// </summary>
    public static bool IsReady(ModelDirection direction, string? root = null) =>
        direction.Files.All(file =>
        {
            var info = new FileInfo(PathFor(direction, file, root));
            return info.Exists && info.Length == file.Bytes;
        });

    public static IReadOnlyList<ModelDirection> ReadyDirections(string? root = null) =>
        Directions.Where(direction => IsReady(direction, root)).ToList();

    /// <summary>사람에게 보일 크기 — "약 70MB".</summary>
    public static string SizeText(long bytes) => $"약 {Math.Round(bytes / 1024.0 / 1024.0)}MB";

    /// <summary>
    /// 한 방향의 모델 셋을 받는다. 이미 받아져 있으면 아무것도 하지 않는다(<see cref="IsReady"/>).
    ///
    /// 파일마다 <see cref="HashedDownload"/>를 거친다 — 크기와 SHA-256이 이 목록의 값과 같을 때만 남는다. 하나라도 틀리면
    /// <see cref="Failure"/>를 던지고, 그 방향은 받아지지 않은 채로 남는다(반쯤 받은 것으로 번역하지 않게).
    /// </summary>
    /// <param name="progress">0에서 1까지. 받은 바이트를 그 방향의 전체 크기로 나눈 값이다.</param>
    public static async Task FetchAsync(ModelDirection direction, string userAgentVersion,
        IProgress<double>? progress = null, CancellationToken token = default, HttpMessageHandler? transport = null,
        Uri? baseUrl = null, string? root = null)
    {
        if (IsReady(direction, root)) return;
        var folder = FolderFor(direction, root);
        var limits = new HashedDownload.Limits(MaxBytes, Timeout, UpdateDownload.MaxHops, HashedDownload.GithubHosts);
        var total = direction.TotalBytes;
        var share = new Share(progress, total);
        long done = 0;
        foreach (var file in direction.Files)
        {
            var path = PathFor(direction, file, root);
            // 이미 맞는 크기로 있으면 다시 받지 않는다 — 한 파일만 받다 끊겼을 때 처음부터 받지 않게.
            var existing = new FileInfo(path);
            if (existing.Exists && existing.Length == file.Bytes)
            {
                done += file.Bytes;
                share.Report(done);
                continue;
            }
            var url = new Uri(baseUrl ?? BaseUrl, file.Name);
            await HashedDownload.FetchAsync(url, file.Sha256, file.Bytes, folder, file.Name, userAgentVersion, limits,
                message => new Failure(message), share.Within(done), token, transport);
            done += file.Bytes;
            share.Report(done);
        }
    }

    /// <summary>
    /// 받은 바이트를 0에서 1까지의 몫으로 바꿔 알린다. <b>뒤로 가지 않는다.</b>
    ///
    /// 왜 <c>Progress&lt;T&gt;</c>를 쓰지 않는가(2026-12-06, 망가뜨려 보기 실행에서 봄): 그것은 핸들러를 스레드 풀에서 부르므로
    /// 파일 안의 바이트 보고가 "이 파일을 다 받았다" 뒤에 늦게 도착한다 — 진행 막대가 1까지 갔다가 0.875로 되돌아갔다. 여기서는
    /// 부르는 자리에서 바로 전하고, 지난 값보다 작은 것은 버린다.
    /// </summary>
    private sealed class Share(IProgress<double>? outer, long total)
    {
        private readonly object gate = new();
        private double highest;

        public void Report(long bytes)
        {
            if (outer is null || total <= 0) return;
            var fraction = Math.Clamp((double)bytes / total, 0, 1);
            lock (gate)
            {
                if (fraction <= highest) return;
                highest = fraction;
            }
            outer.Report(fraction);
        }

        /// <summary>한 파일의 받기 안에서 쓰는 받개 — 그 파일 앞까지 받은 바이트에 더해 센다.</summary>
        public IProgress<long> Within(long before) => new Offset(this, before);

        private sealed class Offset(Share share, long before) : IProgress<long>
        {
            public void Report(long bytes) => share.Report(before + bytes);
        }
    }

    /// <summary>
    /// 편집기가 묻는 <c>/translation-models/&lt;방향&gt;/&lt;이름&gt;</c>을 실제 파일로 바꾼다. 목록에 있는 **그 파일**만
    /// 돌려준다 — 폴더 이름과 파일 이름이 둘 다 목록과 같아야 한다.
    ///
    /// 왜 이렇게 좁히는가: 편집기 페이지는 남이 쓴 문서를 그리는 자리다. 그 페이지에 "이 폴더의 아무 파일"을 열어 주면
    /// 경로를 거슬러 올라가는 길(<c>..</c>) 하나만 뚫려도 집 폴더가 열린다. 이름을 **목록과 맞춰** 받으면 그런 길이 없다.
    /// </summary>
    public static string? ResolveRequest(string relativePath, string? root = null)
    {
        // 칸이 둘이어야 한다 — `<방향>/<이름>`. `..`은 아래의 이름 맞추기에서 걸리지만, 칸 수를 먼저 보아 길을 좁힌다.
        var parts = relativePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length != 2) return null;
        var direction = Directions.FirstOrDefault(candidate =>
            string.Equals(candidate.Folder, parts[0], StringComparison.Ordinal));
        var file = direction?.Files.FirstOrDefault(candidate => string.Equals(candidate.Name, parts[1], StringComparison.Ordinal));
        if (direction is null || file is null) return null;
        var path = PathFor(direction, file, root);
        return File.Exists(path) ? path : null;
    }
}
