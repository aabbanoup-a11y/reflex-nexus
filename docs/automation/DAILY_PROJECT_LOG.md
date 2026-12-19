# AbanoubAI Daily Project Research — 2026-12-18

## Scope and verified baseline
- Repository: `aabbanoup-a11y/reflex-nexus`
- Baseline commit inspected: `93000f88a61900f9e5c7e28779cfa0c62a25de98`
- PR #54 remains open, draft, and unmerged.
- Windows workflow run `49611276548` completed successfully. CI evidence includes llama-server build, Qwen3 0.6B CPU inference smoke test, frontend build, 8 Rust tests passing, NSIS installer build, and artifact upload. No clean install or runtime test on the user's HP laptop has been verified.
- Current UI code already supports create/open/rename/delete/archive/restore, import/export, streaming responses, and plan-before-execute for agent tasks. It does not currently expose a pinned/favorite conversation marker.
- Current Windows agent tools are limited to file search/list/read/copy/move/rename, system resource inspection, and open/close apps. No general UI Automation tool, keyboard/mouse driver, Wi-Fi manager, or broad Windows settings controller is verified.
- Model manifest pins one Unsloth Qwen3 0.6B GGUF CPU model; preserve this decision.

## Research findings

### 1) Microsoft UI Automation is the strongest native direction for future Windows control
Microsoft documents UI Automation as a Windows accessibility and automation framework that exposes desktop UI elements through a client/provider model and works across Win32, WPF, and other control frameworks. This is a better foundation for reliable typed actions than giving the model unrestricted shell or arbitrary keyboard/mouse access.
- Official overview: https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-uiautomationoverview
- Client overview: https://learn.microsoft.com/en-us/windows/desktop/WinAuto/uiauto-clientsoverview
- Evidence: UIA clients can inspect UI elements and invoke supported control patterns; Microsoft identifies automation/testing and assistive technology as intended use cases.
- Fit: native Windows API, no cloud inference, suitable direction for a constrained Rust/Tauri adapter.
- Risks: support varies by app/provider; different-user/elevation boundaries matter; some UI actions may require an interactive unlocked desktop. Need capability tests on target Windows version before broad promises.

### 2) Microsoft WinApp CLI provides a newer agent-oriented UIA command surface, but should be evaluated rather than blindly bundled
Microsoft Learn's current WinApp CLI UI Automation page describes `winapp ui` for inspecting and interacting with Win32, WPF, WinForms, Electron, and WinUI 3 apps. Most operations use UIA patterns; input-injection operations require an unlocked interactive desktop and foreground target. This makes it a useful research reference and potential test harness, not automatically a production dependency.
- Official documentation: https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/ui-automation
- Fit: demonstrates a clear inspect → search → invoke/set-value → verify workflow.
- Risks: dependency maturity, install footprint, Windows version requirements, CLI availability, and interactive desktop constraints must be established before bundling. Prefer direct typed API integration if the dependency adds unacceptable size or installation burden.

### 3) Tauri's shell plugin explicitly supports command allowlists and argument scopes
Tauri documents that shell command execution is restricted by configured scopes and permissions; dangerous commands are blocked unless explicitly allowed.
- Official docs: https://v2.tauri.app/reference/javascript/shell/
- Recommendation: do not expose arbitrary shell execution to Qwen. If process launching is needed, keep a fixed executable allowlist and typed validated arguments, and test deny-by-default behavior.

### 4) llama.cpp server already supports local structured workflows
The upstream llama.cpp server documents CPU/GPU quantized inference, OpenAI-compatible chat and embeddings endpoints, schema-constrained JSON output, function calling/tool use, monitoring, and streaming.
- Official upstream docs: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
- Recommendation: retain the current pinned llama.cpp/Qwen stack. Benchmark before changing server flags or model; the target laptop is CPU-only with 8 GB RAM.

## Prioritized backlog

