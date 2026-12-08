using System.Text.Json;
using System.Windows;
using System.Windows.Media;

namespace Madi;

/// <summary>
/// 원문·번역 나란히 보기 — 번역본을 **원문 창 바로 옆의 새 창 · 새 파일**로 연다(`도구 ▸ 원문·번역 나란히 보기`, Ctrl+Alt+T).
///
/// <b>macOS판과 다른 점과 그 까닭.</b> macOS판은 한 창을 좌우로 나눠 오른쪽 칸에 번역본 문서를 보인다
/// (<c>Sources/Madi/App/SideBySideTranslation.swift</c>) — ⌘S · ⌘Z가 무엇에 걸리는지는 캐럿이 있는 쪽이 답한다. Windows판은
/// <b>창 하나가 문서 하나</b>다(WebView2 하나가 문서 하나를 그린다). 그래서 사용자가 말한 그대로 "옆에 새로운 창과 새로운
/// 파일"을 띄우고, 두 창이 모니터의 작업 영역을 반씩 쓴다. 그 덕에 Ctrl+S · Ctrl+Z · 편집됨 표시는 **각 창이 자기 문서에**
/// 걸고(껍데기가 고를 것이 없다), 대신 이 파일이 두 창을 잇는 일을 맡는다.
///
/// 이 껍데기가 하는 일은 셋이다.
/// 1. <b>창 자리</b> — 작업 영역을 반으로(<see cref="SideBySideLayout"/>), 끌 때는 사람이 원문 창을 건드리지 않았을 때만 되돌린다.
/// 2. <b>메시지 잇기</b> — 블록 스크롤 자리 · 띠 · 다시 번역 · 다시 번역한 글을 짝지은 창에 넘긴다. 블록을 짝짓는 셈은
///    편집기 쪽에 있다(<c>editor/sidebyside.ts</c> · <c>core/blockalign.ts</c>) — 두 창이 같은 규칙으로 블록을 세야 한다.
/// 3. <b>덮기 전에 묻기</b> — 번역본을 사람이 고쳤으면 다시 번역이 그것을 덮으므로, 그 창에서 묻는다.
/// </summary>
public sealed partial class MainWindow
{
    /// <summary>짝지은 창. 번역본 창에서는 원문 창, 원문 창에서는 번역본 창이다. 짝이 없으면 null.</summary>
    private MainWindow? sideBySidePartner;

    /// <summary>이 창이 번역본 창인가(원문 창이면 거짓). 짝이 없으면 뜻이 없다.</summary>
    private bool sideBySideIsTranslation;

    /// <summary>나란히 보기를 켤 때의 원문 창 자리 · 상태 · 가장 작은 크기. 끌 때 되돌린다.</summary>
    private (Rect Bounds, WindowState State, double MinWidth, double MinHeight)? sideBySideBefore;

    /// <summary>우리가 놓아 둔 자리. 끌 때 창이 여기 그대로 있어야 되돌린다 — 사람이 옮겼으면 그대로 둔다.</summary>
    private Rect? sideBySideAssigned;

    /// <summary>확인 실행 · 시험이 본다 — 이 창의 짝과 자리.</summary>
    internal MainWindow? SideBySidePartner => sideBySidePartner;

    internal string SideBySideRole =>
        sideBySidePartner is null ? "none" : sideBySideIsTranslation ? "translation" : "source";

