using System.Globalization;
using System.IO;
using System.Text;

namespace Madi;

/// <summary>
/// 끌어놓거나 붙여 넣은 그림을 문서에 넣는 규칙 — 어디에 두고, 무엇이라 적는가. macOS판 <c>ImageAttachment</c>를 그대로 옮겼다.
///
/// <para>
/// <b>그림은 문서 옆의 <c>&lt;문서 이름&gt;.assets</c> 폴더에 복사한다</b>(Typora와 같은 자리). 문서와 그림이 한 곳에 모이므로 폴더째
/// 옮기기 쉽고, 문서마다 폴더가 따로라 다른 문서의 그림과 이름이 부딪히지 않는다. 문서 폴더 <b>안에 이미 있는</b> 그림은 복사하지 않고
/// 그 자리를 가리킨다 — 같은 파일이 두 벌 생기면 어느 쪽을 고쳐야 하는지 알 수 없다.
/// </para>
///
/// <para>파일을 다루지 않는다(그건 <c>ImageImport</c>가 한다). 여기는 이름과 경로와 글만 계산한다.</para>
/// </summary>
public static class ImageAttachment
{
    /// <summary>그림으로 받는 확장자 — 편집기의 <c>core/imagepaste.ts</c>의 것과 같아야 한다.</summary>
    public static readonly IReadOnlySet<string> ImageExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp", "svg",
    };

    public static bool IsImage(string path)
    {
        var extension = Path.GetExtension(path);
        return extension.Length > 1 && ImageExtensions.Contains(extension[1..]);
    }

    /// <summary>문서의 그림 폴더 — <c>노트.md</c> 옆의 <c>노트.assets</c>.</summary>
    public static string AssetsFolder(string document)
    {
        var folder = Path.GetDirectoryName(Path.GetFullPath(document)) ?? Path.GetFullPath(document);
        return Path.Combine(folder, Path.GetFileNameWithoutExtension(document) + ".assets");
    }

    /// <summary>폴더 안에서 겹치지 않는 파일 자리. 이미 있으면 <c>이름-2.png</c>, <c>이름-3.png</c> …</summary>
    public static string UniquePath(string fileName, string folder, Func<string, bool> taken)
    {
        var first = Path.Combine(folder, fileName);
        if (!taken(first)) return first;
        var stem = Path.GetFileNameWithoutExtension(fileName);
        var extension = Path.GetExtension(fileName);
        for (var number = 2; ; number++)
        {
            var candidate = Path.Combine(folder, $"{stem}-{number}{extension}");
            if (!taken(candidate)) return candidate;
        }
    }

    /// <summary>
    /// 문서 폴더 기준의 상대 경로(마크다운에 적는 꼴이므로 <c>/</c>로 잇는다). 문서 폴더 밖이면 null.
    ///
    /// <para>
    /// 경로를 정규화한 뒤 견준다. Windows의 파일 이름은 대소문자를 가리지 않으므로 그렇게 견주고, 이름이 같은 말로 시작하는 옆
    /// 폴더(<c>글</c>과 <c>글자</c>)를 안으로 읽지 않게 폴더 구분 글자까지 붙여 본다.
    /// </para>
    /// </summary>
    public static string? RelativePath(string file, string document)
    {
        var folder = Path.GetDirectoryName(Path.GetFullPath(document));
        if (folder is null) return null;
        var prefix = folder.EndsWith(Path.DirectorySeparatorChar) ? folder : folder + Path.DirectorySeparatorChar;
        var target = Path.GetFullPath(file);
        if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || target.Length == prefix.Length) return null;
        return target[prefix.Length..].Replace(Path.DirectorySeparatorChar, '/');
    }

    /// <summary>
    /// 마크다운에 적을 경로. 링크 주소를 깨뜨리는 글자만 퍼센트 인코딩한다 — 공백, 괄호, 꺾쇠, <c>%</c> 자신. 한글 같은 글자는
    /// 그대로 둔다(읽을 수 있어야 하고, 렌더러가 받는다). 마디의 그림 경로 풀이(<c>core/image.ts</c>)가 인코딩을 다시 푼다.
    /// </summary>
    public static string EncodedPath(string path)
    {
        var text = new StringBuilder(path.Length);
        foreach (var character in path)
        {
            switch (character)
            {
                case '%': text.Append("%25"); break;
                case ' ': text.Append("%20"); break;
                case '(': text.Append("%28"); break;
                case ')': text.Append("%29"); break;
                case '<': text.Append("%3C"); break;
                case '>': text.Append("%3E"); break;
                case '\t': text.Append("%09"); break;
                default: text.Append(character); break;
            }
        }
        return text.ToString();
    }

    /// <summary>그림의 대체 글 — 확장자를 뗀 파일 이름. 대체 글을 깨뜨리는 대괄호는 뺀다.</summary>
    public static string AltText(string fileName) =>
        Path.GetFileNameWithoutExtension(fileName).Replace("[", "").Replace("]", "");

    /// <summary><c>![대체 글](경로)</c> 한 줄.</summary>
    public static string Markdown(string fileName, string path) => $"![{AltText(fileName)}]({EncodedPath(path)})";

    /// <summary>
    /// 붙여 넣은 그림(파일이 아닌 그림 데이터)의 이름 — <c>image-20261105-165012.png</c>. 달력 · 숫자는 늘 그레고리력 · 아라비아
    /// 숫자로(macOS판도 그렇게 짓는다) — 파일 이름이 이 PC의 지역 설정에 따라 달라지면 안 된다.
    /// </summary>
    public static string PastedImageName(DateTime date) =>
        "image-" + date.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture) + ".png";
}
