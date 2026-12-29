<p align="center">
  <img src="docs/mark.png" width="64" alt="Page Reader scan icon">
</p>

<h1 align="center">Page Reader</h1>

<p align="center">Turn a Chrome tab into editable Markdown without uploading the page.</p>

<p align="center">
  <a href="manifest.json"><img src="https://img.shields.io/badge/Manifest%20V3-285DA1?style=flat&amp;logo=googlechrome&amp;logoColor=white" alt="Manifest V3"></a>
  <a href="src/popup.js"><img src="https://img.shields.io/badge/JavaScript-364154?style=flat&amp;logo=javascript&amp;logoColor=white" alt="JavaScript"></a>
  <a href="src/markdown.js"><img src="https://img.shields.io/badge/Markdown-364154?style=flat&amp;logo=markdown&amp;logoColor=white" alt="Markdown"></a>
  <a href="playwright.config.js"><img src="https://img.shields.io/badge/Playwright-276849?style=flat" alt="Playwright"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#use">How to use</a> ·
  <a href="docs/SECURITY.md">Privacy &amp; permissions</a> ·
  <a href="#中文速览">中文速览</a> ·
  <a href="#built-with">Built with</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
    <img src="docs/screenshot.png" alt="Page Reader in Privacy mode with a masked email address, Markdown headings and a list in the editable preview" width="760">
  </picture>
  <br><sub>Popup preview on a local sample page. Privacy mode masks the contact email; Full Fidelity is the default.</sub>
</p>

- Read the main content or the whole rendered page, preserving headings, lists, links and table structure.
- Read and copy the entire Markdown output in one click, or edit the preview first.
- Split long captures into numbered parts and check that all parts are present and in order.
- Run it on demand, without an account or API key.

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

## Built with

| Feature | Implementation |
| --- | --- |
| Capture | The [extension manifest](manifest.json) requests access on demand. The [extractor](src/extractor.js) reads the rendered page. |
| Review | [Markdown conversion](src/markdown.js) keeps document structure. [Privacy mode](src/redact.js) masks sensitive text in the preview. |
| Copy | [Chunking](src/chunks.js) numbers long sections and checks their order. [Browser tests](tests/) cover the popup and extraction flow. |

## 中文速览

如需分片复制没有空格的超长段落，请下载 [main 分支源码](https://github.com/dyxiguajun/page-reader/archive/refs/heads/main.zip)。它和发布包都显示 0.5.0，但发布包不含这项修复。

在 `chrome://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，选中包含 `manifest.json` 的目录。打开目标网页后，可先读取并编辑预览，或用「读取并复制全部 Markdown」一步完成。默认完整提取；分享前可选择「隐私保护」并复核内容。

[Development and tests](docs/DEVELOPMENT.md) · [Privacy and permissions](docs/SECURITY.md) · [MIT + NO CLAUDE (MITNC-1.0)](LICENSE) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md) · [Changelog](docs/CHANGELOG.md)
