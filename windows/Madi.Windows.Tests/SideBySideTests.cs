using System.Windows;
using Madi;
using Xunit;

namespace Madi.Tests;

/// <summary>
/// 원문·번역 나란히 보기의 **창 자리 셈**(<see cref="SideBySideLayout"/>) — 작업 영역을 반으로, 물리 화소에서 WPF의 단위로,
/// 되돌릴까 말까.
///
/// 창을 실제로 옮기고 두 창을 잇는 일은 확인 실행이 본다(두 창의 테두리 좌표 · 블록 스크롤 따라가기 · 띠 · 다시 번역 ·
/// 끄면 원래 자리). 블록 짝짓기와 번역본 이름 제안은 편집기의 Node 시험에 있다
/// (<c>editor/test/blockalign.test.ts</c>) — 두 창이 같은 규칙으로 블록을 세야 하므로 그 셈은 편집기 쪽에 있다.
/// </summary>
public sealed class SideBySideTests
{
    private static string Box(Rect rect) => $"{rect.X},{rect.Y} {rect.Width}x{rect.Height}";

    // MARK: 반으로 나누기

    [Fact]
    public void 작업_영역을_왼쪽_오른쪽_절반으로_나눈다()
    {
        var (left, right) = SideBySideLayout.Halves(new Rect(0, 0, 1920, 1040));
        Assert.Equal("0,0 960x1040", Box(left));
        Assert.Equal("960,0 960x1040", Box(right));
    }

    [Fact]
    public void 작업_표시줄을_뺀_자리를_그대로_쓴다()
    {
        // 작업 표시줄이 위에 있는 화면 — 작업 영역의 Y가 0이 아니다.
        var (left, right) = SideBySideLayout.Halves(new Rect(0, 48, 1280, 672));
        Assert.Equal("0,48 640x672", Box(left));
        Assert.Equal("640,48 640x672", Box(right));
    }

    [Fact]
    public void 폭이_홀수여도_겹치지도_틈이_생기지도_않는다()
    {
        var (left, right) = SideBySideLayout.Halves(new Rect(0, 0, 1365, 768));
        Assert.Equal(682, left.Width);
        Assert.Equal(683, right.Width);
        Assert.Equal(left.Right, right.Left);
        Assert.False(SideBySideLayout.Overlaps(left, right));
        Assert.Equal(1365, left.Width + right.Width);
    }

    /// <summary>주 모니터의 왼쪽 · 위에 놓인 모니터는 좌표가 음수다. 폭과 높이만 재고 좌표는 더하기만 한다.</summary>
    [Fact]
    public void 좌표가_음수인_모니터에서도_나란히_놓는다()
    {
        var (left, right) = SideBySideLayout.Halves(new Rect(-1920, -300, 1920, 1040));
        Assert.Equal("-1920,-300 960x1040", Box(left));
        Assert.Equal("-960,-300 960x1040", Box(right));
        Assert.False(SideBySideLayout.Overlaps(left, right));
    }

    /// <summary>CI의 화면(1024×768)에서도 절반 두 개가 겹치지 않는다 — 창의 평소 가장 작은 폭(520)보다 좁은 자리다.</summary>
    [Fact]
    public void 좁은_화면에서도_절반_둘이_겹치지_않는다()
    {
        var (left, right) = SideBySideLayout.Halves(new Rect(0, 0, 1024, 728));
        Assert.Equal(512, left.Width);
        Assert.Equal(512, right.Width);
        Assert.False(SideBySideLayout.Overlaps(left, right));
    }

    // MARK: 물리 화소 → WPF의 단위

    [Fact]
    public void 물리_화소를_창의_단위로_바꾼다()
    {
        // 150% 배율 — 2880×1620 화소의 작업 영역은 1920×1080 단위다.
        var area = SideBySideLayout.ToDeviceIndependent(new Rect(0, 0, 2880, 1620), 1.5, 1.5);
        Assert.Equal("0,0 1920x1080", Box(area));
        var (left, right) = SideBySideLayout.Halves(area);
        Assert.Equal("0,0 960x1080", Box(left));
        Assert.Equal("960,0 960x1080", Box(right));
    }

    [Fact]
    public void 가로_세로_배율이_달라도_각각_나눈다()
    {
        Assert.Equal("100,50 800x600", Box(SideBySideLayout.ToDeviceIndependent(new Rect(200, 100, 1600, 1200), 2, 2)));
        Assert.Equal("200,50 1600x600", Box(SideBySideLayout.ToDeviceIndependent(new Rect(200, 100, 1600, 1200), 1, 2)));
    }

    /// <summary>배율이 0이나 음수로 오면(배율을 읽지 못한 창) 1로 본다 — 자리를 0으로 만들어 창을 잃지 않는다.</summary>
    [Fact]
    public void 배율을_읽지_못하면_1로_본다()
    {
        Assert.Equal("0,0 1024x768", Box(SideBySideLayout.ToDeviceIndependent(new Rect(0, 0, 1024, 768), 0, -1)));
    }

    // MARK: 되돌릴까

    [Fact]
    public void 우리가_놓아_둔_자리에_그대로면_되돌린다()
    {
        var assigned = new Rect(0, 0, 960, 1040);
        Assert.True(SideBySideLayout.StillPlaced(assigned, assigned));
        // 화소 경계에 맞춰 1단위쯤 어긋난 것은 그대로 있는 것이다.
        Assert.True(SideBySideLayout.StillPlaced(assigned, new Rect(1, 0, 959.5, 1040)));
    }

    [Fact]
    public void 사람이_창을_옮기거나_크기를_바꿨으면_그대로_둔다()
    {
        var assigned = new Rect(0, 0, 960, 1040);
        Assert.False(SideBySideLayout.StillPlaced(assigned, new Rect(300, 0, 960, 1040)));
        Assert.False(SideBySideLayout.StillPlaced(assigned, new Rect(0, 120, 960, 1040)));
        Assert.False(SideBySideLayout.StillPlaced(assigned, new Rect(0, 0, 700, 1040)));
        Assert.False(SideBySideLayout.StillPlaced(assigned, new Rect(0, 0, 960, 600)));
    }

    // MARK: 겹침 판정

    [Fact]
    public void 겹침은_넓이가_있을_때만이다()
    {
        Assert.True(SideBySideLayout.Overlaps(new Rect(0, 0, 100, 100), new Rect(50, 50, 100, 100)));
        // 테두리만 닿는 것은 겹친 것이 아니다 — 왼쪽 절반의 오른쪽 끝과 오른쪽 절반의 왼쪽 끝이 바로 이 꼴이다.
        Assert.False(SideBySideLayout.Overlaps(new Rect(0, 0, 100, 100), new Rect(100, 0, 100, 100)));
        Assert.False(SideBySideLayout.Overlaps(new Rect(0, 0, 100, 100), new Rect(200, 0, 100, 100)));
    }
}
