using System.IO;

namespace Madi;

/// <summary>
/// 저장하지 않은 문서에 붙여 넣어 잠시 둔 그림(<c>Pasted Images</c>) 가운데 <b>치울 것</b>을 고른다. macOS판
/// <c>StagedImageCleanup</c>을 옮겼다. 순수 계산이다 — 파일을 지우는 일은 <see cref="Sweep"/>가 한다.
///
/// <para>
/// 치우는 그림: 폴더에 들어온 지 <see cref="MaxAge"/>가 지났고, <b>어느 글에도 이름이 나오지 않는</b> 것. 글은 열린 문서와 최근 문서다.
/// 이름(<c>image-20261108-225639.png</c>)은 붙여 넣은 시각으로 지어 겹치지 않으므로 이름이 나오면 그 글이 가리킨다고 본다 —
/// 아니어도 남길 뿐이다(덜 치우는 쪽으로 틀린다).
/// </para>
///
/// <para>
/// 날짜는 <b>폴더에 들어온 날</b>(<c>CreationTimeUtc</c>)이다. 파일의 고친 날은 쓰지 않는다 — 끌어놓은 파일은 원래 날짜를 지닌 채
/// 복사되어 오늘 붙인 그림이 일주일 전 것으로 보였다(macOS판에서 실측).
/// </para>
/// </summary>
public static class StagedImageCleanup
{
    /// <summary>이만큼 지난 것만 치운다.</summary>
    public static readonly TimeSpan MaxAge = TimeSpan.FromDays(30);

    public readonly record struct StagedFile(string Path, DateTime Added);

    /// <summary>치울 파일들.</summary>
    public static List<string> Expired(IEnumerable<StagedFile> files, IEnumerable<string> texts, DateTime now,
                                       TimeSpan? maxAge = null)
    {
        var age = maxAge ?? MaxAge;
        var old = files.Where(file => now - file.Added >= age).ToList();
        if (old.Count == 0) return [];
        var all = texts.ToList();
        return old.Where(file =>
        {
            var name = System.IO.Path.GetFileName(file.Path);
            var forms = new HashSet<string>([name, ImageAttachment.EncodedPath(name), Uri.EscapeDataString(name)]);
            return !all.Any(text => forms.Any(form => text.Contains(form, StringComparison.Ordinal)));
        }).Select(file => file.Path).ToList();
    }

    /// <summary>
    /// 잠시 두는 폴더를 한 번 치운다 — 고른 파일을 지운다. 폴더가 없으면 아무것도 하지 않는다. 지우다 막히면(다른 프로그램이 열고
    /// 있음) 그 파일만 두고 넘어간다 — 치우기가 앱을 멈추게 하면 안 된다.
    /// </summary>
    public static int Sweep(string folder, IEnumerable<string> texts, DateTime now)
    {
        if (!Directory.Exists(folder)) return 0;
        var files = new List<StagedFile>();
        foreach (var path in Directory.EnumerateFiles(folder))
        {
            if (!ImageAttachment.IsImage(path)) continue;
            files.Add(new StagedFile(path, File.GetCreationTimeUtc(path)));
        }
        var swept = 0;
        foreach (var path in Expired(files, texts, now))
        {
            try
            {
                File.Delete(path);
                swept++;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                // 다른 프로그램이 열고 있다 — 다음에 치운다.
            }
        }
        return swept;
    }
}
