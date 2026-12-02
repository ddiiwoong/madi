using System.IO;
using System.Security.Cryptography;
using Madi;
using Xunit;

namespace Madi.Tests;

/// <summary>
/// 그림 넣기의 규칙 — 자리, 이름, 경로, 넣는 줄. macOS판 <c>ImageAttachmentTests</c>의 사례를 옮겼다. 클립보드에서 글이냐
/// 그림이냐를 가르는 규칙과 넣는 자리는 편집기의 시험(<c>windows/editor/test/imagepaste.test.ts</c>)에 있다.
/// </summary>
public sealed class ImageAttachmentTests
{
    [Fact]
    public void AssetsFolderSitsNextToTheDocument()
    {
        Assert.Equal(@"C:\글\회의 메모.assets", ImageAttachment.AssetsFolder(@"C:\글\회의 메모.md"));
    }

    [Fact]
    public void UniquePathCountsUpPastTakenNames()
    {
        var taken = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { @"C:\a\사진.png", @"C:\a\사진-2.png" };
        Assert.Equal(@"C:\a\사진-3.png", ImageAttachment.UniquePath("사진.png", @"C:\a", taken.Contains));
        Assert.Equal(@"C:\a\새.png", ImageAttachment.UniquePath("새.png", @"C:\a", _ => false));
    }

    [Fact]
    public void RelativePathOnlyInsideTheDocumentFolder()
    {
        const string document = @"C:\글\노트.md";
        Assert.Equal("그림/a.png", ImageAttachment.RelativePath(@"C:\글\그림\a.png", document));
        Assert.Null(ImageAttachment.RelativePath(@"C:\다른\a.png", document));
        Assert.Null(ImageAttachment.RelativePath(@"C:\글자\a.png", document));
        Assert.Null(ImageAttachment.RelativePath(@"C:\글", document));
    }

    [Fact]
    public void RelativePathIgnoresLetterCase()
    {
        // Windows의 파일 이름은 대소문자를 가리지 않는다 — 같은 폴더를 밖으로 읽으면 쓸데없이 복사한다.
        Assert.Equal("a.png", ImageAttachment.RelativePath(@"C:\글\a.png", @"c:\글\노트.md"));
    }

    [Fact]
    public void EncodedPathEscapesOnlyWhatBreaksALink()
    {
        Assert.Equal("회의%20메모.assets/사진%20%281%29.png",
                     ImageAttachment.EncodedPath("회의 메모.assets/사진 (1).png"));
        Assert.Equal("100%25.png", ImageAttachment.EncodedPath("100%.png"));
    }

    [Fact]
    public void EncodedPathRoundTripsThroughTheImageResolver()
    {
        const string document = @"C:\글\회의 메모.md";
        var path = ImageAttachment.EncodedPath("회의 메모.assets/사진 (1) 100%.png");
        // 편집기가 인코딩을 풀어(`core/image.ts`) 껍데기에 넘긴다 — 그 결과를 여기서 흉내 낸다.
        var decoded = Uri.UnescapeDataString(path);
        Assert.Equal(@"C:\글\회의 메모.assets\사진 (1) 100%.png",
                     ImageFiles.Resolve(decoded, document, @"C:\Users\마디"));
    }

    [Fact]
    public void MarkdownLineUsesTheFileNameAsAltText()
    {
        Assert.Equal("![초안 표](a.assets/[초안]%20표.png)",
                     ImageAttachment.Markdown("[초안] 표.png", "a.assets/[초안] 표.png"));
    }

    [Fact]
    public void PastedImageNameIsATimestamp()
    {
        Assert.Equal("image-20261026-073320.png", ImageAttachment.PastedImageName(new DateTime(2026, 10, 26, 7, 33, 20)));
    }

    [Fact]
    public void ImageExtensionsMatchTheEditorsList()
    {
        // 편집기(`core/imagepaste.ts`)의 목록과 같아야 한다 — 한쪽만 늘리면 끌어다 놓은 파일이 문서로 열린다.
        var editor = File.ReadAllText(EditorSource("src/core/imagepaste.ts"));
        var start = editor.IndexOf("imageExtensions = new Set(", StringComparison.Ordinal);
        Assert.True(start > 0, "편집기의 목록을 찾지 못했다 — 이름이 바뀌었으면 이 시험도 함께 고친다");
        var open = editor.IndexOf('[', start) + 1;
        var listed = editor[open..editor.IndexOf(']', open)];
        var names = listed.Split(',').Select(part => part.Trim().Trim('"')).Where(part => part.Length > 0).ToHashSet();
        Assert.Equal(ImageAttachment.ImageExtensions.OrderBy(name => name, StringComparer.Ordinal),
                     names.OrderBy(name => name, StringComparer.Ordinal));
    }

