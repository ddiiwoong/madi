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
}
