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

    [Fact]
    public void 겹친_넓이를_잰다()
    {
        Assert.Equal(2500, SideBySideLayout.OverlapArea(new Rect(0, 0, 100, 100), new Rect(50, 50, 100, 100)));
        Assert.Equal(0, SideBySideLayout.OverlapArea(new Rect(0, 0, 100, 100), new Rect(100, 0, 100, 100)));
        Assert.Equal(0, SideBySideLayout.OverlapArea(new Rect(0, 0, 100, 100), new Rect(500, 500, 100, 100)));
        // 한 창이 다른 창을 온통 덮은 자리 — 0.1.8의 '새 창이 안 보인다'가 이 꼴이었다(최대화한 원문 창 뒤).
        Assert.Equal(10000, SideBySideLayout.OverlapArea(new Rect(0, 0, 1024, 728), new Rect(28, 28, 100, 100)));
    }

    // MARK: 작업 영역을 믿을 수 있는가 · 화면 안인가

    /// <summary>
    /// 작업 영역을 Win32가 답하지 못하면 0×0이 온다. 그것을 반으로 나누면 두 창이 폭 0이 되어 **사람 눈에서 사라진다** —
    /// 그런 값은 쓰지 않는다.
    /// </summary>
    [Fact]
    public void 못_믿을_작업_영역을_가린다()
    {
        Assert.False(SideBySideLayout.Usable(new Rect(0, 0, 0, 0)));
        Assert.False(SideBySideLayout.Usable(Rect.Empty));
        Assert.False(SideBySideLayout.Usable(new Rect(0, 0, 320, 768)));
        Assert.False(SideBySideLayout.Usable(new Rect(0, 0, 1024, 200)));
        Assert.True(SideBySideLayout.Usable(new Rect(0, 0, 1024, 728)));
        Assert.True(SideBySideLayout.Usable(new Rect(-1920, -300, 1920, 1040)));
    }

    [Fact]
    public void 화면_안에_온전히_드는지_가린다()
    {
        var area = new Rect(0, 0, 1024, 728);
        var (left, right) = SideBySideLayout.Halves(area);
        Assert.True(SideBySideLayout.Inside(area, left));
        Assert.True(SideBySideLayout.Inside(area, right));
        // 0.1.8이 새 창을 놓던 자리 — 앞 창에서 28씩 밀어 쌓는다. 작업 영역의 92%(942×670)를 네 번 밀면 오른쪽 ·
        // 아래가 화면 밖으로 나간다(28×4 = 112, 112 + 942 = 1054 > 1024).
        Assert.True(SideBySideLayout.Inside(area, new Rect(28, 28, 1024 * 0.92, 728 * 0.92)));
        Assert.False(SideBySideLayout.Inside(area, new Rect(112, 112, 1024 * 0.92, 728 * 0.92)));
        Assert.False(SideBySideLayout.Inside(area, new Rect(-200, 0, 512, 728)));
    }

    [Fact]
    public void 화면_밖으로_나간_자리를_들여놓는다()
    {
        var area = new Rect(0, 0, 1024, 728);
        Assert.Equal("82,58 942x670", Box(SideBySideLayout.ClampInto(new Rect(100, 76, 942, 670), area)));
        Assert.Equal("0,0 512x728", Box(SideBySideLayout.ClampInto(new Rect(-300, -200, 512, 728), area)));
        // 영역보다 큰 창은 영역 크기로 — 그러고도 못 들어가는 자리는 없다.
        Assert.Equal("0,0 1024x728", Box(SideBySideLayout.ClampInto(new Rect(-50, -50, 1600, 1200), area)));
        // 다른 모니터에 있던 자리도 이 영역 안으로.
        Assert.Equal("512,0 512x728", Box(SideBySideLayout.ClampInto(new Rect(2000, 0, 512, 728), area)));
        Assert.True(SideBySideLayout.Inside(area, SideBySideLayout.ClampInto(new Rect(2000, 0, 512, 728), area)));
    }

    /// <summary>이미 안에 든 자리는 건드리지 않는다 — 들여놓기가 나란히 놓은 절반을 흔들면 안 된다.</summary>
    [Fact]
    public void 이미_안에_든_자리는_그대로_둔다()
    {
        var area = new Rect(-1920, -300, 1920, 1040);
        var (left, right) = SideBySideLayout.Halves(area);
        Assert.Equal(Box(left), Box(SideBySideLayout.ClampInto(left, area)));
        Assert.Equal(Box(right), Box(SideBySideLayout.ClampInto(right, area)));
    }

    // MARK: 나란히 보는 동안 최대화하지 않기

    // 마디 창의 흔한 스타일 — WS_OVERLAPPEDWINDOW(캡션 · 시스템 메뉴 · 크기 바꾸기 테두리 · 최소화 · 최대화) + WS_VISIBLE + WS_CLIPCHILDREN.
    private const long Overlapped = 0x00CF0000 | 0x10000000 | 0x02000000;
    private const long MinimizeBox = 0x00020000;
    private const long ThickFrame = 0x00040000;

    [Fact]
    public void 짝지은_동안은_최대화_단추_비트만_뺀다()
    {
        var locked = SideBySideLayout.WithoutMaximizeBox(Overlapped);
        Assert.Equal(0, locked & SideBySideLayout.MaximizeBox);
        // 최소화 · 크기 바꾸기 테두리 · 나머지는 그대로 — 최소화 · 크기 바꾸기 · Win+←/→는 그대로 된다.
        Assert.Equal(Overlapped & ~SideBySideLayout.MaximizeBox, locked);
        Assert.NotEqual(0, locked & MinimizeBox);
        Assert.NotEqual(0, locked & ThickFrame);
    }

    [Fact]
    public void 끝내면_켜기_전의_최대화_단추_비트를_되돌린다()
    {
        var locked = SideBySideLayout.WithoutMaximizeBox(Overlapped);
        Assert.Equal(Overlapped, SideBySideLayout.RestoreMaximizeBox(locked, Overlapped));
        // 켜기 전에 없었으면 되살리지 않는다.
        var without = Overlapped & ~SideBySideLayout.MaximizeBox;
        Assert.Equal(without, SideBySideLayout.RestoreMaximizeBox(without, without));
    }

    /// <summary>그 사이 다른 비트가 바뀌었으면 지금 값을 따른다 — 켜기 전 스타일 전체로 덮어쓰지 않는다.</summary>
    [Fact]
    public void 되돌릴_때_다른_비트는_지금_값을_따른다()
    {
        var locked = SideBySideLayout.WithoutMaximizeBox(Overlapped);
        const long Disabled = 0x08000000; // WS_DISABLED — 모달 대화 상자가 떠 있는 동안
        var restored = SideBySideLayout.RestoreMaximizeBox(locked | Disabled, Overlapped);
        Assert.Equal(Overlapped | Disabled, restored);
        var noVisible = SideBySideLayout.RestoreMaximizeBox(locked & ~0x10000000L, Overlapped);
        Assert.Equal(0, noVisible & 0x10000000L);
        Assert.NotEqual(0, noVisible & SideBySideLayout.MaximizeBox);
    }

    [Theory]
    [InlineData(0xF030L)] // SystemCommands.MaximizeWindow · 시스템 메뉴
    [InlineData(0xF032L)] // 제목 막대 두 번 누르기(SC_MAXIMIZE | HTCAPTION)
    public void 짝지은_동안의_SC_MAXIMIZE는_삼킨다(long wParam)
    {
        Assert.True(SideBySideLayout.SwallowsMaximize(true, SideBySideLayout.SysCommand, wParam));
        Assert.False(SideBySideLayout.SwallowsMaximize(false, SideBySideLayout.SysCommand, wParam));
    }

    [Theory]
    [InlineData(0xF020L)] // SC_MINIMIZE
    [InlineData(0xF120L)] // SC_RESTORE
    [InlineData(0xF010L)] // SC_MOVE
    [InlineData(0xF012L)] // 제목 막대 끌기(SC_MOVE | HTCAPTION)
    [InlineData(0xF000L)] // SC_SIZE
    [InlineData(0xF060L)] // SC_CLOSE
    public void 다른_시스템_명령은_그대로_둔다(long wParam)
    {
        Assert.False(SideBySideLayout.SwallowsMaximize(true, SideBySideLayout.SysCommand, wParam));
    }

    [Fact]
    public void WM_SYSCOMMAND가_아닌_메시지는_보지_않는다()
    {
        Assert.False(SideBySideLayout.SwallowsMaximize(true, 0x0111 /* WM_COMMAND */, 0xF030));
        Assert.False(SideBySideLayout.SwallowsMaximize(true, 0x0005 /* WM_SIZE */, 0xF030));
    }
}
