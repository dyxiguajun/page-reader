# Page Reader

Page Reader is a local Chrome extension that turns the current web page into editable Markdown. Preview the result, optionally mask sensitive details, then copy it to a notes app, editor, issue tracker, or AI chat.

![Page Reader toolbar popup](docs/screenshot.png)

- Read the main content or the whole rendered page, preserving headings, lists, links and table structure.
- Read and copy the entire Markdown output in one click, or edit the preview first.
- Split long captures into numbered parts and check that all parts are present and in order.
- Runs locally on demand. No account, API key, external service, or page upload is required.

## Install

1. Download and extract the [main branch ZIP](https://github.com/dyxiguajun/page-reader/archive/refs/heads/main.zip) or the [v0.5.0 release](https://github.com/dyxiguajun/page-reader/releases/tag/v0.5.0). For the release, use the `page-reader` folder inside `page-reader-0.5.0.zip`.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**.
3. Select the folder containing `manifest.json`. Pin **Page Reader** from the extensions menu.

Use `main` for very long paragraphs without spaces. It splits them without breaking combined characters or emoji. This fix came after the release, although both versions display **0.5.0**.

To update an existing unpacked installation, update its files in place and click **Reload** in `chrome://extensions`. No build step is needed.

## Use

Open the page you want to read and wait for it to load. Choose a scope and click **读取当前页面** to review the preview, or **读取并复制全部 Markdown** to capture and copy the selected scope immediately.

**完整提取** (Full Fidelity) is the default and can include personal details, visible credentials, and full URLs. Choose **隐私保护** (Privacy) before capturing content you plan to share, then review the result. The masking rules are heuristics. The popup keeps the preview in memory only; closing it discards the preview, but the system clipboard retains anything you copied.

The extension reads rendered content. Browser settings pages, the extension store, and cross-origin frames may be inaccessible. It does not read form values or automatically expand collapsed content, paginate, or submit anything. Old copied parts should be recopied in the current version before verification.

## 中文速览

如需分片复制没有空格的超长段落，请下载 [main 分支源码](https://github.com/dyxiguajun/page-reader/archive/refs/heads/main.zip)。它和发布包都显示 0.5.0，但发布包不含这项修复。

在 `chrome://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，选中包含 `manifest.json` 的目录。打开目标网页后，可先读取并编辑预览，或用「读取并复制全部 Markdown」一步完成。默认完整提取；分享前可选择「隐私保护」并复核内容。

[Development and tests](docs/DEVELOPMENT.md) · [Privacy and permissions](docs/SECURITY.md) · [MIT + NO CLAUDE (MITNC-1.0)](LICENSE) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md) · [Changelog](docs/CHANGELOG.md)
