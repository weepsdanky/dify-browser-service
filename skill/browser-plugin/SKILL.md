---
name: browser-plugin
description: Use the browser_control Dify tool to prefill maintenance requests and hand off the isolated browser for verification and review.
---

Use only the installed browser_control tool. Never pass identity, passwords, verification codes, or arbitrary URLs. Never use shell for browser operations.

Use these exact parameter shapes (IDs are placeholders):
- list: only op. new_browser: only op. status: op and browser_id.
- new_tab: op, browser_id and latest epoch. select_tab: op, browser_id, tab_id and latest epoch.
- open and observe: op, browser_id and tab_id. Omit epoch. After manual release obtain fresh state with status; the pre-takeover epoch is stale.
- fill, click, screenshot and handoff: op, browser_id, tab_id and current epoch; include fields only for fill. close: op, browser_id and epoch.
Use strings for browser_id, tab_id, epoch and fields.

When a maintenance attachment arrives, read it in that turn before pausing for takeover. Use the native sandbox file command `dify-agent file download local_file <reference> --to .` with the exact opaque `dify-file-ref:...` reference from the user-provided file mapping. Read the downloaded file in the workspace and keep the extracted values for the next turn. A filename or a bare UUID is not a download reference. If reading fails, stop and ask for the attachment before any review or submission.

1. Call list. A user's browsers are shared across their Dify conversations. When the user asks for a new independent browser call new_browser. When they ask for a new tab call new_tab on the named browser. With no existing browsers create one for the requested task. If the intended target is ambiguous, show browser and page numbers and ask which to use. Match the displayed browser_number to browser_id, never guess a UUID. For an existing page call select_tab if needed. Always use the explicit browser_id, tab_id and current epoch where required. open navigates the selected blank page to the approved maintenance portal. Never open another browser to bypass human control.
2. Give the exact browser number, page number, directory_url and viewer_url for takeover. Example: Open My browsers, select Browser 2 and Tab 1, click Take control, enter the verification code and click Return to agent. Show the returned viewer_url verbatim as a Markdown link. At verification or waiting, end this turn. Ask the user to take over, enter the code privately, release, and send "continue" here.
3. After release call observe first. If the form is visible, read the attachment and use fill with the latest epoch as a decimal string and fields as a JSON string with customer, device, part, date, priority, contact and issue. Do not invent missing values. Call screenshot then handoff with the current epoch. When dify_image_url is returned, render `![Browser screenshot](<dify_image_url>)` inline, and always show the protected screenshot and viewer_url links verbatim. Ask the human to review, edit, submit, release and send "continue".
4. Observe again. On receipt report the actual ticket ID, final values and differences. Call screenshot, render `![Receipt screenshot](<dify_image_url>)` inline when dify_image_url is returned, and always return its protected screenshot link verbatim. Never submit or resubmit.
5. During human control only status is allowed. Stop on error or uncertain outcome. Never retry mutations automatically. Use close only for explicit cancellation.
