using System.Windows;

namespace Madi;

/// <summary>
/// 원문·번역 나란히 보기의 **창 자리 셈** — 순수 함수만 둔다(창도 Win32도 만지지 않는다). 창을 실제로 옮기는 일은
/// <see cref="MainWindow"/>의 나란히 보기 쪽이 한다.
///
/// macOS판은 한 창을 좌우로 나누지만(<c>SideBySideTranslation.swift</c>) Windows판은 **창 하나가 문서 하나**다 —
/// 그래서 번역본을 원문 창 바로 옆에 새 창으로 띄우고, 두 창이 모니터의 작업 영역을 반씩 쓴다.
/// </summary>
// 시험 프로젝트(`Madi.Windows.Tests`)가 쓰므로 public이다 — `TranslationModels`와 같다(InternalsVisibleTo는 두지 않는다).
public static class SideBySideLayout
{
    /// <summary>되돌릴 때 '사람이 창을 옮겼는가'를 가리는 자(장치 독립 단위). 창 자리는 화소 경계에 맞춰지므로 꼭 같지 않다.</summary>
    public const double PlacementTolerance = 2;

    /// <summary>
    /// 작업 영역을 왼쪽 · 오른쪽 절반으로. 원문 창이 왼쪽, 번역본 창이 오른쪽이다.
    ///
    /// 왼쪽 폭을 내림으로 잡고 오른쪽이 나머지를 받는다 — 두 창이 **겹치지도 틈이 생기지도 않는다**(홀수 폭에서도).
    /// 음수 좌표(주 모니터 왼쪽 · 위에 놓인 모니터)도 그대로 쓴다 — 폭과 높이만 재고 좌표는 더하기만 한다.
    /// </summary>
    public static (Rect Left, Rect Right) Halves(Rect workArea)
    {
        var leftWidth = Math.Floor(workArea.Width / 2);
        var rightWidth = workArea.Width - leftWidth;
        return (new Rect(workArea.X, workArea.Y, leftWidth, workArea.Height),
            new Rect(workArea.X + leftWidth, workArea.Y, rightWidth, workArea.Height));
    }

    /// <summary>물리 화소 → 장치 독립 단위(WPF의 <c>Left</c> · <c>Top</c> · <c>Width</c> · <c>Height</c>).</summary>
    public static Rect ToDeviceIndependent(Rect pixels, double scaleX, double scaleY)
    {
        if (scaleX <= 0) scaleX = 1;
        if (scaleY <= 0) scaleY = 1;
        return new Rect(pixels.X / scaleX, pixels.Y / scaleY, pixels.Width / scaleX, pixels.Height / scaleY);
    }

    /// <summary>
    /// 되돌릴까 — 나란히 보기를 끌 때 원문 창을 원래 자리로 되돌리는 것은 **그 창이 우리가 놓아 둔 자리에 그대로 있을
    /// 때만**이다. 그 사이에 사람이 창을 옮기거나 크기를 바꿨으면 그대로 둔다(macOS판과 같은 약속).
    /// </summary>
    public static bool StillPlaced(Rect assigned, Rect actual, double tolerance = PlacementTolerance) =>
        Math.Abs(assigned.X - actual.X) <= tolerance
        && Math.Abs(assigned.Y - actual.Y) <= tolerance
        && Math.Abs(assigned.Width - actual.Width) <= tolerance
        && Math.Abs(assigned.Height - actual.Height) <= tolerance;

    /// <summary>두 자리가 겹치는가 — 확인 실행과 시험이 '나란히'를 이것으로 가린다.</summary>
    public static bool Overlaps(Rect a, Rect b)
    {
        var meeting = Rect.Intersect(a, b);
        return !meeting.IsEmpty && meeting.Width > 0 && meeting.Height > 0;
    }

    /// <summary>두 자리가 겹치는 넓이 — 번역본 창이 원문 창에 얼마나 덮였는가(확인 실행이 적는다).</summary>
    public static double OverlapArea(Rect a, Rect b)
    {
        var meeting = Rect.Intersect(a, b);
        return meeting.IsEmpty ? 0 : meeting.Width * meeting.Height;
    }