    /// <summary>
    /// 번역본을 옆 창으로 연다. 편집기가 문서 전체를 옮긴 뒤 부른다(<c>sideBySideOpen</c>).
    ///
    /// 이미 열려 있으면 그 창을 앞으로 — 같은 문서를 두 번 옮기지 않는다(편집기도 그 길로 보내지만, 창 쪽에서도 막는다).
    /// </summary>
    private void OpenSideBySide(string text, string? suggestedName, string targetLanguage)
    {
        if (sideBySidePartner is { } already)
        {
            Bring(already);
            return;
        }
        var name = suggestedName is { Length: > 0 } ? suggestedName : $"{State.Name}.{targetLanguage}.md";
        var translation = new MainWindow(new LaunchOptions(null, null));
        translation.WhenLoaded(window =>
        {
            // 자리를 먼저 알린다 — 편집기가 `compose`로 받은 글을 '번역본'으로 기억해야 다시 번역 전에 고쳤는지 가릴 수 있다.
            // 대상 언어도 함께 — 영어 번역본은 본문 글꼴이 Segoe UI다(편집기 `core/settings.ts`의 `bodyFontStack`). 글보다 먼저 보내야
            // 첫 그림부터 그 글꼴이다.
            window.Post(new { type = "sideBySideRole", role = "translation", language = targetLanguage });
            // 맨 위에서 연다 — 캐럿을 글 끝에 두면 그 굴림이 짝지은 원문 창까지 끌고 내려간다(CI 47630600585).
            window.Post(new { type = "compose", text, name, atTop = true });
            // 글이 실린 뒤에 한 번 더 앞으로 — 편집기가 뜨는 사이에 원문 창이 앞에 올 수 있다.
            Bring(window);
        });
        Link(translation);
        translation.Show();
        PlaceSideBySide(translation);
        // 짝지은 동안 두 창 다 최대화하지 않는다 — 최대화한 창 하나가 화면을 다 덮으면 '나란히'가 아니다(사용자 —
        // "나란히 볼때 최대화 안되게 해주면 안됨?"). 놓은 뒤에 잠근다: 원문 창의 최대화를 푸는 것이 먼저다.
        LockMaximize(true);
        translation.LockMaximize(true);
        Post(new { type = "sideBySideRole", role = "source" });
        // 번역본 창을 **앞으로** — 여기서 한다. `Show()`가 앞에 띄우지만 그 바로 뒤 `PlaceSideBySide`가 원문 창의
        // 최대화를 푸는데(`WindowState = Normal`), Windows는 최대화를 풀 때 그 창을 앞으로 올린다 — 그러면 막 띄운
        // 번역본 창이 원문 창 뒤로 간다. 사용자가 "번역완료하면 새창에 있다고 하는데 안보이는데?"라고 한 자리다.
        Bring(translation);
    }

    private void Link(MainWindow translation)
    {
        sideBySidePartner = translation;
        sideBySideIsTranslation = false;
        translation.sideBySidePartner = this;
        translation.sideBySideIsTranslation = true;
    }

    /// <summary>
    /// 두 창을 작업 영역의 왼쪽 · 오른쪽 절반에. 최대화돼 있으면 풀고 옮긴다.
    ///
    /// 작업 영역은 물리 화소로 오고(<see cref="WindowFrame.WorkArea"/>) WPF의 창 자리는 장치 독립 단위다 — 원문 창의
    /// 배율로 바꾼다(두 창이 같은 모니터에 가므로 배율도 같다).
    ///
    /// <b>못 믿을 작업 영역을 가린다</b> — 작업 영역은 Win32에게 묻는다. 그것이 답하지 못하면 0×0이 오고, 0×0을 반으로
    /// 나누면 두 창이 **폭 0**이 된다: 창은 열렸다고 적히지만 사람 눈에는 아무것도 없다. 그때는 WPF가 아는 주 모니터의
    /// 작업 영역으로, 그것마저 못 믿을 값이면 창을 옮기지 않는다(자리가 어설픈 것이 사라지는 것보다 낫다).
    /// </summary>
    private void PlaceSideBySide(MainWindow translation)
    {
        var dpi = VisualTreeHelper.GetDpi(this);
        var area = SideBySideLayout.ToDeviceIndependent(WindowFrame.WorkArea(this), dpi.DpiScaleX, dpi.DpiScaleY);
        if (!SideBySideLayout.Usable(area)) area = SystemParameters.WorkArea;
        if (!SideBySideLayout.Usable(area)) return;
        var (left, right) = SideBySideLayout.Halves(area);
        // 작업 영역 안으로 — 절반 둘은 셈만으로도 그 안이지만, 화면 밖 · 다른 모니터로 나간 자리를 여기서 막는다.
        ApplySideBySideBounds(SideBySideLayout.ClampInto(left, area));
        translation.ApplySideBySideBounds(SideBySideLayout.ClampInto(right, area));
    }

    /// <summary>
    /// 이 창을 그 자리에. <b>최소 폭을 함께 내린다</b> — 좁은 화면(CI는 1024×768)에서는 절반이 평소 최소 폭보다 좁고,
    /// 그대로 두면 두 창이 겹친다. 끌 때 원래 값으로 돌린다.
    /// </summary>
    private void ApplySideBySideBounds(Rect bounds)
    {
        sideBySideBefore ??= (new Rect(Left, Top, Width, Height), WindowState, MinWidth, MinHeight);
        if (WindowState != WindowState.Normal) WindowState = WindowState.Normal;
        MinWidth = Math.Min(MinWidth, bounds.Width);
        MinHeight = Math.Min(MinHeight, bounds.Height);
        Left = bounds.X;
        Top = bounds.Y;
        Width = bounds.Width;
        Height = bounds.Height;
        sideBySideAssigned = new Rect(Left, Top, Width, Height);
    }

    /// <summary>나란히 보기를 끝낸다 — 번역본 창을 닫는다. 그 창이 고쳐져 있으면 닫기 전에 묻는다(취소하면 그대로).</summary>
    private void CloseSideBySide()
    {
        var partner = sideBySidePartner;
        if (partner is null) return;
        (sideBySideIsTranslation ? this : partner).Close();
    }