    /// <summary>시험이 도는 폴더에서 편집기 소스까지 — 빌드 산출물은 <c>windows/Madi.Windows.Tests/bin/…</c> 안에 있다.</summary>
    internal static string EditorSource(string relative)
    {
        var folder = new DirectoryInfo(AppContext.BaseDirectory);
        while (folder is not null && !Directory.Exists(Path.Combine(folder.FullName, "editor", "src")))
        {
            folder = folder.Parent;
        }
        Assert.NotNull(folder);
        return Path.Combine(folder!.FullName, "editor", relative);
    }
}

public sealed class ImageImportTests : IDisposable
{
    private readonly string folder = Path.Combine(Path.GetTempPath(), "madi-images-" + Guid.NewGuid().ToString("N"));

    public ImageImportTests() => Directory.CreateDirectory(folder);

    public void Dispose()
    {
        try
        {
            Directory.Delete(folder, recursive: true);
        }
        catch (IOException)
        {
            // 시험 뒤 치우기는 실패해도 괜찮다.
        }
    }

    /// <summary>2×2 PNG — 실제 PNG 바이트(머리 글자가 맞다).</summary>
    private static readonly byte[] Png = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAACZgbYnAAAAEUlEQVR4nGP4z8DAwMDAwAAABQABKZ6rTQAAAABJRU5ErkJggg==");

    private static string[] Names(string directory) =>
        Directory.GetFiles(directory).Select(path => Path.GetFileName(path)!).Order(StringComparer.Ordinal).ToArray();

