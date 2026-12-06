import Foundation

/// 찾아 바꾸기의 규칙. 찾는 일은 `DocumentSearch`가 그대로 하고, 이것은 **찾은 범위를 무엇으로 바꿀지**만 센다.
///
/// 두 가지를 설계로 못박았다.
///
/// 1. **바꾸는 자리는 원문 마크다운의 그 범위다.** 찾기가 이미 원문(`storage.string`) 위에서 돌므로 찾은 범위가 곧
///    원문의 범위다 — 라이브 프리뷰가 숨긴 표식(`**`, 링크의 `](주소)`)은 글자로 문서에 남아 있고 폭만 0이다
///    (`MarkdownEditorView`의 글리프 숨기기). 그래서 찾은 글자와 바뀌는 글자가 늘 같다. 화면에서 안 보이는 표식을
///    질의에 적으면 그 표식이 찾히고 그 표식이 바뀐다. 화면 좌표나 '보이는 글'로 옮기는 단계는 없다 — 그 단계를 두면
///    표식 둘레에서 한 글자씩 밀린다.
///
/// 2. **모두 바꾸기는 편집 하나다.** 찾은 곳마다 따로 고치면 실행 취소가 조각마다 남고(⌘Z를 N번 눌러야 돌아온다),
///    앞에서부터 고치는 동안 뒤 범위가 길이 차이만큼 밀린다. 그래서 첫 일치의 시작부터 마지막 일치의 끝까지를 **한
///    범위**로 잡아 그 안을 다시 지어 올린다(`TextEdit`). 범위는 모두 **고치기 전** 글의 오프셋이다.
public struct DocumentReplace: Sendable {

    /// 모두 바꾸기의 결과 — 편집 하나와 바꾼 곳의 수.
    public struct All: Equatable, Sendable {
        public let edit: TextEdit
        public let count: Int
    }

    /// 이 범위가 아직 그 질의에 맞는가. 찾은 뒤 글이 바뀌었으면(바깥 변경, 다른 편집) 범위가 낡아
    /// **찾은 것과 다른 글자**를 바꾸게 된다 — 그 전에 거른다. 견주는 규칙은 찾기와 같다
    /// (대소문자 · 분음부호 무시).
    public static func stillMatches(_ range: NSRange, in text: NSString, query rawQuery: String) -> Bool {
        let query = DocumentSearch.normalize(rawQuery)
        guard !query.isEmpty, range.length > 0, NSMaxRange(range) <= text.length else { return false }
        let found = text.range(of: query, options: [.caseInsensitive, .diacriticInsensitive], range: range)
        return found == range
    }

    /// 찾은 곳 하나를 바꾸는 편집. 캐럿은 넣은 글 **뒤**에 둔다 — 그 자리부터 다음 일치를 찾으면
    /// 넣은 글 안에 또 걸리지 않는다(바꿀 말이 찾을 말을 품을 때).
    public static func one(_ range: NSRange, in text: NSString, query: String,
                           with replacement: String) -> TextEdit? {
        guard stillMatches(range, in: text, query: query) else { return nil }
        let end = range.location + (replacement as NSString).length
        return TextEdit(range: range, replacement: replacement,
                        selection: NSRange(location: end, length: 0))
    }

    /// 찾은 곳 모두를 바꾸는 **편집 하나**. 일치가 없으면 nil이다.
    ///
    /// 일치는 **고치기 전 글에서 한 번** 센다. 바꾼 글을 다시 훑지 않으므로, 바꿀 말이 찾을 말을 품어도
    /// (`a` → `aa`) 끝난다. 다시 훑는 꼴은 그 자리에서 끝나지 않는다.
    public static func all(in text: NSString, query: String, with replacement: String) -> All? {
        let matches = DocumentSearch.matches(in: text, query: query)
        guard let first = matches.first, let last = matches.last else { return nil }
        let span = NSRange(location: first.location, length: NSMaxRange(last) - first.location)

        var rebuilt = ""
        var cursor = first.location
        for match in matches {
            if match.location > cursor {
                rebuilt += text.substring(with: NSRange(location: cursor, length: match.location - cursor))
            }
            rebuilt += replacement
            cursor = NSMaxRange(match)
        }
        let end = span.location + (rebuilt as NSString).length
        return All(edit: TextEdit(range: span, replacement: rebuilt,
                                  selection: NSRange(location: end, length: 0)),
                   count: matches.count)
    }
}
