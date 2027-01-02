// 도구 막대 아이콘을 누르면 편집기를 탭 없는 창으로 연다. 파일 앱에서 여는 길은 매니페스트의 `file_handlers`가 맡는다.
chrome.action.onClicked.addListener(() => {
  void chrome.windows.create({ url: chrome.runtime.getURL("index.html"), type: "popup", width: 1100, height: 800 });
});
