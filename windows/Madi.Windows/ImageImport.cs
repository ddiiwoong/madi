using System.IO;
using System.Security.Cryptography;

namespace Madi;

/// <summary>
/// 끌어놓거나 붙여 넣은 그림을 문서 옆에 두고, 그 자리를 가리키는 마크다운 줄을 돌려준다. macOS판 <c>ImageImporter</c>를 옮겼다.
/// 자리와 이름의 규칙은 <see cref="ImageAttachment"/>에 있다.
///
/// <para>
/// <c>DocumentPath</c>가 null이면 아직 저장하지 않은 문서다 — 그림을 <see cref="StagingFolder"/>에 두고 절대 경로로 적는다.
/// 문서를 처음 저장하면 편집기가 그 그림들을 문서 옆으로 들이고 경로를 고친다(<see cref="Adopt"/>).
/// </para>
/// </summary>
public sealed class ImageImport
{
    /// <summary>저장한 문서. null이면 저장하지 않은 문서.</summary>
    public string? DocumentPath { get; }

    private readonly string? staging;

    public ImageImport(string? documentPath, string? staging = null)
    {
        DocumentPath = documentPath;
        this.staging = staging ?? (documentPath is null ? StagingFolder : null);
    }

    /// <summary>
    /// 저장하지 않은 문서의 그림을 잠시 두는 폴더 — macOS판의 <c>~/Library/Application Support/Madi/Pasted Images</c> 자리.
    /// 설정(<c>%APPDATA%\Madi</c>)과 달리 <c>%LOCALAPPDATA%</c>에 둔다: 회사 PC의 떠다니는 프로필(roaming)에 그림이 실려
    /// 로그인이 느려지지 않게, 그리고 이것은 다른 PC로 따라갈 것이 아니라 이 PC에서 곧 문서 옆으로 옮겨 갈 임시 파일이다.
    /// </summary>
    public static string StagingFolder =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Madi", "Pasted Images");

    /// <summary>
    /// 파일 하나를 들여 놓은 자리. 문서 폴더 안이면 복사하지 않고 그 자리 그대로, 밖이면 그림 폴더에 복사한 자리.
    /// 그림 폴더에 <b>같은 내용의</b> 파일이 이미 있으면 그것을 쓴다 — 같은 그림을 두 번 끌어놓아 <c>사진-2.png</c>가 생기지 않게.
    /// </summary>
    public string ImportFile(string source)
    {
        source = Path.GetFullPath(source);
        if (DocumentPath is { } document && ImageAttachment.RelativePath(source, document) is not null) return source;
        var folder = CreateAssetsFolder();
        var destination = ImageAttachment.UniquePath(Path.GetFileName(source), folder,
            candidate => File.Exists(candidate) && !SameContents(candidate, source));
        if (!File.Exists(destination)) File.Copy(source, destination);
        return destination;
    }

    /// <summary>파일이 아닌 그림(화면 캡처, 다른 앱에서 복사한 그림). PNG로 적는다.</summary>
    public string ImportPng(byte[] png, DateTime date)
    {
        var folder = CreateAssetsFolder();
        var destination = ImageAttachment.UniquePath(ImageAttachment.PastedImageName(date), folder, File.Exists);
        using (var stream = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            stream.Write(png);
            stream.Flush(flushToDisk: true);
        }
        return destination;
    }

    /// <summary>마크다운에 적을 경로 — 문서 폴더 안이면 상대, 밖(잠시 둔 그림)이면 절대.</summary>
    public string PathFor(string file) =>
        (DocumentPath is { } document ? ImageAttachment.RelativePath(file, document) : null) ?? file;

    /// <summary><c>![대체 글](경로)</c> 한 줄.</summary>
    public string Line(string file) => ImageAttachment.Markdown(Path.GetFileName(file), PathFor(file));

    /// <summary>파일을 들여 놓고 넣을 줄. 그림이 아니면 null — 부르는 쪽이 문서로 연다.</summary>
    public string? LineForFile(string source)
    {
        if (!ImageAttachment.IsImage(source)) return null;
        return Line(ImportFile(source));
    }

    /// <summary>
    /// 잠시 둔 그림(<see cref="StagingFolder"/> 안의 파일)을 처음 저장한 문서 옆으로 들이고, 마크다운에 적을 새 경로를 돌려준다.
    /// 그림은 <b>옮기지 않고 복사한다</b> — 편집기가 이 고침을 실행 취소하면 링크가 임시 폴더를 다시 가리키는데, 그때 그림이 없으면
    /// 깨진다. 임시 폴더의 그림은 그대로 남고 오래되면 치운다(<see cref="StagedImageCleanup"/>).
    /// </summary>
    public string? Adopt(string staged)
    {
        if (DocumentPath is null || !IsStaged(staged) || !File.Exists(staged)) return null;
        return ImageAttachment.EncodedPath(PathFor(ImportFile(staged)));
    }

    /// <summary>이 경로가 잠시 두는 폴더 안인가 — 아무 절대 경로나 문서 옆으로 복사하지 않게.</summary>
    public bool IsStaged(string path)
    {
        if (staging is null) return false;
        try
        {
            var root = Path.GetFullPath(staging);
            var prefix = root.EndsWith(Path.DirectorySeparatorChar) ? root : root + Path.DirectorySeparatorChar;
            return Path.GetFullPath(path).StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception error) when (error is ArgumentException or NotSupportedException or PathTooLongException)
        {
            return false;
        }
    }

    private string CreateAssetsFolder()
    {
        var folder = DocumentPath is { } document
            ? ImageAttachment.AssetsFolder(document)
            : staging ?? throw new InvalidOperationException("그림을 둘 폴더가 없습니다");
        Directory.CreateDirectory(folder);
        return folder;
    }

    /// <summary>두 파일의 내용이 같은가 — 길이부터, 같으면 SHA-256으로.</summary>
    private static bool SameContents(string left, string right)
    {
        try
        {
            if (new FileInfo(left).Length != new FileInfo(right).Length) return false;
            return Hash(left).AsSpan().SequenceEqual(Hash(right));
        }
        catch (IOException)
        {
            return false;
        }
    }

    private static byte[] Hash(string path)
    {
        using var stream = DiskBaseline.OpenShared(path);
        return SHA256.HashData(stream);
    }
}
