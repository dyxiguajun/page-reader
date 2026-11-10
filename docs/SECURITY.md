# Privacy and permissions

Page Reader reads the current tab only when a capture is requested. It works on the rendered DOM and does not send page content to a server, follow captured URLs, submit forms, or read form values, cookies, browser storage belonging to the page, or JavaScript application state. Same-origin frames can be read when accessible. Browser-restricted pages and cross-origin frames are reported rather than bypassed.

| Permission | Use |
| --- | --- |
| `activeTab` | Access to the current tab when invoked |
| `scripting` | Run the read-only DOM extractor |
| `clipboardWrite` | Copy Markdown at the user's request |
| `storage` | Save a small allowlist of preferences locally |

Captures, link audits, edited previews and pasted parts are kept in the popup's memory. The system clipboard retains copied text independently. The extension has no standing host permissions, background worker, or telemetry, and its extension-page policy disables network connections.

Full Fidelity is the default and does not mask personal text or allowed URL components. Privacy mode masks recognizable emails, explicitly labeled personal identifiers, some phone numbers and addresses, and visible credentials. It also hides sensitive URL components. Unlabeled numbers may be ordinary data and are not treated as personal identifiers based on a number pattern alone. These heuristics can miss values or over-mask them; review the output before sharing.

Link scheme checks and local Safe Links decoding are available in both modes. The decoder does not visit the wrapped target. A decoded URL has not been verified. Web page text is untrusted input; Markdown exports label it as quoted material.
