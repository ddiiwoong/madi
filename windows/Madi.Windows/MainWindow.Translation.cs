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
/// <b>모델을 왜 가상 호스트 매핑으로 열지 않는가</b>(재서 고른 것): 둘을 견줬다.
/// 1. 두 번째 가상 호스트(<c>models.madi</c> → 그 폴더): 일꾼의 <c>fetch</c>는 <c>app.madi</c>에서 <c>models.madi</c>로 가는
///    <b>다른 출처</b> 요청이라, <c>CoreWebView2HostResourceAccessKind.Allow</c>로 열어야 CORS를 지난다. 그러면 그 폴더가
///    출처를 가리지 않고 열린다.
/// 2. <see cref="CoreWebView2.WebResourceRequested"/>로 <b>같은 출처</b>의 길(<c>https://app.madi/translation-models/…</c>)을
///    가로채 파일을 직접 준다: 다른 출처가 아니므로 CORS가 없고, 무엇을 주는지 이 코드가 한 줄씩 정한다 — 목록에 있는 그
///    파일 이름만 받는다(<see cref="TranslationModels.ResolveRequest"/>). 경로를 거슬러 올라가는 길이 없다.
///
/// 2번을 골랐다. 이 Mac에는 WebView2가 없어 가로채기가 실제로 걸리는지는 CI의 확인 실행이 재 준다 — 걸리지 않으면 일꾼의
/// fetch가 404를 받아 번역이 실패하므로, 그 확인 실행이 빨개진다(조용히 넘어가지 않는다).
///
/// <b>엔진 파일(wasm · 일꾼)도 같은 길로 준다</b>(2026-12-06, CI 47615944282에서 재서 알았다): 가상 호스트 매핑을
/// <see cref="CoreWebView2HostResourceAccessKind.Deny"/>로 둔 채로는 **일꾼의 <c>fetch</c>가 막힌다** — 확인 실행이
/// <c>Failed to fetch</c>로 빨개졌다. 일꾼을 띄우는 것과 <c>importScripts</c>는 되는데(그것은 스크립트 싣기다) 일꾼이 wasm을
/// 받는 <c>fetch</c>는 매핑의 출처 검사에 걸린다. 앞서 한 Bergamot 확인(가지 <c>probe/bergamot</c>)은 **평범한 HTTP 서버**에서
/// 돌았으므로 이 점을 재지 못했다 — 같은 CSP였을 뿐이다.
///
/// 그래서 매핑을 <c>Allow</c>로 넓히지 않고(그러면 편집기 폴더가 출처를 가리지 않고 열린다) <c>/bergamot/</c>도 여기서
/// 가로채 **목록에 있는 다섯 파일만** 준다. wasm은 <c>application/wasm</c>으로 준다 — <c>instantiateStreaming</c>이 그
/// 형식을 요구한다.
/// </summary>
public sealed partial class MainWindow
{
    /// <summary>편집기가 모델을 읽는 길. <see cref="AppHost"/>와 같은 출처다 — 편집기의 `models.ts`도 이 길을 쓴다.</summary>
    public const string TranslationPath = "/translation-models/";

    /// <summary>번역 엔진(wasm · 일꾼)을 읽는 길. 편집기 묶음의 <c>bergamot/</c> 폴더다.</summary>
    public const string EnginePath = "/bergamot/";

    /// <summary>
    /// 그 길로 줄 수 있는 파일과 그 형식. 목록에 없는 이름은 404다 — 편집기 폴더를 아무렇게나 열어 주지 않는다.
    /// (라이선스 전문은 사람이 읽는 것이라 페이지가 받을 이유가 없다 — 묶음에는 들어 있고 이 길로는 주지 않는다.)
    /// </summary>
    public static readonly IReadOnlyDictionary<string, string> EngineFiles = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["worker.js"] = "text/javascript; charset=utf-8",
        ["translator-worker.js"] = "text/javascript; charset=utf-8",
        ["bergamot-translator-worker.js"] = "text/javascript; charset=utf-8",
        ["bergamot-translator-worker.wasm"] = "application/wasm",
    };

    /// <summary>지금 받고 있는 방향 — 한 번에 하나. 두 창에서 같은 방향을 동시에 받지 않게.</summary>
    private static readonly HashSet<string> fetching = [];

    /// <summary>
    /// 받아 둔 모델 폴더를 편집기에 잇는다. 창을 띄울 때 한 번(<c>StartAsync</c>).
    /// </summary>
    private void AddTranslationRoute()
    {
        foreach (var path in new[] { TranslationPath, EnginePath })
        {
            Core.AddWebResourceRequestedFilter($"https://{AppHost}{path}*", CoreWebView2WebResourceContext.All);
        }
        Core.WebResourceRequested += OnTranslationResourceRequested;
    }

    /// <summary>번역 엔진 파일이 든 폴더 — 편집기 묶음 안이다.</summary>
    private static string EngineFolder => Path.Combine(AppContext.BaseDirectory, "editor", "bergamot");

    private void OnTranslationResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            var uri = new Uri(e.Request.Uri);
            if (!string.Equals(uri.Host, AppHost, StringComparison.OrdinalIgnoreCase)) return;
            var relative = Uri.UnescapeDataString(uri.AbsolutePath);
            var (path, type) = Resolve(relative);
            // 확인 실행에서는 **무엇을 주었는지** 적어 둔다 — 가로채기가 걸리지 않으면 여기에 아무것도 남지 않고, 그것이
            // '일꾼의 fetch가 왜 막혔나'를 가르는 단 하나의 단서다(2026-12-06에 그것이 없어 두 번 헤맸다).
            if (smoke is not null || SmokeMode)
            {
                SmokeNotes.Add($"번역 길 {relative} → {(path is not null ? $"200 {type}" : type is null ? "매핑에 넘김" : "404")}"
                    + $" (출처 {e.Request.Uri})");
            }
            if (path is null)
            {
                if (type is null) return;        // 우리 길이 아니다 — 매핑이 주게 둔다
                e.Response = Core.Environment.CreateWebResourceResponse(Stream.Null, 404, "Not Found", "");
                return;
            }
            var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            e.Response = Core.Environment.CreateWebResourceResponse(stream, 200, "OK",
                $"Content-Type: {type}\r\nCache-Control: no-store");
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or UriFormatException)
        {
            e.Response = Core.Environment.CreateWebResourceResponse(Stream.Null, 500, "Internal Server Error", "");
        }
    }

    /// <summary>
    /// 우리가 주는 길인가, 그러면 어느 파일이고 어떤 형식인가. 우리 길이 아니면 둘 다 null(매핑이 준다), 우리 길인데 목록에
    /// 없으면 파일만 null(404).
    /// </summary>
    public static (string? Path, string? Type) Resolve(string absolutePath)
    {
        if (absolutePath.StartsWith(TranslationPath, StringComparison.Ordinal))
        {
            // 모델 바이트는 일꾼이 wasm 엔진에 그대로 넘긴다 — 형식을 보지 않지만 적어 둔다.
            return (TranslationModels.ResolveRequest(absolutePath[TranslationPath.Length..]), "application/octet-stream");
        }
        if (!absolutePath.StartsWith(EnginePath, StringComparison.Ordinal)) return (null, null);
        var name = absolutePath[EnginePath.Length..];
        if (!EngineFiles.TryGetValue(name, out var type)) return (null, "");
        var path = Path.Combine(EngineFolder, name);
        return (File.Exists(path) ? path : null, type);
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
