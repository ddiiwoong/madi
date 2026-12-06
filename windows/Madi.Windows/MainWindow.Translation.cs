using System.IO;
using System.Net.Http;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Web.WebView2.Core;

namespace Madi;

/// <summary>
/// 번역에서 껍데기가 맡는 일 — 모델 받기(묻기 · 진행 · 취소)와, 받아 둔 모델을 편집기에 **그 폴더만** 열어 주는 길.
///
/// 번역 자체는 편집기 안에서 돈다(Bergamot wasm, <c>editor/translate.ts</c>). 문서는 PC 밖으로 나가지 않는다 — 네트워크로
/// 나가는 길은 여기, 모델 파일 받기뿐이고 그것도 사람이 받겠다고 한 뒤에만 한 번이다.
///
/// <b>모델을 어떻게 편집기에 열어 주는가</b> — 세 가지를 재서 골랐다(2026-12-06, CI의 확인 실행으로).
///
/// 1. <b>같은 출처의 길을 가로채기</b>(<c>https://app.madi/translation-models/…</c> + <see cref="CoreWebView2.WebResourceRequested"/>):
///    **되지 않는다.** 가상 호스트 매핑이 걸린 호스트의 요청은 그 매핑이 아래 단계에서 풀어 버려 이 사건이 아예 오지 않았다 —
///    확인 실행에서 "번역 길 …" 줄이 하나도 남지 않았고(실행 47616800944) 일꾼은 <c>TypeError: Failed to fetch</c>를 받았다.
///    같은 실행에서 wasm은 잘 실렸으므로(엔진 단계는 지났다) <b>일꾼의 fetch 자체는 매핑으로도 된다</b>는 것도 함께 알았다.
/// 2. <b>두 번째 가상 호스트</b>(<c>models.madi</c> → 그 폴더, <c>HostResourceAccessKind.Allow</c>): 되지만 CORS를 열려고
///    그 폴더를 **출처를 가리지 않고** 열게 된다.
/// 3. <b>매핑이 걸리지 않은 호스트를 가로채기</b>(<c>https://models.madi/…</c> + <c>WebResourceRequested</c>): 매핑이 없으니
///    사건이 오고, 무엇을 주는지 이 코드가 한 줄씩 정한다 — 목록에 있는 **그 파일 이름만**(<see cref="TranslationModels.ResolveRequest"/>),
///    CORS도 <c>*</c>가 아니라 <c>https://app.madi</c> 하나만 적는다. 경로를 거슬러 올라가는 길이 없다.
///
/// 3번을 골랐다. 엔진 파일(wasm · 일꾼)은 편집기 묶음 안에 있으므로 전처럼 <c>app.madi</c> 매핑이 준다 — 1번에서 그것이
/// 되는 것을 쟀다.
/// </summary>
public sealed partial class MainWindow
{
    /// <summary>
    /// 편집기가 모델을 읽는 호스트. <b>폴더에 매핑하지 않는다</b> — 매핑이 걸리면 <c>WebResourceRequested</c>가 오지 않는다.
    /// 편집기의 <c>core/translation/models.ts</c>도 이 주소를 쓴다.
    /// </summary>
    public const string ModelHost = "models.madi";

    /// <summary>편집기가 쓰는 주소의 머리 — 두 판이 같은 글을 보아야 한다.</summary>
    public const string ModelUrlPrefix = "https://" + ModelHost + "/";

    /// <summary>지금 받고 있는 방향 — 한 번에 하나. 두 창에서 같은 방향을 동시에 받지 않게.</summary>
    private static readonly HashSet<string> fetching = [];

    /// <summary>확인 실행만 — 모델 길로 무엇을 주었는가(200 · 404). 가로채기가 걸렸는지는 이 목록이 비었는지로 가린다.</summary>
    internal static readonly List<string> TranslationRouteLog = [];

    /// <summary>적어 둔 것을 읽는다 — 확인 실행이 사례의 detail로 적는다.</summary>
    internal static List<string> ReadTranslationRouteLog()
    {
        lock (TranslationRouteLog) return [.. TranslationRouteLog];
    }

    /// <summary>
    /// 받아 둔 모델 폴더를 편집기에 잇는다. 창을 띄울 때 한 번(<c>StartAsync</c>).
    /// </summary>
    private void AddTranslationRoute()
    {
        // 모든 요청 갈래에서 — 전용 일꾼은 `Document`에 든다지만(문서가 그렇게 적는다) 공유 · 서비스 일꾼까지 함께 받는다.
        Core.AddWebResourceRequestedFilter($"{ModelUrlPrefix}*", CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.All);
        Core.WebResourceRequested += OnTranslationResourceRequested;
    }

    /// <summary>
    /// 모델 응답에 붙이는 머리. CORS는 <c>*</c>가 아니라 <b>편집기의 출처 하나만</b> 적는다 — 이 길은 그 페이지의 일꾼이
    /// 쓰는 것이고, 다른 아무 곳에도 열어 줄 이유가 없다.
    /// </summary>
    private const string ModelHeaders =
        "Content-Type: application/octet-stream\r\n"
        + "Access-Control-Allow-Origin: https://" + AppHost + "\r\n"
        + "Cache-Control: no-store";