    /// <summary>창을 놓을 만한 가장 작은 폭 · 높이. 이보다 작은 작업 영역은 믿지 않는다.</summary>
    public const double SmallestUsableWidth = 400;

    public const double SmallestUsableHeight = 300;

    /// <summary>
    /// 창을 놓을 만한 작업 영역인가.
    ///
    /// <b>왜 이것이 있는가</b> — 작업 영역은 Win32에게 묻는다(<c>GetMonitorInfo</c>). 그것이 답하지 못하면 0×0이 오고,
    /// 0×0을 반으로 나누면 두 창이 **폭 0**이 된다 — 창이 열렸다고 적히지만 사람 눈에는 아무것도 없다. 그런 값은 쓰지 않는다.
    /// </summary>
    public static bool Usable(Rect area) =>
        !area.IsEmpty && area.Width >= SmallestUsableWidth && area.Height >= SmallestUsableHeight;

    /// <summary>
    /// 그 자리가 영역 안에 온전히 드는가 — 확인 실행이 '번역본 창이 화면 안에 떴다'를 이것으로 가린다.
    /// </summary>
    public static bool Inside(Rect area, Rect bounds, double tolerance = PlacementTolerance) =>
        bounds.X >= area.X - tolerance && bounds.Y >= area.Y - tolerance
        && bounds.Right <= area.Right + tolerance && bounds.Bottom <= area.Bottom + tolerance;

    /// <summary>
    /// 그 자리를 작업 영역 안으로 들여놓는다 — 화면 밖 · 다른 모니터로 나간 창을 보이는 자리로. 영역보다 큰 창은
    /// 영역 크기로 줄인다(그러고도 못 들어가는 자리는 없다).
    /// </summary>
    public static Rect ClampInto(Rect bounds, Rect area)
    {
        var width = Math.Min(bounds.Width, area.Width);
        var height = Math.Min(bounds.Height, area.Height);
        var x = Math.Clamp(bounds.X, area.X, Math.Max(area.X, area.Right - width));
        var y = Math.Clamp(bounds.Y, area.Y, Math.Max(area.Y, area.Bottom - height));
        return new Rect(x, y, width, height);
    }

    // MARK: 나란히 보는 동안 최대화하지 않기

    /// <summary>창 스타일의 최대화 단추 비트(<c>WS_MAXIMIZEBOX</c>). 이것이 없는 창은 Windows가 제목 막대 두 번 누르기 ·
    /// Win+↑ · 위 끝으로 끌기로 최대화하지 않는다.</summary>
    public const long MaximizeBox = 0x00010000;

    /// <summary><c>WM_SYSCOMMAND</c> — 시스템 메뉴 · 제목 막대 두 번 누르기 · <c>SystemCommands.MaximizeWindow</c>가 보내는 것.</summary>
    public const int SysCommand = 0x0112;

    /// <summary><c>SC_MAXIMIZE</c>. 아래 네 비트는 Windows가 쓰는 자리다(두 번 누르기는 <c>0xF032</c>) — 가려 본다.</summary>
    public const int ScMaximize = 0xF030;

    /// <summary>짝지은 동안의 스타일 — 최대화 단추 비트만 뺀다(크기 바꾸기 · 최소화는 그대로).</summary>
    public static long WithoutMaximizeBox(long style) => style & ~MaximizeBox;

    /// <summary>
    /// 끝낼 때의 스타일 — 지금 스타일에 <b>켜기 전의 최대화 단추 비트</b>만 되돌린다. 그 사이 다른 비트가 바뀌었으면 그것은
    /// 지금 값을 따른다(켜기 전 스타일 전체를 덮어쓰지 않는다).
    /// </summary>
    public static long RestoreMaximizeBox(long current, long before) =>
        (current & ~MaximizeBox) | (before & MaximizeBox);

    /// <summary>이 창 메시지를 삼킬까 — 짝지은 동안의 <c>WM_SYSCOMMAND SC_MAXIMIZE</c>만.</summary>
    public static bool SwallowsMaximize(bool paired, int message, long wParam) =>
        paired && message == SysCommand && (wParam & 0xFFF0) == ScMaximize;
}
