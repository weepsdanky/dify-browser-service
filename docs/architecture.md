# Browser ownership and control

```mermaid
flowchart LR
  A[Dify New Agent] --> S[browser-plugin Skill]
  S --> P[browser_control Tool Plugin]
  P -->|Signed request with runtime.user_id| B[Browser Service]
  B -->|Check browser ownership| W[Isolated Chromium container]
  W --> T[Browser tabs]
  U[Signed-in user] --> R[React browser directory]
  R -->|Choose a browser and tab| V[noVNC desktop over HTTPS]
  V -->|Check session and control rights| B
```

## Identity and isolation

The plugin takes the user ID from the Dify SDK. The model cannot set the identity through tool parameters. Each published app uses a separate signing key. The service verifies the EndUser through Dify or uses an [administrator-defined mapping](plugin.md).

The same EndUser can reuse a browser across conversations in one published app. A person may have different EndUser IDs in different apps. Each `new_browser` call creates a container with its own profile. Tabs within a browser share cookies and control.

## Selecting a target

The `list` operation returns the user's browser numbers, IDs, tabs, active tab and current state. The agent shows the numbers to the user and passes explicit `browser_id` and `tab_id` values to the tool. If several targets match, the agent asks which one to use.

## Human handoff

1. The portal verifies the Dify session or prompts the user to sign in. The desktop starts in view-only mode.
2. **Take control** activates the selected tab. The service checks the control epoch before writes and blocks agent reads, writes and screenshots across the browser while a person has control.
3. **Return to agent** revokes write access and closes the old WebSocket. The user replies "continue" in Dify. The agent must call `observe` before making changes.
4. Disconnecting or reaching the lease timeout leaves the agent waiting. The user must reclaim and explicitly return control.

## Lifecycle and verification

A single scheduler keeps worker and tab mappings in memory. On restart it removes old containers belonging to its deployment. Defaults are eight browsers, up to twelve managed tabs per browser and a 30-minute idle timeout.

Test with two accounts and at least two conversations. Check that the same user can select an existing browser, that new browsers have separate profiles and that the selected tab matches the desktop. A second account must be unable to list, control or take over the first account's browser. Verify that the agent reads the correct page after handoff. For a new site, also test attachment handling, human submission and receipt verification.