    private string Write(string relative, byte[]? bytes = null)
    {
        var path = Path.Combine(folder, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllBytes(path, bytes ?? Png);
        return path;
    }

    [Fact]
    public void DroppedFileIsCopiedNextToTheDocument()
    {
        var picture = Write(@"밖\사진 1.png");
        var document = Path.Combine(folder, "글", "노트.md");
        Directory.CreateDirectory(Path.GetDirectoryName(document)!);
        var importer = new ImageImport(document);

        Assert.Equal("![사진 1](노트.assets/사진%201.png)", importer.LineForFile(picture));
        var copied = Path.Combine(folder, "글", "노트.assets", "사진 1.png");
        Assert.True(File.Exists(copied));

        // 같은 그림을 또 넣으면 같은 파일을 쓴다 — `사진-2.png`를 만들지 않는다.
        Assert.Equal("![사진 1](노트.assets/사진%201.png)", importer.LineForFile(picture));
        Assert.Equal(new[] { "사진 1.png" }, Names(Path.GetDirectoryName(copied)!));
    }

    [Fact]
    public void DifferentPictureWithTheSameNameGetsANewName()
    {
        // 두 그림은 문서 폴더 **밖**이어야 한다 — 안의 파일은 복사하지 않고 그 자리를 가리킨다(아래 시험).
        var first = Write(@"밖1\사진.png");
        var second = Write(@"밖2\사진.png", Png.Append((byte)0).ToArray());
        var document = Path.Combine(folder, "글", "노트.md");
        Directory.CreateDirectory(Path.GetDirectoryName(document)!);
        var importer = new ImageImport(document);
        Assert.Equal("![사진](노트.assets/사진.png)", importer.LineForFile(first));
        Assert.Equal("![사진-2](노트.assets/사진-2.png)", importer.LineForFile(second));
    }

    [Fact]
    public void FileInsideTheDocumentFolderIsNotCopied()
    {
        var picture = Write(@"그림\a.png");
        var document = Path.Combine(folder, "노트.md");
        Assert.Equal("![a](그림/a.png)", new ImageImport(document).LineForFile(picture));
        Assert.False(Directory.Exists(Path.Combine(folder, "노트.assets")));
    }

    [Fact]
    public void NonImageFileIsLeftToTheWindow()
    {
        var file = Write("표.csv", "a,b"u8.ToArray());
        Assert.Null(new ImageImport(Path.Combine(folder, "노트.md")).LineForFile(file));
    }

    [Fact]
    public void PastedImageDataIsWrittenAsPng()
    {
        var document = Path.Combine(folder, "노트.md");
        var date = new DateTime(2026, 10, 26, 7, 33, 20);
        var importer = new ImageImport(document);
        var written = importer.ImportPng(Png, date);
        Assert.Equal("image-20261026-073320.png", Path.GetFileName(written));
        Assert.Equal("![image-20261026-073320](노트.assets/image-20261026-073320.png)", importer.Line(written));
        Assert.Equal(Png, File.ReadAllBytes(written));

        // 같은 시각에 두 번 붙이면 둘째는 이름을 바꿔 쓴다 — 첫째를 덮지 않는다.
        var again = importer.ImportPng(Png, date);
        Assert.Equal("image-20261026-073320-2.png", Path.GetFileName(again));
    }

    [Fact]
    public void UnsavedDocumentStagesThePastedImage()
    {
        var staging = Path.Combine(folder, "Pasted Images");
        var importer = new ImageImport(null, staging);
        var written = importer.ImportPng(Png, new DateTime(2026, 10, 26, 7, 33, 20));
        Assert.Equal(Path.Combine(staging, "image-20261026-073320.png"), written);
        // 절대 경로로 적는다 — 저장하기 전에도 그림이 보인다(껍데기가 그 경로를 푼다).
        Assert.Equal($"![image-20261026-073320]({ImageAttachment.EncodedPath(written)})", importer.Line(written));
        Assert.Equal(written, ImageFiles.Resolve(written, null, folder));
    }

    [Fact]
    public void FirstSaveAdoptsStagedImagesNextToTheDocument()
    {
        var staging = Path.Combine(folder, "Pasted Images");
        Directory.CreateDirectory(staging);
        var staged = Path.Combine(staging, "image-1.png");
        File.WriteAllBytes(staged, Png);
        var document = Path.Combine(folder, "글", "새 노트.md");
        Directory.CreateDirectory(Path.GetDirectoryName(document)!);
        var importer = new ImageImport(document, staging);

        Assert.Equal("새%20노트.assets/image-1.png", importer.Adopt(staged));
        Assert.True(File.Exists(Path.Combine(folder, "글", "새 노트.assets", "image-1.png")));
        // 옮기지 않고 복사한다 — 편집기가 이 고침을 실행 취소하면 링크가 임시 폴더를 다시 가리킨다.
        Assert.True(File.Exists(staged));
    }

    [Fact]
    public void AdoptRefusesPathsOutsideTheStagingFolder()
    {
        var staging = Path.Combine(folder, "Pasted Images");
        Directory.CreateDirectory(staging);
        var outside = Write(@"다른 곳\b.png");
        var document = Path.Combine(folder, "노트.md");
        var importer = new ImageImport(document, staging);
        Assert.Null(importer.Adopt(outside));
        Assert.Null(importer.Adopt(Path.Combine(staging, "없는 그림.png")));
        Assert.False(Directory.Exists(Path.Combine(folder, "노트.assets")));
    }

    [Fact]
    public void AdoptNeedsASavedDocument()
    {
        var staging = Path.Combine(folder, "Pasted Images");
        Directory.CreateDirectory(staging);
        var staged = Path.Combine(staging, "image-1.png");
        File.WriteAllBytes(staged, Png);
        Assert.Null(new ImageImport(null, staging).Adopt(staged));
    }

    [Fact]
    public void StagedImagesAreSweptOnlyWhenOldAndUnreferenced()
    {
        var now = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);
        var old = now - StagedImageCleanup.MaxAge - TimeSpan.FromDays(1);
        const string korean = "image-쓰는 것.png";
        var files = new[]
        {
            new StagedImageCleanup.StagedFile(@"C:\s\image-old.png", old),
            new StagedImageCleanup.StagedFile(@"C:\s\image-used.png", old),
            new StagedImageCleanup.StagedFile(@"C:\s\" + korean, old),
            new StagedImageCleanup.StagedFile(@"C:\s\image-new.png", now - TimeSpan.FromDays(1)),
        };
        // 퍼센트 인코딩한 이름으로 적힌 링크도 찾는다 — 마디가 적는 꼴(공백만)과 브라우저가 적는 꼴(모두)이 다르다.
        Assert.NotEqual(korean, Uri.EscapeDataString(korean));
        Assert.NotEqual(korean, ImageAttachment.EncodedPath(korean));
        var texts = new[] { "![a](C:/s/image-used.png)", $"![b](C:/s/{Uri.EscapeDataString(korean)})" };
        Assert.Equal(new[] { @"C:\s\image-old.png" }, StagedImageCleanup.Expired(files, texts, now));
        // 망가뜨려 보기의 기준선 — 아무것도 가리키지 않으면 오래된 셋이 모두 치울 것이다(새것은 남는다).
        Assert.Equal(3, StagedImageCleanup.Expired(files, [], now).Count);
    }

    [Fact]
    public void SweepDeletesTheChosenFilesAndLeavesTheRest()
    {
        var staging = Path.Combine(folder, "Pasted Images");
        Directory.CreateDirectory(staging);
        var old = Path.Combine(staging, "image-old.png");
        var used = Path.Combine(staging, "image-used.png");
        var notAnImage = Path.Combine(staging, "메모.txt");
        foreach (var path in new[] { old, used }) File.WriteAllBytes(path, Png);
        File.WriteAllText(notAnImage, "x");
        var now = DateTime.UtcNow;
        foreach (var path in new[] { old, used, notAnImage }) File.SetCreationTimeUtc(path, now - TimeSpan.FromDays(60));

        Assert.Equal(1, StagedImageCleanup.Sweep(staging, new[] { $"![a]({used.Replace('\\', '/')})" }, now));
        Assert.False(File.Exists(old));
        Assert.True(File.Exists(used));
        Assert.True(File.Exists(notAnImage), "그림이 아닌 파일은 건드리지 않는다");
        Assert.Equal(0, StagedImageCleanup.Sweep(Path.Combine(folder, "없는 폴더"), Array.Empty<string>(), now));
    }

    [Fact]
    public void StagingFolderIsUnderLocalAppData()
    {
        // 떠다니는 프로필(%APPDATA%)에 그림이 실려 로그인이 느려지지 않게 — 설정과 다른 자리다.
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        Assert.Equal(Path.Combine(local, "Madi", "Pasted Images"), ImageImport.StagingFolder);
        Assert.True(new ImageImport(null, ImageImport.StagingFolder).IsStaged(Path.Combine(ImageImport.StagingFolder, "a.png")));
        Assert.False(new ImageImport(null, ImageImport.StagingFolder).IsStaged(Path.Combine(local, "Madi", "a.png")));
    }

    [Fact]
    public void StagedImagesLoadByTheirAbsolutePath()
    {
        // 잠시 둔 그림은 절대 경로로 적힌다 — 그 경로가 풀리고 읽혀야 저장하기 전에도 그림이 보인다. 절대 경로를 받는 것은
        // 전부터의 규칙이고(문서에 `C:\…`로 적은 그림), 지키는 것은 그림 확장자와 크기 한도다(`ImageFiles`).
        var staging = Path.Combine(folder, "Pasted Images");
        var written = new ImageImport(null, staging).ImportPng(Png, DateTime.Now);
        var dataUrl = ImageFiles.Load(written, null, folder);
        Assert.StartsWith("data:image/png;base64,", dataUrl);
        Assert.Equal(Convert.ToBase64String(Png), dataUrl["data:image/png;base64,".Length..]);
    }

    [Fact]
    public void SameContentsIsJudgedByBytesNotByName()
    {
        // 내용이 같은지는 길이와 SHA-256으로 본다 — 이름이 같아도 내용이 다르면 새 이름을 쓴다(위 시험)와 짝이다.
        var first = Write(@"밖1\x.png");
        var second = Write(@"밖2\x.png");
        Assert.Equal(SHA256.HashData(File.ReadAllBytes(first)), SHA256.HashData(File.ReadAllBytes(second)));
        var document = Path.Combine(folder, "글", "노트.md");
        Directory.CreateDirectory(Path.GetDirectoryName(document)!);
        var importer = new ImageImport(document);
        Assert.Equal("![x](노트.assets/x.png)", importer.LineForFile(first));
        Assert.Equal("![x](노트.assets/x.png)", importer.LineForFile(second));
        Assert.Equal(new[] { "x.png" }, Names(Path.Combine(folder, "글", "노트.assets")));
    }
}