    /// <summary>
    /// 창이 닫혔다 — 짝을 끊는다. <see cref="Window.Closed"/>에서 부른다(닫기를 취소하면 여기 오지 않는다).
    ///
    /// 번역본 창이 닫혔으면 원문 창을 원래 자리로 되돌린다. 원문 창이 먼저 닫혔으면 번역본 창은 **자기 문서로 남는다**
    /// — 연결만 끊긴다(저장하지 않은 글을 창째 없애지 않는다).
    /// </summary>
    private void EndSideBySide()
    {
        var partner = sideBySidePartner;
        if (partner is null) return;
        sideBySidePartner = null;
        partner.sideBySidePartner = null;
        // 짝을 끊은 **뒤에** 최대화를 푼다 — 그래야 아래 되돌리기가 원문 창을 다시 최대화할 수 있다(짝이 남아 있으면
        // 그물이 그것을 도로 푼다). 닫히는 이 창은 창 손잡이가 이미 없어 스타일은 건너뛴다.
        LockMaximize(false);
        partner.LockMaximize(false);
        if (partner.editorReady) partner.Post(new { type = "sideBySideRole", role = "none" });
        if (sideBySideIsTranslation) partner.RestoreAfterSideBySide();
        sideBySideBefore = null;
        sideBySideAssigned = null;
    }

    /// <summary>
    /// 원래 자리 · 크기로. <b>그 사이에 사람이 창을 옮기거나 크기를 바꿨으면 그대로 둔다</b> — 우리가 놓아 둔 자리에
    /// 그대로 있을 때만 되돌린다(macOS판과 같은 약속). 최소 폭은 언제나 돌린다(그것은 사람이 만지는 값이 아니다).
    ///
    /// <b>자리를 먼저 가리고 최소 폭을 나중에 돌린다</b> — 순서가 거꾸로면 되돌리기가 아예 안 된다: 좁은 화면에서는
    /// 절반이 평소 최소 폭보다 좁아 그 값을 내려 두었으므로(1024 화면에서 512 &lt; 520), 최소 폭을 먼저 돌리면 창이 그만큼
    /// 넓어지고(512 → 520) 그 넓어진 크기가 '사람이 크기를 바꿨다'로 읽힌다. CI 47655231990이 이것을 잡았다 —
    /// 최대화해 두었던 원문 창이 나란히 보기를 끈 뒤 최대화로 돌아오지 않았다.
    /// </summary>
    private void RestoreAfterSideBySide()
    {
        if (sideBySideBefore is not { } before) return;
        sideBySideBefore = null;
        var assigned = sideBySideAssigned;
        sideBySideAssigned = null;
        var moved = assigned is not { } placed
            || !SideBySideLayout.StillPlaced(placed, new Rect(Left, Top, Width, Height));
        MinWidth = before.MinWidth;
        MinHeight = before.MinHeight;
        if (moved) return;
        if (before.State == WindowState.Maximized)
        {
            WindowState = WindowState.Maximized;
            return;
        }
        Left = before.Bounds.X;
        Top = before.Bounds.Y;
        Width = before.Bounds.Width;
        Height = before.Bounds.Height;
    }

    // MARK: 짝지은 동안 최대화하지 않기
    //
    // 길이 넷이라 셋으로 막는다. (1) 제목 막대의 최대화 단추는 꺼 둔다. (2) 창 스타일에서 WS_MAXIMIZEBOX를 뺀다 — 그러면
    // Windows가 제목 막대 두 번 누르기 · Win+↑ · 위 끝으로 끌기로 최대화하지 않는다. (3) 그래도 오는 WM_SYSCOMMAND SC_MAXIMIZE
    // (SystemCommands.MaximizeWindow · 시스템 메뉴)는 훅에서 삼키고, 코드의 `WindowState = Maximized`(ShowWindow는 스타일을
    // 보지 않는다)는 StateChanged에서 되돌린다. 최소화 · 크기 바꾸기 · 옮기기 · Win+←/→는 그대로다.

    /// <summary>켜기 전의 창 스타일 — 끝낼 때 최대화 단추 비트를 이것으로 되돌린다.</summary>
    private long? sideBySideStyleBefore;

    /// <summary>지금 최대화를 막는가 — 짝지은 동안.</summary>
    private bool MaximizeBlocked => sideBySidePartner is not null;

    /// <summary>확인 실행이 본다 — 훅이 삼킨 SC_MAXIMIZE 수, StateChanged가 되돌린 최대화 수.</summary>
    internal int SideBySideMaximizeSwallowed { get; private set; }

