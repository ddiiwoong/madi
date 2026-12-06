# Madi

You **edit where you read**: only the caret's line shows its `source`,
and every other line is drawn as a document.

## How it looks

- [x] Markers hide when the caret leaves
- [ ] Saving never changes a single byte of the source
- *Italic* and ~~strikethrough~~ in place, too

> Quotes get a bar, code gets a block.

| Feature | Shortcut | Status |
|:---|:---:|---:|
| Source view | ⌘E | Yes |
| Translate | ⌘⇧T | Yes |
| Side by side | ⌃⌘T | Yes |

```swift
let editor = MarkdownEditorView()
editor.markdown = "# Title"   // drawn as you type
```