### Immediate next change — conversation pin/favorite marker
Reason: explicit product requirement, small surface area, no new external dependency, and already-supported conversation CRUD/archive UI makes this a low-risk additive improvement.
- Inspect SQLite conversation schema and current serialization/import/export paths first.
- Add a persisted boolean or equivalent marker with a safe migration/default for existing databases.
- Add a star/pin toggle to the conversation list and sort pinned active conversations ahead of unpinned ones without changing archive semantics.
- Include the marker in import/export with backward-compatible defaults.
- Add Rust migration/CRUD tests and UI behavior tests or static checks.
- Acceptance: marker survives app restart, export/import, archive/restore; deleting a conversation removes its marker; old backups import successfully.
- Candidate files: `desktop-app/src/main.rs`, `desktop-app/ui/app.js`, `desktop-app/ui/index.html`, `desktop-app/ui/styles.css`.

### Next capability expansion — typed Windows UI Automation adapter
- Prototype a narrow allowlisted set of operations: inspect app/window, find element by accessible name/type, read value, invoke button, set value in an approved field, and verify resulting state.
- Never accept arbitrary selectors/commands from the model without validation and user-approved plan scope.
- Keep keyboard/mouse injection out of the first iteration; use UIA control patterns first.
- Acceptance: automated tests against a harmless test app; unsupported controls return explicit errors; no interaction with secure desktop/UAC; no privilege escalation.

### Reliability hardening
- Fix idempotency for copy/move/rename before resuming interrupted tasks.
- Define deterministic recovery for multiple interrupted tasks.
- Verify app launch/close outcomes rather than trusting process-start return values.
- Add a clean-install/offline smoke test and target-device performance measurements.

## Decision for today's implementation task
Implement the conversation pin/favorite marker first, because it is a user-requested missing feature with a small, testable change and does not increase installer size or model memory. Do not begin the broad UI Automation feature until the pinned-conversation behavior and existing agent reliability are validated.

## Known blockers for the blocker-resolution task
1. No target-device test evidence on HP EliteBook 840 G1; CI is not a substitute.
2. UI Automation support and compatibility must be tested on the actual Windows build.
3. Agent file operations need idempotency guarantees before reliable resume.
4. The current workflow artifact is temporary and expires; a release is not published, and user approval is required before release/merge.
5. No blocker requires the user to manually edit code or send credentials. A connector may be requested only if an actual missing integration is found.

## Source freshness and evidence limits
Sources checked on 2026-12-18. Microsoft Learn and Tauri official documentation are primary sources; llama.cpp upstream README is the project's official technical reference. WinApp CLI is treated as a candidate for evaluation, not a production-ready bundled dependency. No claims are made about benchmarks or target-device performance.


## Implementation phase — 2026-12-18

### Change delivered to a review branch
- Selected the highest-priority small product gap: conversation pin/favorite marker.
- Branch: `feat/conversation-pinning-20261218`
- Code commits:
  - Rust persistence, migration, import/export compatibility, command and regression tests: `c3c9e64aae56d07f78a3a24a262d9f2e434facde`
  - Sidebar pin toggle and pinned-first ordering: `52d97e5be8987b9ad531fbb830204cf7b4fb9f0b`
  - Pinned visual state styling: `e94881465b7e30498c645b0ba6a37e84c6681bac`
- Files changed:
  - `desktop-app/src/main.rs`
  - `desktop-app/ui/app.js`
  - `desktop-app/ui/styles.css`

### Implemented behavior
- Added a SQLite `pinned` column through an idempotent migration with default false, preserving existing conversation rows.
- Added `set_conversation_pinned` Tauri command with conversation-ID validation and registered it in the invoke handler.
- Added pinned state to conversation list results; pinned chats sort before unpinned chats within the active/archived view.
- Added star toggle in the sidebar with accessible label/pressed state and visual treatment.
- Included pin state in conversation export/import. `#[serde(default)]` preserves compatibility with older version-1 backups that lack the field.
- Added Rust regression tests for idempotent migration, existing-row default, persistence, and legacy-backup compatibility.