    internal int SideBySideMaximizeReverted { get; private set; }

    /// <summary>확인 실행이 본다 — 우리가 놓은 자리.</summary>
    internal Rect? SideBySideAssigned => sideBySideAssigned;

    private void LockMaximize(bool locked)
    {
        titleBar.SetMaximizeLocked(locked);
        if (locked)
        {
            if (WindowFrame.Style(this) is not { } style) return;
            sideBySideStyleBefore ??= style;
            WindowFrame.SetStyle(this, SideBySideLayout.WithoutMaximizeBox(style));
            return;
        }
        var before = sideBySideStyleBefore;
        sideBySideStyleBefore = null;
        if (before is not { } original || WindowFrame.Style(this) is not { } now) return;
        WindowFrame.SetStyle(this, SideBySideLayout.RestoreMaximizeBox(now, original));
    }

    private IntPtr SideBySideHook(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (SideBySideLayout.SwallowsMaximize(MaximizeBlocked, message, wParam.ToInt64()))
        {
            SideBySideMaximizeSwallowed++;
            handled = true;
        }
        return IntPtr.Zero;
    }

    /// <summary>
    /// 마지막 그물 — 짝지은 동안 최대화가 되었으면 보통으로 되돌리고 우리가 놓은 자리에 다시 둔다. StateChanged 안에서
    /// 바로 바꾸지 않고 한 박자 뒤에 한다(WM_SIZE를 처리하는 중에 ShowWindow를 다시 부르지 않게).
    /// </summary>
    private void HoldSideBySideState()
    {
        if (!MaximizeBlocked || WindowState != WindowState.Maximized) return;
        SideBySideMaximizeReverted++;
        Dispatcher.InvokeAsync(() =>
        {
            if (!MaximizeBlocked || WindowState != WindowState.Maximized) return;
            WindowState = WindowState.Normal;
            if (sideBySideAssigned is not { } placed) return;
            Left = placed.X;
            Top = placed.Y;
            Width = placed.Width;
            Height = placed.Height;
        });
    }

    // MARK: 짝지은 창에 넘기기

    private void ToPartner(object message)
    {
        if (sideBySidePartner is { } partner && partner.editorReady) partner.Post(message);
    }

    /// <summary>편집기가 보낸 나란히 보기 메시지. 넘겨 주는 것과, 창을 놓고 묻는 것.</summary>
    private void OnSideBySideMessage(string? type, JsonElement message)
    {
        switch (type)
        {
            case "sideBySideOpen":
            {
                var language = "en";
                if (message.TryGetProperty("direction", out var pair) && pair.ValueKind == JsonValueKind.Object)
                {
                    language = Field(pair, "target") ?? "en";
                }
                OpenSideBySide(Field(message, "text") ?? "", Field(message, "suggestedName"), language);
                break;
            }
            case "sideBySideClose":
                CloseSideBySide();
                break;
            case "sideBySideBring":
                if (sideBySidePartner is { } partner) Bring(partner);
                break;
            case "sideBySideScroll":
                ToPartner(new
                {
                    type = "sideBySideScroll",
                    position = Real(message, "position"),
                    keys = Strings(message, "keys"),
                });
                break;
            case "sideBySideSourceChanged":
                ToPartner(new
                {
                    type = "sideBySideBand",
                    shown = message.TryGetProperty("changed", out var changed) && changed.ValueKind == JsonValueKind.True,
                });
                break;
            case "sideBySideRetranslate":
            {
                // 번역본을 고쳤으면 **이 창에서** 묻는다 — 덮이는 문서가 이 창의 것이다.
                var edited = message.TryGetProperty("edited", out var dirty) && dirty.ValueKind == JsonValueKind.True;
                if (edited && !ConfirmOverwriteTranslation()) break;
                ToPartner(new { type = "sideBySideRetranslate" });
                break;
            }
            case "sideBySideReplace":
                ToPartner(new { type = "sideBySideReplace", text = Field(message, "text") ?? "" });
                break;
            case "sideBySideSync":
                ToPartner(new { type = "sideBySideSync" });
                break;
        }
    }

    private static double Real(JsonElement message, string name) =>
        message.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number
        && value.TryGetDouble(out var number) ? number : 0;

    private bool ConfirmOverwriteTranslation()
    {
        if (smoke is not null || SmokeMode) return true;
        var answer = MessageBox.Show(this,
            "번역본을 고쳤습니다. 다시 번역하면 고친 것이 사라집니다.\n\n다시 번역할까요?",
            "마디 번역", MessageBoxButton.YesNo, MessageBoxImage.Question);
        return answer == MessageBoxResult.Yes;
    }
}
