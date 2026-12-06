using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Media.Imaging;

namespace Madi;

/// <summary>
/// 클립보드에서 그림을 꺼낸다 — 복사한 그림 <b>파일</b>(CF_HDROP)이 먼저고, 없으면 그림 <b>데이터</b>(화면 캡처 · 브라우저의
/// '이미지 복사')를 PNG 바이트로.
///
/// <para>
/// <b>왜 껍데기가 읽는가.</b> 편집기(WebView2)도 붙여넣기 이벤트에서 그림을 받을 수 있지만, 거기에는 <b>파일의 경로가 없다</b>
/// (브라우저가 주지 않는다). 경로가 없으면 문서 폴더 안에 이미 있는 그림도 다시 복사하게 되고(macOS판은 그 자리를 가리킨다),
/// 같은 그림을 두 번 붙이면 <c>사진-2.png</c>가 생긴다. 그래서 <b>무엇을 붙일지 정하는 일</b>은 편집기가(글이냐 그림이냐 —
/// HTML · 글이 거기 있다, <c>core/imagepaste.ts</c>), <b>클립보드를 읽고 파일을 쓰는 일</b>은 껍데기가 한다.
/// </para>
///
/// <para>
/// 그림 데이터는 <c>"PNG"</c> 꼴을 먼저 본다 — Chromium · Firefox가 그 꼴을 함께 둔다. 없으면 CF_DIB를 PNG로 다시 적는다
/// (그림판 · 캡처 도구). CF_DIB만 있는 32비트 그림은 WPF가 투명도를 잘못 읽는 일이 있어 PNG 꼴을 먼저 쓴다.
/// </para>
/// </summary>
public static class ImageClipboard
{
    /// <summary>클립보드에서 꺼낸 것 — 그림 파일들의 경로, 또는 PNG 바이트.</summary>
    public readonly record struct Found(IReadOnlyList<string> Files, byte[]? Png)
    {
        public bool IsEmpty => Files.Count == 0 && Png is null;
    }

    public static Found Empty => new([], null);

    /// <summary>
    /// 지금 클립보드의 그림. 다른 프로그램이 클립보드를 쓰고 있으면 잠깐씩 쉬며 다시 읽는다(합쳐 0.4초까지).
    /// WPF의 읽기는 OLE 클립보드를 쓴다 — <c>TextClipboard</c>가 Win32로 바로 <b>쓰는</b> 까닭(건네줄 때 멈추는 문제)은
    /// 읽기에는 없다.
    /// </summary>
    public static Found Read()
    {
        for (var attempt = 0; attempt < 20; attempt++)
        {
            try
            {
                return ReadOnce();
            }
            catch (Exception error) when (error is COMException or ExternalException)
            {
                Thread.Sleep(20);
            }
        }
        return Empty;
    }

    private static Found ReadOnce()
    {
        var data = Clipboard.GetDataObject();
        if (data is null) return Empty;

        // 1. 복사한 파일 — 그림만 받는다. 그림이 아닌 파일이 섞이면 그림 붙여넣기가 아니다(문서를 복사한 것이다).
        if (data.GetDataPresent(DataFormats.FileDrop) && data.GetData(DataFormats.FileDrop) is string[] paths && paths.Length > 0)
        {
            return paths.All(ImageAttachment.IsImage) ? new Found(paths, null) : Empty;
        }

        // 2. `"PNG"` 꼴 — 브라우저가 둔 것. 스트림 그대로 쓴다(다시 적지 않는다).
        if (data.GetDataPresent("PNG") && data.GetData("PNG") is MemoryStream png && png.Length > 0)
        {
            return new Found([], png.ToArray());
        }

        // 3. CF_DIB — PNG로 다시 적는다.
        if (data.GetDataPresent(DataFormats.Bitmap) && data.GetData(DataFormats.Bitmap) is BitmapSource bitmap)
        {
            return new Found([], EncodePng(bitmap));
        }
        return Empty;
    }

    public static byte[] EncodePng(BitmapSource bitmap)
    {
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var stream = new MemoryStream();
        encoder.Save(stream);
        return stream.ToArray();
    }
}