### Validation status
- Static read-back confirms the changed Rust/UI/CSS content and command wiring.
- GitHub Actions lookup for the implementation commit's `push` event returned no runs. No Rust test, frontend test, or Windows build has yet been reported for this branch.
- Therefore this change is **implemented in the branch but not yet tested by CI**. Do not describe it as completed or ready to install until CI passes.
- Next: open a draft PR against `feat/local-computer-agent-20261213` (the head branch underlying PR #54) to trigger PR validation, then inspect every job and fix any failure.
- No merge, release, or change to `main` was performed.


## Research and planning phase — 2026-12-19

### Verified baseline
- Repository default branch: `main`; no changes were made to it.
- PR #54 remains open/Draft, head `93000f88a61900f9e5c7e28779cfa0c62a25de98`. Workflow `49611276548` / Windows job `152780957287` completed successfully: llama-server build, pinned Qwen model staging, one local inference smoke test, frontend build, 8 Rust tests, NSIS installer, artifact upload. Release publishing was skipped.
- Temporary artifact `abanoubai-windows-local-chat`: 393,556,487 bytes; SHA-256 `5f2908094968671e461adc8c397902e755466adea33642da2c0b474765c96eba`; expires 2026-12-29. No permanent GitHub Release and no clean install/device acceptance evidence.
- PR #55 (conversation pinning) is open/Draft, head `ec827403c814e190eba95d07462b3512c0754d39`; CI has not yet been verified for that head. Its code already implements the pin feature, so do not duplicate it.

### Research — sources checked 2026-12-19
1. Qwen official GGUF card: https://huggingface.co/Qwen/Qwen3-0.6B-GGUF — Qwen3 0.6B, Apache-2.0, multilingual claims and 32K context. Upstream ggml-org model card lists Q4_0 around 429 MB and Q8_0 around 805 MB: https://huggingface.co/ggml-org/Qwen3-0.6B-GGUF. These are different quantizations from the current Unsloth Q4_K_M asset (~397 MB); no model swap recommended without Arabic benchmark evidence.
2. llama.cpp releases: https://github.com/ggml-org/llama.cpp/releases — b13418 dated 2026-12-17, with Windows x64 CPU assets listed. Visible notes focus on CUDA/RDNA3, so likely limited direct value to the i5 CPU laptop. Keep current pinned runtime until a tested CPU-relevant change is identified. Server options/memory mapping: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md.
3. Microsoft UI Automation official overview/client/control patterns: https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-uiautomationoverview ; https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-clientsoverview ; https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-controlpatternsoverview. Native Windows API, no extra license cost or cloud dependency; coverage varies by app/provider and needs tests on target Windows. Safer candidate than model-generated arbitrary shell commands, but not yet implemented.
4. Tauri updater signing docs: https://v2.tauri.app/plugin/updater/ — update artifacts require signatures; private signing key must remain secret. Signed updates/rollback are not proven in the current Windows build.

### Best single handoff to implementation task
Harden idempotent recovery of Windows agent file operations (copy/move/rename). Stable step identity, pre/post-state checks, explicit conflict state, and protection against replay after interruption. Acceptance: simulate app interruption after the filesystem operation but before the SQLite completion write, resume twice, and verify there is no duplicate copy, second move, or silent overwrite; conflicts must stop safely; Rust tests and Windows CI must pass. Likely component: `desktop-app/src/main.rs`, `agent_task_steps`, `run_agent_task`, and typed file tools. No new Plugin dependency.

### Blocker handoff
- No clean offline install or performance/RAM measurement on HP EliteBook 840 G1.
- PR #55 needs CI validation before the pin feature is called tested.
- File-operation idempotency remains the main reliability risk for resumable tasks.
- UI Automation needs a harmless test-app compatibility proof before product integration.
- Signed updater needs an approved key-management/release process; no user secret or Plugin is required now.

### State labels
- Proposed: idempotent task recovery; later UI Automation; HP performance profiling.
- Implemented in review branches: one-Qwen local Windows chat and bounded agent on PR #54; conversation pinning on PR #55.
- Tested: PR #54 Windows CI, including 8 Rust tests and one Qwen smoke test.
- Complete: PR #54 CI workflow and temporary artifact creation only; product acceptance is not complete.
- Downloadable: temporary GitHub Actions artifact through 2026-12-29; no permanent Release.
- This research run changed documentation only; no application code or tests were run. No merge, release, or main-branch write.
- User action needed: none currently.


## Implementation phase — 2026-12-19

### Baseline re-check before edits
- Read the 2026-12-19 research handoff and compared its recommended reliability work with the current implementation.
- Verified PR #54 remains open/Draft and unmerged, head `93000f88a61900f9e5c7e28779cfa0c62a25de98`, base `feat/chat-history-manager-20261213`.
- Verified PR #55 remains open/Draft and unmerged, head `ec827403c814e190eba95d07462b3512c0754d39`. Its conversation-pinning implementation is already present; it was not duplicated.
- Verified PR #55 Windows workflow run `50277999756` succeeded. Windows job `155076756837` completed with success; 10 Rust tests passed, including pin migration and legacy-backup tests; frontend build, Qwen CPU conversation smoke test, compact NSIS installer build, and artifact upload succeeded. Release publishing was skipped.
- The PR #55 artifact `abanoubai-windows-local-chat` is 393,554,378 bytes, currently unexpired, and expires 2027-01-01T11:04:29Z. This is a temporary Actions artifact, not a permanent Release and not proof of installation on the user's laptop.

### Small regression gap closed
- PR #55 did not yet have a focused test proving that a pinned conversation survives the full JSON backup serialization/deserialization round-trip. Existing tests covered the schema migration and compatibility with old backups only.
- Created branch: `test/pinned-backup-roundtrip-20261219`, based on PR #55 head.
- Added `pinned_state_survives_backup_export_and_import_round_trip` in `desktop-app/src/main.rs`. It asserts the serialized JSON includes `pinned: true`, then deserializes the backup and verifies the pin flag, conversation ID, and message content.
- Commits: `b360fe62a59d247560955792ebf8a3ffe89e941c` (initial test) and `87a81856bc3d0f6645fb5586f16ee8574bdb1e56` (corrected JSON assertion).
- Diff against PR #55 head: one file, 25 additions, zero deletions.
- Draft PR #56: https://github.com/aabbanoup-a11y/reflex-nexus/pull/56. It is open, unmerged, and targets `feat/conversation-pinning-20261218`.

### Validation and current status
- Verified the final test source by reading it back from GitHub; the JSON assertion checks the literal JSON key/value `"pinned":true`.
- Existing parent PR #55 CI passed 10/10 Rust tests and built the Windows NSIS installer. This is baseline evidence only; it does not validate the new test in PR #56.
- PR #56 workflow run `50488593932` was queued at the time of this update. The earlier run `50488581328` was cancelled after a subsequent commit; no successful CI result for PR #56 is claimed.
- No local Rust toolchain/container checkout was available in this run; no local test command was executed.
- No PR merge, Release publication, or write to `main` occurred.

### Handoff to blocker-resolution
1. **Open — highest priority:** file-operation idempotency for copy/move/rename when a process stops after the filesystem operation but before SQLite marks the step successful. Current retries may encounter a missing source or existing destination and stop without recognizing the completed operation. Research handoff recommends pre/post-state checks and a conflict-safe resume protocol. This was inspected but not modified in this run because a correct cross-platform implementation needs durable source fingerprints and explicit handling of partial directory copies.
2. **Open:** clean install and offline end-to-end test on HP EliteBook 840 G1; CI runner evidence is not device acceptance.
3. **Open:** Windows UI Automation compatibility test against a harmless sample app before product integration.
4. **Open:** signed updater and rollback require a reviewed signing/release process; no key or credential is requested in this run.
5. **Open:** PR #56 CI result must be checked before the new round-trip test is labeled tested.

### User input / integrations
- No Plugin or additional permission is currently required for the above repository work.
- No user action is needed now; do not ask for credentials or signing keys.