    private void OnTranslationResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            var uri = new Uri(e.Request.Uri);
            if (!string.Equals(uri.Host, ModelHost, StringComparison.OrdinalIgnoreCase)) return;
            var relative = Uri.UnescapeDataString(uri.AbsolutePath).TrimStart('/');
            var path = TranslationModels.ResolveRequest(relative);
            // 확인 실행에서는 **무엇을 주었는지** 적어 둔다 — 가로채기가 걸리지 않으면 여기에 아무것도 남지 않고, 그 빈
            // 자리가 '일꾼의 fetch가 왜 막혔나'를 가른 단서였다(2026-12-06).
            //
            // `SmokeNotes`에 넣지 않는다 — 그것은 **잘못된 것**을 적는 자리이고, 확인 실행이 "알림이 떴으면 실패"로 읽는다.
            // 잘 준 것을 거기 적으면 번역이 도는 중에 실패로 읽힌다(그렇게 한 번 헛돌았다).
            if (smoke is not null || SmokeMode)
            {
                lock (TranslationRouteLog) TranslationRouteLog.Add($"{relative} → {(path is not null ? "200" : "404")}");
            }
            if (path is null)
            {
                // 404에도 CORS 머리를 붙인다 — 없으면 일꾼이 상태 대신 알 수 없는 실패를 받는다.
                e.Response = Core.Environment.CreateWebResourceResponse(Stream.Null, 404, "Not Found", ModelHeaders);
                return;
            }
            var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            e.Response = Core.Environment.CreateWebResourceResponse(stream, 200, "OK", ModelHeaders);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or UriFormatException)
        {
            e.Response = Core.Environment.CreateWebResourceResponse(Stream.Null, 500, "Internal Server Error", ModelHeaders);
        }
    }

    /// <summary>받아 둔 방향을 편집기에 알린다 — 켤 때 한 번, 받은 뒤에 다시.</summary>
    internal void PostTranslationReady()
    {
        var ready = TranslationModels.ReadyDirections()
            .Select(direction => new { source = direction.Source, target = direction.Target }).ToArray();
        Post(new { type = "translationReady", directions = ready });
    }

    /// <summary>모든 창에 — 한 창에서 받으면 다른 창도 바로 번역할 수 있다.</summary>
    private static void PostTranslationReadyToAll()
    {
        foreach (var window in Windows.ToList())
        {
            if (window.editorReady) window.PostTranslationReady();
        }
    }

    /// <summary>
    /// 편집기가 "이 방향의 모델을 받아 달라"고 했다 — 크기를 말하고 묻고, 받고, 결과를 돌려준다.
    ///
    /// 사람이 '받지 않기'를 누르면 <c>ok: false</c>와 <c>message: null</c>로 답한다 — 사람이 고른 것을 알림창으로 되풀이하지
    /// 않는다(macOS판이 언어 팩에서 지키는 결과 그대로).
    /// </summary>
    private async Task ReplyTranslationModelsAsync(int id, JsonElement message)
    {
        var source = "";
        var target = "";
        if (message.TryGetProperty("direction", out var pair) && pair.ValueKind == JsonValueKind.Object)
        {
            source = Field(pair, "source") ?? "";
            target = Field(pair, "target") ?? "";
        }
        var direction = TranslationModels.For(source, target);
        if (direction is null)
        {
            Post(new { type = "translationModels", id, ok = false, message = $"마디에 {source}→{target} 모델이 없습니다" });
            return;
        }
        if (TranslationModels.IsReady(direction))
        {
            Post(new { type = "translationModels", id, ok = true, message = (string?)null });
            return;
        }
        if (!fetching.Add(direction.Label))
        {
            Post(new { type = "translationModels", id, ok = false, message = "그 방향의 번역 모델을 이미 받고 있습니다" });
            return;
        }
        try
        {
            var size = TranslationModels.SizeText(direction.TotalBytes);
            var names = $"{TranslationDisplayName(direction.Source)}→{TranslationDisplayName(direction.Target)}";
            if (!AskToFetchModels(names, size))
            {
                Post(new { type = "translationModels", id, ok = false, message = (string?)null });
                return;
            }
            using var cancel = new CancellationTokenSource();
            var progress = TranslationProgressWindow.Show(this, names, size, () => cancel.Cancel(),
                silent: smoke is not null || SmokeMode);
            try
            {
                await TranslationModels.FetchAsync(direction, Updates.Current.ToString(),
                    new Progress<double>(fraction => progress.Advance(fraction)), cancel.Token,
                    TranslationTransport, TranslationBaseUrl);
            }
            finally
            {
                progress.Done();
            }
            PostTranslationReadyToAll();
            Post(new { type = "translationModels", id, ok = true, message = (string?)null });
        }
        catch (Exception error) when (error is TranslationModels.Failure or HttpRequestException or IOException
                                          or TaskCanceledException or OperationCanceledException)
        {
            var cancelled = error is TaskCanceledException or OperationCanceledException;
            Post(new
            {
                type = "translationModels", id, ok = false,
                message = cancelled ? (string?)null : $"번역 모델을 받지 못했습니다: {error.Message}",
            });
        }
        finally
        {
            fetching.Remove(direction.Label);
        }
    }

    /// <summary>
    /// 확인 실행이 넣는 가짜 전송과 다른 받는 곳 — 진짜 릴리스를 지나는 실행과 가짜로 가리는 실행을 **같은 길**로 재려고.
    /// 둘 다 null이면 진짜 릴리스에서 받는다(평소).
    /// </summary>
    internal static HttpMessageHandler? TranslationTransport { get; set; }

    internal static Uri? TranslationBaseUrl { get; set; }

    /// <summary>이번 판의 두 방향 이름. 언어 이름을 쌓아 두지 않는다 — 코드는 모델 목록에서 온다.</summary>
    private static string TranslationDisplayName(string code) => code switch
    {
        "ko" => "한국어",
        "en" => "영어",
        _ => code,
    };

    /// <summary>
    /// 받을지 묻는다. <b>크기를 말한다</b> — 70MB를 묻지도 않고 받지 않는다. 한 번만 받고 그 뒤에는 PC 안에서 번역한다는
    /// 것도 함께 말한다(그것이 받을 만한 까닭이다).
    /// </summary>
    private bool AskToFetchModels(string names, string size)
    {
        if (smoke is not null || SmokeMode) return true;
        var answer = MessageBox.Show(this,
            $"{names} 번역 모델({size})을 받을까요?\n\n" +
            "한 번만 받고, 그 뒤에는 인터넷 없이 이 PC 안에서 번역합니다. 문서는 PC 밖으로 나가지 않습니다.\n" +
            $"받는 곳: github.com/{ReleaseFeed.Repository} · 두는 곳: {TranslationModels.Root}",
            "마디 번역", MessageBoxButton.YesNo, MessageBoxImage.Question);
        return answer == MessageBoxResult.Yes;
    }

    /// <summary>
    /// 번역본을 새 창으로 — 글이 들어가면 고친 상태다(닫을 때 묻는다). 이름이 있으면 제목과 저장 제안값이 그것이다
    /// (<c>foo.en.md</c>). 원본은 건드리지 않는다 — macOS판도 문서 전체 번역은 새 창으로 연다.
    /// </summary>
    private static void ComposeInNewWindow(string text, string? suggestedName)
    {
        OpenWindow(null, window =>
        {
            if (text.Length == 0) return;
            if (suggestedName is { Length: > 0 }) window.Post(new { type = "compose", text, name = suggestedName });
            else window.Post(new { type = "compose", text });
        });
    }

    /// <summary>받는 동안의 작은 창 — 업데이트의 것과 같은 꼴이되 어디까지 왔는지 보인다(70MB는 길다).</summary>
    private sealed class TranslationProgressWindow
    {
        private Window? window;
        private ProgressBar? bar;

        public static TranslationProgressWindow Show(Window owner, string names, string size, Action onCancel, bool silent)
        {
            // 확인 실행에서는 창을 띄우지 않는다 — 이 창이 남아 있으면 마지막 문서 창을 닫아도 마디가 끝나지 않는다.
            if (silent || !owner.IsLoaded || owner.Dispatcher.HasShutdownStarted) return new TranslationProgressWindow();
            var text = new TextBlock { Text = $"{names} 번역 모델 받는 중… ({size})", Margin = new Thickness(0, 0, 0, 10) };
            var bar = new ProgressBar { Minimum = 0, Maximum = 1, Value = 0, Height = 6 };
            var stop = new Button
            {
                Content = "취소", Width = 80, Margin = new Thickness(0, 12, 0, 0),
                HorizontalAlignment = HorizontalAlignment.Right,
            };
            var panel = new StackPanel { Margin = new Thickness(18) };
            panel.Children.Add(text);
            panel.Children.Add(bar);
            panel.Children.Add(stop);
            var shown = new Window
            {
                Title = "마디 번역",
                Content = panel,
                Owner = owner,
                Width = 380,
                SizeToContent = SizeToContent.Height,
                ResizeMode = ResizeMode.NoResize,
                ShowInTaskbar = false,
                WindowStartupLocation = WindowStartupLocation.CenterOwner,
            };
            var progress = new TranslationProgressWindow { window = shown, bar = bar };
            stop.Click += (_, _) =>
            {
                onCancel();
                progress.Done();
            };
            shown.Show();
            return progress;
        }

        public void Advance(double fraction) => bar?.Dispatcher.InvokeAsync(() =>
        {
            if (bar is not null) bar.Value = Math.Clamp(fraction, 0, 1);
        });

        /// <summary>곧 닫는다 — 이 창이 남아 있으면 마지막 문서 창을 닫아도 마디가 끝나지 않는다.</summary>
        public void Done()
        {
            var shown = window;
            window = null;
            bar = null;
            shown?.Close();
        }
    }
}
