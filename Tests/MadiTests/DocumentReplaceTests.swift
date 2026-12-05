import XCTest
// Core sources are compiled into this bundle directly; no module import needed.

/// 찾아 바꾸기의 규칙(`DocumentReplace`). 찾기는 `DocumentSearch` 그대로이고, 여기서 보는 것은
/// **찾은 범위가 곧 바뀌는 범위인가**와 **모두 바꾸기가 편집 하나인가**다.
final class DocumentReplaceTests: XCTestCase {

    // MARK: 기준선

    func testBaselineReplacesEveryMatchInOneEdit() {
        let text = "ab ab ab" as NSString
        let outcome = DocumentReplace.all(in: text, query: "ab", with: "X")
        XCTAssertEqual(outcome?.count, 3)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "X X X")
        // 편집 하나다 — 범위는 첫 일치의 시작부터 마지막 일치의 끝까지 **이어진 하나**.
        XCTAssertEqual(outcome?.edit.range, NSRange(location: 0, length: 8))
    }

    func testBaselineReplaceOneLeavesTheRestAlone() {
        let text = "ab ab" as NSString
        let edit = DocumentReplace.one(NSRange(location: 3, length: 2), in: text, query: "ab", with: "X")
        XCTAssertEqual(edit?.applied(to: text as String), "ab X")
        XCTAssertEqual(edit?.range, NSRange(location: 3, length: 2))
    }

    // MARK: 찾기 규칙을 그대로 쓴다

    func testReplacesWhatCaseInsensitiveSearchFound() {
        let text = "Hello HELLO hello" as NSString
        let outcome = DocumentReplace.all(in: text, query: "hello", with: "안녕")
        XCTAssertEqual(outcome?.count, 3)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "안녕 안녕 안녕")
    }

    func testReplacesWhatDiacriticInsensitiveSearchFound() {
        let text = "café cafe" as NSString
        let outcome = DocumentReplace.all(in: text, query: "cafe", with: "tea")
        XCTAssertEqual(outcome?.count, 2)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "tea tea")
        // 분음부호를 무시하고 찾았으므로 `café`의 **네 글자**가 바뀐다 — 찾은 글자와 바뀐 글자가 같다.
        let match = DocumentSearch.matches(in: text, query: "cafe")[0]
        XCTAssertEqual(text.substring(with: match), "café")
        XCTAssertEqual(DocumentReplace.one(match, in: text, query: "cafe", with: "tea")?
            .applied(to: text as String), "tea cafe")
    }

    func testOverlappingQueryFollowsSearchNonOverlapRule() {
        let text = "aaaa" as NSString
        XCTAssertEqual(DocumentSearch.matches(in: text, query: "aa").map(\.location), [0, 2])
        let outcome = DocumentReplace.all(in: text, query: "aa", with: "b")
        XCTAssertEqual(outcome?.count, 2)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "bb")
    }

    func testKoreanReplacementKeepsUTF16Offsets() {
        let text = "검색 기능 검색" as NSString
        let outcome = DocumentReplace.all(in: text, query: "검색", with: "찾기")
        XCTAssertEqual(outcome?.count, 2)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "찾기 기능 찾기")
    }

    // MARK: 끝나는가 · 빈 바꿀 말

    func testReplaceAllTerminatesWhenTheReplacementContainsTheQuery() {
        let text = "a a a" as NSString
        let outcome = DocumentReplace.all(in: text, query: "a", with: "aa")
        // 일치는 **고치기 전** 글에서 한 번 센다 — 넣은 `aa` 안을 다시 훑지 않으므로 세 곳이다.
        XCTAssertEqual(outcome?.count, 3)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "aa aa aa")
    }

    func testReplaceAllTerminatesWhenTheReplacementIsTheQueryItself() {
        let text = "x x" as NSString
        let outcome = DocumentReplace.all(in: text, query: "x", with: "x")
        XCTAssertEqual(outcome?.count, 2)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "x x")
    }

    func testEmptyReplacementDeletes() {
        let text = "큰글 큰글" as NSString
        let outcome = DocumentReplace.all(in: text, query: "큰", with: "")
        XCTAssertEqual(outcome?.count, 2)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "글 글")
        let one = DocumentReplace.one(NSRange(location: 0, length: 1), in: text, query: "큰", with: "")
        XCTAssertEqual(one?.applied(to: text as String), "글 큰글")
    }

    func testNoMatchGivesNothingToDo() {
        XCTAssertNil(DocumentReplace.all(in: "abc" as NSString, query: "zz", with: "x"))
        XCTAssertNil(DocumentReplace.all(in: "abc" as NSString, query: "", with: "x"))
        XCTAssertNil(DocumentReplace.all(in: "abc" as NSString, query: "   ", with: "x"))
    }

    // MARK: 숨긴 표식 둘레 — 찾은 글자와 바뀐 글자가 같다

    /// 라이브 프리뷰는 `**` · `](주소)`를 폭 0으로 그리지만 글자는 문서에 그대로 있다. 찾기도 바꾸기도
    /// 그 **원문** 위에서 도므로, 표식을 건너뛰는 '보이는 글' 좌표 변환이 없다.
    func testReplacementIsAddressedInTheSourceAroundHiddenMarkers() {
        let text = "앞 **굵게** 뒤" as NSString
        let match = DocumentSearch.matches(in: text, query: "굵게")
        XCTAssertEqual(match.count, 1)
        XCTAssertEqual(text.substring(with: match[0]), "굵게")
        let edit = DocumentReplace.one(match[0], in: text, query: "굵게", with: "진하게")
        // 표식은 그대로 남고 안쪽 글자만 바뀐다.
        XCTAssertEqual(edit?.applied(to: text as String), "앞 **진하게** 뒤")
    }

    func testMarkersThemselvesCanBeFoundAndReplaced() {
        let text = "**굵게** 그리고 **더**" as NSString
        let outcome = DocumentReplace.all(in: text, query: "**", with: "_")
        XCTAssertEqual(outcome?.count, 4)
        XCTAssertEqual(outcome?.edit.applied(to: text as String), "_굵게_ 그리고 _더_")
    }

    func testReplacementSpanningAMarkerBoundaryTakesExactlyTheFoundCharacters() {
        // 질의가 숨은 표식 **안으로 걸친다**(`게**`). 찾은 세 글자가 그대로 바뀐다.
        let text = "**굵게** 뒤" as NSString
        let match = DocumentSearch.matches(in: text, query: "게**")
        XCTAssertEqual(match.count, 1)
        XCTAssertEqual(text.substring(with: match[0]), "게**")
        let edit = DocumentReplace.one(match[0], in: text, query: "게**", with: "음")
        XCTAssertEqual(edit?.applied(to: text as String), "**굵음 뒤")
    }

    func testLinkTargetIsPlainSourceToReplace() {
        let text = "[마디](https://example.com) 와 [또](https://example.com)" as NSString
        let outcome = DocumentReplace.all(in: text, query: "https://example.com", with: "https://madi.app")
        XCTAssertEqual(outcome?.count, 2)
        XCTAssertEqual(outcome?.edit.applied(to: text as String),
                       "[마디](https://madi.app) 와 [또](https://madi.app)")
    }

    // MARK: 낡은 범위

    func testStaleRangeIsRefused() {
        let text = "ab cd" as NSString
        XCTAssertTrue(DocumentReplace.stillMatches(NSRange(location: 0, length: 2), in: text, query: "ab"))
        // 글이 바뀌어 그 자리에 다른 글자가 있다 — 바꾸지 않는다.
        XCTAssertFalse(DocumentReplace.stillMatches(NSRange(location: 3, length: 2), in: text, query: "ab"))
        XCTAssertNil(DocumentReplace.one(NSRange(location: 3, length: 2), in: text, query: "ab", with: "X"))
        // 글 밖으로 나간 범위도.
        XCTAssertFalse(DocumentReplace.stillMatches(NSRange(location: 4, length: 9), in: text, query: "ab"))
    }

    func testStaleRangeCheckAllowsOnlyTheWholeRange() {
        // 범위 **안에** 질의가 있을 뿐 범위 전체가 질의가 아니면 거른다 — 안 그러면 찾은 것보다 넓은
        // 글자를 바꾼다.
        let text = "xabx" as NSString
        XCTAssertFalse(DocumentReplace.stillMatches(NSRange(location: 0, length: 4), in: text, query: "ab"))
        XCTAssertTrue(DocumentReplace.stillMatches(NSRange(location: 1, length: 2), in: text, query: "ab"))
    }

    // MARK: 캐럿

    func testCaretLandsAfterTheInsertedText() {
        let text = "ab ab" as NSString
        let edit = DocumentReplace.one(NSRange(location: 0, length: 2), in: text, query: "ab", with: "XYZ")
        XCTAssertEqual(edit?.selection, NSRange(location: 3, length: 0))
        // 그 자리부터 다음 일치를 찾으면 넣은 글 안에 걸리지 않는다.
        let after = edit!.applied(to: text as String) as NSString
        let next = DocumentSearch.index(ofMatchAtOrAfter: edit!.selection.location,
                                        in: DocumentSearch.matches(in: after, query: "ab"))
        XCTAssertEqual(next, 0)
        XCTAssertEqual(DocumentSearch.matches(in: after, query: "ab")[next!].location, 4)
    }

    func testReplaceAllCaretLandsAtTheEndOfTheRewrittenSpan() {
        let text = "ab ab" as NSString
        let outcome = DocumentReplace.all(in: text, query: "ab", with: "X")!
        XCTAssertEqual(outcome.edit.applied(to: text as String), "X X")
        XCTAssertEqual(outcome.edit.selection, NSRange(location: 3, length: 0))
    }

    // MARK: 망가뜨려 보기의 전제

    /// 모두 바꾸기를 **앞에서부터 따로** 고치면 뒤 범위가 길이 차이만큼 밀린다 — 이 시험이 그 전제를
    /// 재어 둔다. 변형(각 일치를 따로 고치는 판)이 이 틀린 결과를 내는 것이 바로 결함이다.
    func testPerMatchEditingWouldSlideLaterRanges() {
        let text = "ab ab ab" as NSString
        let matches = DocumentSearch.matches(in: text, query: "ab")
        var naive = text as String
        for match in matches {                       // 범위를 고치지 않고 앞에서부터 적용
            naive = (naive as NSString).replacingCharacters(in: match, with: "XYZ")
        }
        XCTAssertNotEqual(naive, "XYZ XYZ XYZ", "앞에서부터 따로 고치면 뒤 범위가 밀린다")
        XCTAssertEqual(DocumentReplace.all(in: text, query: "ab", with: "XYZ")?
            .edit.applied(to: text as String), "XYZ XYZ XYZ")
    }

    /// 모두 바꾸기의 범위는 **첫 일치부터 마지막 일치까지**이고 문서 전체가 아니다 — 앞뒤의 글은
    /// 편집에 들어가지 않는다(큰 문서에서 다시 칠할 자리가 그만큼 좁다).
    func testReplaceAllSpansOnlyFromTheFirstToTheLastMatch() {
        let text = "머리말 ab 가운데 ab 꼬리말" as NSString
        let outcome = DocumentReplace.all(in: text, query: "ab", with: "X")!
        XCTAssertEqual(outcome.edit.range.location, 4)
        XCTAssertEqual(NSMaxRange(outcome.edit.range), 13)
        XCTAssertEqual(outcome.edit.applied(to: text as String), "머리말 X 가운데 X 꼬리말")
    }
}
