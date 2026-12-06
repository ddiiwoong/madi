import XCTest

/// 시험 대상(`MadiTests`)은 앱의 소스를 **직접 컴파일한다**(`project.yml`의 `MadiTests.sources`). 그래서 앱 모듈 `Madi`를
/// 들여오면(import) 안 된다. 빌드해 둔 앱이 있는 폴더에서는 지나가지만, 새로 받은 폴더에서는 두 대상이 서로 기다리지 않고(대상 의존 없음)
/// 함께 빌드되어 시험 대상이 `Unable to resolve module dependency: 'Madi'`로 멈춘다 — 0.1.8을 새 worktree에서 `make release`로
/// 낼 때 그렇게 멈췄다(2026-12-06). 들여올 까닭도 없다: 앱의 형은 이미 이 시험 모듈 안에 있다.
final class TestTargetImportTests: XCTestCase {
    func testNoTestFileImportsTheAppModule() throws {
        let tests = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let files = try FileManager.default.contentsOfDirectory(at: tests, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "swift" }
        // 전제: 정말 이 폴더의 시험 파일들을 훑는다(경로가 틀리면 빈 목록이라 아래 단언이 헛되이 초록이 된다).
        XCTAssertGreaterThan(files.count, 50)
        XCTAssertTrue(files.contains { $0.lastPathComponent == "TestTargetImportTests.swift" })

        var offenders: [String] = []
        for file in files {
            let text = try String(contentsOf: file, encoding: .utf8)
            if Self.importsAppModule(text) { offenders.append(file.lastPathComponent) }
        }
        XCTAssertEqual(offenders.sorted(), [], "시험 파일이 앱 모듈 Madi를 들여온다 — 그 줄을 지운다(위 설명)")
    }

    /// 규칙 자체의 사례 — 주석 안의 글은 세지 않고, `MadiCore` 같은 다른 이름은 걸리지 않는다.
    func testDetectorCases() {
        XCTAssertTrue(Self.importsAppModule("import XCTest\n@testable import Madi\n"))
        XCTAssertTrue(Self.importsAppModule("  import Madi\n"))
        XCTAssertTrue(Self.importsAppModule("import struct Madi.BlockDocument\n"))
        XCTAssertFalse(Self.importsAppModule("import XCTest\n"))
        XCTAssertFalse(Self.importsAppModule("import MadiCore\n"))
        XCTAssertFalse(Self.importsAppModule("// @testable import Madi\n"))
        XCTAssertFalse(Self.importsAppModule("/// 예전에는 `@testable import Madi`를 썼다\n"))
        XCTAssertFalse(Self.importsAppModule("/*\n@testable import Madi\n*/\n"))
    }

    static func importsAppModule(_ text: String) -> Bool {
        var inBlockComment = false
        for raw in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if inBlockComment {
                if line.contains("*/") { inBlockComment = false }
                continue
            }
            if line.hasPrefix("/*") {
                inBlockComment = !line.contains("*/")
                continue
            }
            if line.hasPrefix("//") { continue }
            if line.range(of: #"^(@testable\s+)?import\s+(\w+\s+)?Madi(\.|\s|$)"#, options: .regularExpression) != nil {
                return true
            }
        }
        return false
    }
}
