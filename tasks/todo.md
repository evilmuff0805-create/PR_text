# Account deletion safety

## Acceptance criteria

- [x] Free promotional credits can be forfeited only after an explicit confirmation.
- [x] Active transcription jobs and unresolved payment/refund states block deletion.
- [x] A remaining balance with an unresolved paid order routes the user to refund review.
- [x] Payment orders survive account deletion without retaining the account email.
- [x] Transcription data, usage history, temporary audio, sessions, and the Auth user are removed.
- [x] Google-only users reauthenticate with Google rather than entering a password.
- [x] A deletion tombstone prevents a still-valid JWT from recreating the profile.
- [x] Tests and the production client build pass before deployment.

## Checklist

- [x] Inspect current Auth, payment, job, Storage, and foreign-key behavior.
- [x] Validate Supabase's current user deletion and session behavior.
- [x] Add the backward-compatible database migration.
- [x] Add account deletion preview and execution APIs.
- [x] Add the account settings confirmation flow.
- [x] Align terms and privacy copy with the deletion policy.
- [x] Add regression coverage.
- [x] Run tests and build.
- [x] Review the final diff and deployment order.

## Working notes

- `profiles.credits` does not distinguish free and paid balances.
- Conservative rule: any positive balance plus an unrefunded paid order requires review.
- All pending orders block automatic deletion; stale orders require payment reconciliation before the account can be removed.
- `payment_orders.user_id` currently cascades from `profiles`; it must become nullable with `ON DELETE SET NULL`.
- Auth access tokens may remain valid until expiry, so a hashed deletion tombstone must block profile recreation.
- Supabase CLI is not installed in this workspace; the migration file is being added directly and will be validated before application.

## Results

- `npm test`: 98 passed, 0 failed.
- `npm run build`: passed with 56 modules transformed.
- Desktop and 390px mobile account-deletion screens render without horizontal overflow.
- Google reauthentication returns to `/settings`, uses the real `last_sign_in_at`, and requests account selection.
- Production migration applied before the app deployment; existing payment rows were unchanged.
- Database verification: payment FK uses `ON DELETE SET NULL`, deletion RLS is enabled, browser RPC access is denied, and `service_role` access is enabled.
- Supabase advisors reported only intentional no-policy RLS notices plus pre-existing leaked-password protection and unused-index notices.

# Basic plan price adjustment

## Acceptance criteria

- [x] New Basic orders are created for 5,900 KRW and 100 minutes.
- [x] The payment page shows 5,900 KRW, 40% off, and 59 KRW per minute.
- [x] Margin calculations use 59 KRW per minute for the Basic plan.
- [x] Existing orders keep their stored amount for confirmation and refunds.
- [x] Local tests and the production build pass.
- [ ] CI and production deployment pass.

## Checklist

- [x] Locate the server catalog, client display, benchmark, and payment tests.
- [x] Update the new-order price without rewriting historical order amounts.
- [x] Add regression coverage for server/client/benchmark price alignment.
- [x] Run the full test suite and production build.
- [ ] Review the final diff and deploy.

## Working notes

- The server plan catalog is authoritative for new Toss orders.
- Confirmation and refund paths use the amount stored on each order, so pre-change 4,900 KRW orders remain valid.
- The 9,900 KRW reference price remains unchanged; the displayed discount changes from 50% to 40%.

## Results

- `npm test`: 135 passed, 0 failed.
- `npm run build`: passed with 58 modules transformed.
- `git diff --check`: passed.
- CI and production deployment are pending.

# Public personal phone removal

## Acceptance criteria

- [x] The site footer no longer displays the owner's personal mobile number.
- [x] The privacy policy no longer displays the owner's personal mobile number.
- [x] The customer support email remains available in both locations.
- [x] Regression coverage prevents a Korean mobile number from being reintroduced in these public views.
- [x] Local tests and the production build pass.
- [ ] CI and production deployment pass.

## Checklist

- [x] Search the public client for mobile-number and contact references.
- [x] Remove only the personal phone fields without leaving duplicate separators.
- [x] Add regression coverage.
- [x] Run the full test suite, production build, and diff checks.
- [ ] Deploy and verify the production footer, privacy page, and health endpoint.

## Working notes

- The personal mobile number appeared only in `Layout.jsx` and `PrivacyPage.jsx`.
- Email remains the public privacy and customer-support contact channel.
- Before commercial launch, replace the removed number with a dedicated business/customer-service number to satisfy applicable online-sales disclosure requirements.

## Results

- `npm test`: 136 passed, 0 failed.
- `npm run build`: passed with 58 modules transformed.
- `git diff --check`: passed.
- Current client source and production build contain no Korean mobile-number pattern.
- CI and production deployment are pending.

# Persistent transcription status and word-safe subtitles

## Acceptance criteria

- [x] Audio-to-text processing stays visibly active when navigating between app tabs.
- [x] Processing uses an indeterminate spinner instead of a fabricated ETA or percentage.
- [x] The processing view says that the app will notify the user when conversion completes.
- [x] Completion shows a non-disruptive in-app notification with a result action.
- [x] Existing durable diarization jobs still restore after a refresh and remain cancellable.
- [x] SRT and ASS lines remain at most 28 characters without splitting Korean words when a whitespace boundary is available.
- [x] Existing timing and speaker metadata remain intact.
- [ ] Tests, production build, responsive visual checks, CI, and production health pass.

## Checklist

- [x] Trace current HomePage state, polling, persistence, and subtitle splitting behavior.
- [x] Confirm the server job continues independently while the HomePage display timer restarts on remount.
- [x] Move transcription upload, polling, completion, and cancellation into an app-level provider.
- [x] Add processing and completion notification UI with accessible reduced-motion behavior.
- [x] Add word-boundary subtitle reflow and regression tests for the reported Korean sentence.
- [x] Run targeted and full tests, build, responsive screenshots, and diff checks.
- [ ] Commit, open and merge the PR, then verify Railway and `/api/health`.

## Working notes

- The current fake progress is calculated from a component-local `Date.now()` value and restarts after route remount.
- The queued diarization worker is already server-side and keyed in local storage, so no database migration is required.
- Standard transcription stays in one HTTP request; keeping that request in an app-level provider preserves it across SPA route changes, but not a full browser close.
- The 28-character product rule remains unchanged. The fix must prefer whitespace boundaries and retain the original segment timeline.

## Results

- Targeted regression tests: 9 passed, 0 failed.
- `npm test`: 140 passed, 0 failed.
- `npm run build`: passed with 59 modules transformed.
- `git diff --check`: passed.
- Local browser QA confirmed that a standard transcription continued after navigating to Caption Ideas, completed without forcing a route change, and opened the result from the notification action.
- Desktop and 390px mobile processing/notification layouts rendered without horizontal overflow.
- Browser console review found no errors from this change; only pre-existing React Router v7 future-flag warnings were present.
- A read-only production data check confirmed completed server-side transcription jobs; no schema migration is required for this change.
- CI, merged deployment, and production health verification are pending.

# Caption idea history relocation

## Acceptance criteria

- [x] Usage shows only credit and time changes, including caption-idea credit charges.
- [x] Caption Ideas exposes a collapsed history control below the creation workflow.
- [x] History loads only after the user opens the control.
- [x] Existing 90-day history, copy, pagination, empty, loading, and error states remain available.
- [x] A successful generation refreshes the history on its next render.
- [x] Local tests, production build, and responsive browser checks pass.
- [ ] CI and production health pass after merge.

## Checklist

- [x] Trace the current history endpoint, user scoping, UsagePage ownership, and styles.
- [x] Move history state and rendering into a focused component.
- [x] Add an accessible disclosure to CaptionIdeasPage.
- [x] Remove the history fetch and section from UsagePage.
- [x] Add regression coverage for lazy ownership and removal from UsagePage.
- [x] Run tests, build, responsive browser checks, and diff review.
- [ ] Commit, open and merge the PR, then verify Railway and `/api/health`.

## Working notes

- The existing authenticated `/api/caption-ideas/history` endpoint and database policies remain unchanged.
- The panel is conditionally mounted, so the history request is not sent while it is collapsed.
- The usage ledger keeps the `caption_ideas` action label because the one-minute pack charge is still a real time change.
- Targeted tests passed 9/9; the full suite passed 140/140 with `--test-isolation=none` because this Windows runner blocks the default child-process isolation with `spawn EPERM`.
- The production build passed with 60 modules transformed.
- Local browser QA confirmed zero history requests before opening, one request on first open, no duplicate request after closing and reopening, and no horizontal overflow at 390 x 844.
- Usage retained the caption-idea credit ledger row but no longer rendered the caption-idea history section.

## Diarization provider duration limit

### Goal and acceptance criteria

- A file above the provider's 1,400-second diarization limit is rejected before queueing or credit reservation.
- The client notice and server gate advertise the same proven 20-minute limit.
- The exact production provider error is classified as a duration-limit failure if it reaches the worker.

### Checklist

- [x] Inspect the failed production job, timings, and refund ledger.
- [x] Confirm the provider's 1,400-second rejection against the current request path.
- [x] Restore the shared server/client limit to 20 minutes, leaving 200 seconds below the provider cap.
- [x] Add regression coverage for the 29-minute failure and provider error classification.
- [x] Run focused and full tests, build, and diff review.
- [ ] Merge after separate release approval, then verify Railway and `/api/health`.

### Results

- Production job `d86aab09` proved the model rejects 1,704.94 seconds because its maximum is 1,400 seconds.
- The 29-minute reservation and refund ledger entries cancel exactly; no credit loss was found.
- Focused duration/readability tests passed 12/12, the full suite passed 208/208, the production build transformed 61 modules, and `git diff --check` passed.

## Result screen readability

### Goal and acceptance criteria

- Completion summary labels and values are readable without browser zoom.
- Download format names, details, and actions are clearly legible.
- Longer labels wrap inside their own column without creating horizontal overflow on desktop or mobile.

### Checklist

- [x] Increase summary and export typography with matching row spacing.
- [x] Give the export panel enough stable width on desktop and stack it at the existing responsive breakpoint.
- [x] Allow download copy to wrap inside a `min-width: 0` column.
- [x] Run focused tests, full tests, build, and desktop/mobile visual checks.

### Results

- At 1,440px, summary text renders at 14/16px and export text at 20/16/14px in a 360px tool column, with no overflowing result elements.
- At 390px, the summary uses two columns, the export tool fills the available width, and no result element creates horizontal overflow.

# Large WAV pre-upload optimization

## Acceptance criteria

- [x] MP3, M4A, video, and other supported formats keep the existing 150MB selection and server limit.
- [x] PCM and IEEE Float WAV files up to 500MB can be selected and are converted in the browser to 16-bit mono speech WAV before upload.
- [x] Large WAV processing reads the source incrementally in a Web Worker instead of loading the full original into the page memory.
- [x] Unsupported or malformed WAV files fail before network upload and before any credit reservation.
- [x] The optimized file must be 150MB or smaller and preserve the original filename for history.
- [x] Progress, cancellation/reselection, mobile layout, and accessible status messaging are complete.
- [ ] Focused tests, full tests, production build, responsive browser checks, CI, and production health pass.

## Checklist

- [x] Verify production account count, balances, active reservations, and usage-ledger consistency.
- [x] Trace client selection, validation, upload ownership, and server size boundaries.
- [x] Implement and test the PCM/Float WAV parser and streaming downsampler.
- [x] Add the worker bridge and HomePage preparation states.
- [x] Update upload guidance without changing the 150MB server boundary.
- [x] Run focused and full tests, build, responsive browser checks, and diff review.
- [ ] Commit, open and merge the PR, then verify Railway and `/api/health`.

## Working notes

- Production currently has 10 confirmed active accounts and 1,269 total remaining minutes; no missing profiles, orphan profiles, negative balances, or active reserved jobs were found.
- Browser output will remain WAV rather than adding a browser MP3 encoder dependency. Mono 16kHz 16-bit PCM is about 1.92MB per minute and remains suitable for speech transcription.
- The 500MB value is a client-side source-selection ceiling only. Multer, Railway, and the transcription API remain capped at 150MB.
- A synthetic 151MB, 48kHz stereo PCM WAV completed optimization in 1.66 seconds, read no source slice larger than 4MB, and produced an uploadable file below 150MB.
- Focused tests passed 13/13, the full suite passed 218/218, and the production build emitted the dedicated WAV worker bundle.
- Responsive checks passed at 1440x900 and 390x844 without upload guidance overflow. The local browser could not inject a file into the login-gated hidden chooser, so the real-size conversion engine was verified separately from the signed-in UI flow.

# Single-line spoken subtitle invariant

## Acceptance criteria

- [x] SRT and ASS normalize edited line breaks and tabs into spaces.
- [x] Every generated spoken-subtitle cue remains a single visual line and at most 28 characters.
- [x] ASS disables automatic player wrapping and never emits `\\N` line breaks.
- [x] The result preview shows only the first single-line 28-character cue.
- [x] Targeted tests, full tests, and the production build pass.
- [ ] CI, deployment health, and Notion synchronization pass.

## Checklist

- [x] Confirm the existing SRT, ASS, preview, and regression-test behavior.
- [x] Normalize whitespace at the subtitle export boundary.
- [x] Disable ASS automatic wrapping and constrain the preview to one line.
- [x] Replace the prior two-line regression expectation with the product invariant.
- [x] Run local verification and review the diff.
- [ ] Publish and verify production.

## Working notes

- This release changes subtitle formatting only. It does not change transcription, diarization, credits, payments, or database behavior.
- Multi-speaker audio quality and dual-pass word timing remain separate benchmark-gated work.
- Focused subtitle tests passed 13/13, focused result-editor tests passed 7/7, the full suite passed 225/225, and the production build completed successfully.

# History date and filename overlap

## Acceptance criteria

- [x] Usage and redownload timestamps cannot paint over the adjacent column.
- [x] Dates and times remain readable at the existing 14px minimum without widening the desktop table.
- [x] Long filenames keep their desktop ellipsis and mobile wrapping behavior.
- [x] Focused tests, full tests, build, and responsive visual checks pass.
- [ ] CI, deployment health, and Notion synchronization pass.

## Checklist

- [x] Trace the shared history table structure and reproduce the fixed-column overflow cause.
- [x] Render history date and time on stable separate lines through one shared component.
- [x] Add a cell containment rule and regression coverage for both pages.
- [x] Run local verification and review the diff.
- [ ] Publish and verify production.

## Working notes

- The 176px date track leaves about 144px after cell padding, while the Korean locale timestamp is wider and was allowed to overflow because of `white-space: nowrap`.
- Widening the fixed track would reduce filename space and increase clipping risk near the desktop/mobile breakpoint, so this fix keeps the grid widths unchanged.
- The first five-width visual pass found the fixed desktop history grid clipping its download column at 1024px, so the existing card layout now starts at 1100px instead of 768px.
- Focused history checks passed 11/11, the full suite passed 226/226, and the production build completed successfully.
- Synthetic responsive history rows passed at 375, 390, 768, 1024, and 1440px with no date-to-filename overlap, page overflow, or download-column escape.

# Diarization result download failure

## Acceptance criteria

- [x] Existing completed diarization results with legacy speaker IDs can download as SRT, TXT, and ASS.
- [x] New provider speaker labels always become stable non-negative IDs below the 20-speaker boundary.
- [x] Valid existing speaker IDs and color assignments are preserved during legacy repair.
- [x] Invalid untrusted speaker metadata still fails with a safe 400 response.
- [x] Focused tests, full tests, and the production build pass.
- [x] CI, deployment health, and Notion synchronization pass.

## Checklist

- [x] Compare the latest completed production job shape with the download validator without reading transcript text.
- [x] Confirm the latest job contains one legacy `speaker: -1` segment and that the download route rejects it.
- [x] Add shared speaker normalization for provider output and legacy download payloads.
- [x] Add regression coverage for the reported result shape and unsafe metadata.
- [x] Run local verification, publish, and verify production.

## Working notes

- The latest completed production job had 264 segments with valid text/start/end fields; one segment had `speaker: -1`, while the remaining speaker range was 0 through 5.
- The old provider mapping assumed every string label was a single uppercase letter and calculated `charCodeAt(0) - 65`; an exceptional label therefore produced a negative ID.
- `/api/download` validates speaker IDs and speaker-color keys before generating every format, so the single negative ID blocked TXT even though TXT does not render speaker metadata.
- Focused download, diarization, and subtitle tests passed 33/33, including the 264-segment reported shape across SRT, TXT, and ASS.
- The full suite passed 230/230 and the production build completed successfully.
- PR #98 merged as `4c2c9e5`; Railway stabilized after the provider incident and `/api/health` returned HTTP 200 with the same commit.

# Whisper repeated-speech hallucination guard

## Acceptance criteria

- [x] The reported low-confidence seven-segment repetition is recognized before GPT correction.
- [x] Normal two- or three-fold repetitions and high-confidence repeated speech remain untouched.
- [x] Speaker-labeled diarization output is never changed by the regular Whisper guard.
- [x] Segment order and timestamps stay monotonic after a guarded run is collapsed.
- [ ] Focused tests, full tests, production build, CI, deployment health, and Notion synchronization pass.

## Checklist

- [x] Compare the reported WAV interval with the stored provider segments and local silence analysis.
- [x] Trace the existing silence filter and confirm that it only removes explicit silence or music markers.
- [x] Characterize consecutive exact-repeat runs across production history without reading other transcript text.
- [x] Add regression tests for the reported provider shape and legitimate repetition counterexamples.
- [x] Implement the smallest evidence-gated regular-Whisper guard before GPT correction.
- [ ] Run local verification, publish, and verify production.

## Working notes

- The reported result contains seven consecutive `아 진짜요?` segments from 376.793s to 384.433s. They share one decode window, nearly identical durations, no speaker label, and `avg_logprob` about -0.826.
- The existing filter removes labels such as `(무음)` and `[음악]`, but natural-language Whisper hallucinations pass through and GPT correction intentionally preserves repetition.
- Production aggregates show 49 exact runs of at least three segments; none are speaker-labeled. Only four runs satisfy the conservative four-plus, single-window, uniform-duration, low-confidence signature.
- The parallel chunk boundary can amplify a low-energy decode, but similar runs predate parallel transcription, so the provider loop plus the missing semantic guard is the root cause.
- Focused processing tests passed 17/17, the full suite passed 239/239, and the production build completed successfully.

# Toss review payment window and business contact

## Acceptance criteria

- [x] The payment page opens Toss Payments' integrated card window without filtering issuers.
- [x] Card availability and issuer-review messages are removed from payment and failure pages.
- [x] The public footer displays `010-4901-1421` as the business contact.
- [x] The privacy policy remains email-only and does not duplicate the mobile number.
- [ ] Production uses a matched Toss API individual test key pair before checkout is enabled.
- [x] Focused tests, full tests, build, and responsive checks pass.
- [ ] CI, deployment health, and Notion synchronization pass.

## Working notes

- Railway currently reports Toss Payments `live` mode, so `PAYMENTS_ENABLED` must remain closed until the production variables are changed to a matched `test_ck`/`test_sk` pair.
- The order, confirmation, idempotency, credit, refund, and webhook paths are unchanged.
- `.env.example` keeps `PAYMENTS_ENABLED=false` as the safe default; Railway production is opened only after the test key switch is verified in startup logs.

## Results

- Focused payment, contact, and accessibility tests passed 49/49.
- The full suite passed 239/239 with `--test-isolation=none`; the production build transformed 63 modules.
- Desktop 1440x900 and mobile 390x844 checks found no horizontal overflow, no issuer-specific copy, and the exact business contact in the footer.
- The checkout still creates orders from the server catalog, verifies amount and ownership, and uses idempotent confirmation and recovery paths.

# Toss payment widget and one-year paid-credit validity

## Acceptance criteria

- [x] Toss checkout uses the current order-sheet Payment Widget with a matched `gck/gsk` key pair.
- [x] Production checkout remains disabled until the test widget key pair and startup mode are verified.
- [x] The server remains authoritative for plan, amount, order ownership, confirmation, webhook recovery, and refunds.
- [x] Newly paid credits expire one year after payment approval; pre-policy balances are not expired retroactively.
- [x] Paid credits are consumed by earliest expiry first and refunds reclaim only the originating order's unused credits.
- [x] Diarization cancellation restores the exact reserved sources without reviving already-expired paid credits.
- [x] The payment page, intro copy, terms, and payment history explain the one-year policy consistently.
- [ ] Database replay, focused tests, full tests, build, responsive checks, CI, deployment health, and Notion synchronization pass.
- [ ] A Toss review PPT is created from the verified test checkout flow after all preceding gates pass.

## Checklist

- [x] Compare the current `payment()` integration with Toss's current `widgets()` order-sheet guide and key families.
- [x] Audit production balances, paid orders, active jobs, and every credit mutation path.
- [x] Implement the Payment Widget UI, public configuration endpoint, and widget-key validation.
- [x] Add backward-compatible paid-credit lot fields and atomic consume, restore, expire, payment, and refund functions.
- [x] Rewire transcription, diarization, caption ideas, authentication refresh, and maintenance to the new credit functions.
- [x] Add regression coverage for key pairing, widget order, expiry, allocation restoration, concurrency, and refunds.
- [x] Replay the migration in a disposable Supabase branch and run database invariants before production approval.
- [x] Run the full local verification and responsive browser checks.
- [ ] Open and merge a PR only after CI passes; apply production schema and deploy only after an explicit go/no-go.
- [ ] Verify `/api/health`, update and re-fetch the canonical Notion page, then produce the Toss review PPT.

## Working notes

- Toss's current order-sheet integration uses `widgets()` and widget key pairs (`gck/gsk`); the existing `payment()` flow uses API individual keys (`ck/sk`).
- Production currently has no open unrefunded paid order and no active queued or running job, so the key-family cutover does not need a legacy secret-key fallback.
- Existing `profiles.credits` remain the displayed aggregate for compatibility. Only payments approved after this migration receive an expiry and tracked remaining balance.
- The exact customer-facing wording is `충전 시간은 최대 1년입니다`.
- Checkout stays closed while Railway still has live API-individual keys. Code readiness is not permission to enable payment or apply the production migration.
- The migration now blocks both pending payments and unresolved paid orders, and it blocks active diarization reservations before backfilling legacy balances.
- `npm test -- --test-isolation=none`: 250 passed, 0 failed. `npm run build`: passed with 63 modules transformed. `git diff --check`: passed.
- Codex Browser responsive QA is not complete: two connection attempts failed at the trusted RPC boundary before a page opened. This is an environment limitation, not a verified UI result.
- The user approved the disposable Supabase branch cost of USD 0.01344 per hour. The first replay exposed a stale aggregate-balance bug when an expired lot still had both reserved and available credits; the migration and regression coverage now reconcile both amounts atomically.
- Branch SQL scenarios passed for welcome credit, paid completion and idempotency, FEFO consumption, expiry, refund and idempotency, normal reservation cancellation, and cancellation after expiry. Invariants reported zero ledger mismatches, negative profiles, invalid lots, or expired lots with available credit.
- The first branch was repaired with follow-up validation migrations after the defect was found, so a fresh branch replay of the final migration files was required before production approval.
- A fresh disposable branch then applied all 23 repository migration files in order without follow-up patches. The same functional SQL scenarios passed, all six ledger/cleanup invariants were zero, server-only privileges were enforced, and the branch was deleted after verification.
- Local verification after the fix passed the full 250-test suite, the 63-module production build, and `git diff --check`. Chrome QA at 1440x900 and 393x852 found no horizontal overflow, no console errors, a 14px minimum visible font size, all three plans, and the required business contact.

# 2026-10-05 PR_text documentation and Notion synchronization

## Acceptance criteria

- [x] Store essential PR_text product and engineering rules in a repository Markdown file read by future agents.
- [x] Correct stale silence-duration, correction-model, language, and subtitle-boundary guidance.
- [x] Record the SRT/login and diarization changes with verified commit, CI, and production evidence.
- [ ] Update the supplied PR_text Notion page and publish the Markdown rules, then re-read the page to verify persistence.

## Working notes

- Rules are in `AGENTS.md`; the update record is `docs/updates/2026-10-05-subtitles-and-login.md`.
- Application commit `9d00498` passed 342 tests, production build, both GitHub CI jobs, and production health with the matching commit and homepage HTTP 200.
- Target Notion page: `39a825f6-6465-818f-9aae-cf2f2c0ade25`.
- Notion publication remains blocked by missing connector/authentication. Do not mark remote synchronization complete based on local files alone.


# 2026-10-11 다화자 누락·화자별 자막 분리

## 이번 범위

- 기존 OpenAI 전사 서비스를 유지한다. 사용자가 추가 서비스 연동보다 누락·분리 수정 우선을 선택했다.
- 화자 수 직접 지정과 새로운 전사 공급자, DB·정산·작업 상태 변경은 이번 범위에서 제외한다.
- 실제 고객 음원과 운영 API 요청 없이 로컬 합성 오디오·모의 API로 검증한다.

## 완료 기준

- [x] 동일 시작 시각의 여러 화자 큐가 SRT·ASS에서 삭제되는 문제를 회귀 테스트로 재현한다.
- [x] 공백 교정 결과와 순수 대사 삭제·추가를 감지하면 해당 줄의 원문·화자·시간을 보존한다.
- [x] 다른 화자의 짧은 응답은 개별 큐로 유지하고 무음까지 늘리지 않는다.
- [x] 다화자 M4A는 원본 전송을 우선하고 필요한 변환은 강제 모노·16kHz 대신 128kbps 정책을 적용한다.
- [x] 대용량 WAV의 채널 평균으로 인한 위상 상쇄를 막고 업로드·메모리 한도를 유지한다.
- [x] 독립 QA, Node.js 22 전체 테스트, 프로덕션 빌드, diff 검사를 완료한다.

## 현재 검증 근거

- 새 누락 회귀 7개를 수정 전에 실행해 5개 실패를 확인했다(동일 시작, 빈 큐 간섭, 공백·반복 삭제·추가).
- Node.js 22.23.3에서 최종 전체 테스트 374/374 통과(실패·건너뜀 0), 프로덕션 빌드 68개 모듈 성공, git diff --check 성공. 독립 QA도 통과.
- FFmpeg 9.0.2 실제 합성 검증: 20분 반대 위상 2채널 WAV → 채널 보존 32kHz WAV 153,600,044B → 128kbps MP3 19,201,580B. 길이 1,200초·2채널·양채널 RMS 약 0.26857 유지.
- 첫 샌드박스 실행은 로컬 HTTP·realpath 제약으로 실패해 같은 명령을 제한 없이 재실행했다. 실 API 호출과 실제 고객 음원 검증은 하지 않았다.
- 실제 음성 인식 정확도·인물 동일성은 아직 검증하지 않았다. 이번 수정은 공급자가 이미 누락하거나 잘못 나눈 말을 복원하지 않는다.
- 이 기록은 로컬 코드·합성 음원 검증 근거다. 검토용 PR·원격 CI는 별도로 확인하며 운영 배포·운영 확인은 수행하지 않았다.
- 상세 결과: docs/updates/2026-10-11-diarization-preservation.md.


# 2026-10-11 일반 자막 의미 분할·시간 겹침 확인

## 범위와 완료 기준

- [x] 일반 한국어의 긴 앞 구절 + 짧은 종속 서술어 분할을 익명 동형 문장으로 재현한다.
- [x] 28자·한 줄·원문을 보존하면서 의미 경계와 꼬리 구절을 고려해 분할한다.
- [x] 공급자가 별도 구간으로 나눈 종속 서술어도 일반 0.3초 이내에서만 재분할하며 다화자·영어 단어 시간 경로를 보존한다.
- [x] 같은 시작 시각과 긴 구간 분할에 따른 일반 자막 겹침·원문 순서 문제를 수정한다.
- [x] 29.97fps 설정 여부를 코드와 SRT 형식 근거로 확인하고 화면 시간을 밀리초로 표시한다.
- [x] 최종 성능 점검, 독립 QA, 전체 테스트·빌드·diff 검사를 확인하고 검토용 PR 변경을 준비한다.

## 검증과 확인 범위

- 새 일반 export 회귀 10개 중 수정 전 6개 실패로 분할·겹침·순서 오류를 재현했다.
- 최종 Node.js 22 전체 테스트 400/400 통과, 실패·건너뜀 0. 프로덕션 빌드 69개 모듈 성공, 기본 git diff --check 성공.
- 독립 QA: 이전 DP와 6,042개 선택 결과 동일, 무작위 2,000원본/7,970출력 큐의 원문·순서·길이·일반 비중첩 보존. 347,200개 프레임 왕복과 5,000개 양수 간격 큐에서 계산·파일 겹침 오류 0.
- 허용 최대 100만 자 동일 시작 입력의 분할 계획을 최적화해 띄어쓴 사례 동기 처리 4.34초 → 1.16초(해당 로컬 QA 환경)로 줄였다. 실제 편집기 성능 보장은 아니다.
- SRT에는 fps 메타데이터가 없고 앱의 기존 내보내기는 초를 밀리초로 반올림한다. 29.97fps 기본 설정은 없었다. 프리미어 시퀀스 설정은 편집 프로그램에서 관리하며, 실제 가져오기 재현 없이 강제 프레임 보정을 추가하지 않았다.
- 사진 속 프리미어 중첩의 정확한 원인은 원본 SRT 없이 확정하지 않았다. 별도 합성 입력에서 재현한 파일상 일반 자막 겹침을 수정했다.
- 고객 이미지·대사 원문·영상은 저장소에 추가하지 않는다. 원문 예시의 두 구절 분리는 로컬 임시 검증으로만 확인했다.
- 운영 배포·실제 고객 음원 전사·프리미어 2026 가져오기 검증은 수행하지 않았다.
- 상세 결과: docs/updates/2026-10-11-ordinary-subtitle-boundaries.md.


# 2026-10-11 일반 한국어 단어 시간 정렬

## 완료 기준

- [x] 일반 한국어의 글자 비례 시간 분할과 짧은 응답 병합 문제를 익명 단어 타이밍으로 재현한다.
- [x] 기존 서비스에서 한국어 단어 시간을 요청하고 교정 뒤 완전한 대응을 검증한다.
- [x] 의미 구절·긴 쉼을 실제 단어 경계로 나누고 양끝 여백과 짧은 응답의 강제 표시 시간 연장을 피한다.
- [x] 불완전·0길이·중첩·역순·범위 오류와 글자 교정 불일치는 원문을 보존하며 폴백한다.
- [x] 저장·편집·재다운로드의 시간 보존과 기존 5,000행·10,000자·전체 100만 자 한도를 함께 지킨다.
- [x] 최종 독립 QA, 전체 테스트·빌드·diff 검사를 완료하고 검토용 PR 변경을 준비한다.

## 확인 범위

- Node.js 22.23.3 전체 테스트 437/437(실패·건너뜀 0), 빌드 69개 모듈, 기본 git diff --check 통과. 독립 QA 사례 31개·무작위 입력 1,500개에서 실패 0이며 검사 전후 코드 해시가 동일했다.
- 6,000큐의 300행 저장·편집·재다운로드와 요청 본문 50MiB 경계를 모형 DB·로컬 HTTP로 검증했다. 100만 자 병합 경계와 극단 100만 큐 합성 입력도 기존 한도 안에서 보존했다.
- 일반 한국어에 적용하며 다화자·영어의 기존 시간 정책은 유지한다. 정확한 음량 기준 자동 삭제와 프레임 스냅은 추가하지 않는다.
- 단어 타이밍은 공급자의 추정치다. 고객 원음과 프리미어 2026 프레임 정렬의 실측 검증, 운영 API·DB 호출과 운영 배포는 수행하지 않았다.
- 과거 기록에는 단어 정보가 없어 새 정렬은 새 변환부터 적용한다. 수동 글자 수정 후의 음성 재정렬은 보장하지 않는다.
- 검토용 PR과 원격 CI는 로컬 검증과 별도로 확인하며, 이 문서는 원격 CI·운영 배포 완료를 뜻하지 않는다.
- 상세 결과: docs/updates/2026-10-11-korean-word-alignment.md.

# 2026-10-12 공개 FAQ 기반 AEO 정보 구조 보강

## 목표와 완료 조건

- [ ] 지원 FAQ를 사실에 근거한 최대 12개 공유 항목으로 정리하고 각 항목에 안정적인 공개 앵커 ID와 문맥에 맞는 내부 안내 링크를 둔다.
- [ ] 고객센터 SSR 본문, Guide 질문 답변, 랜딩 페이지 주요 3개 답변, FAQPage JSON-LD가 같은 공유 데이터를 사용하고 답변·질문·URL이 일치한다.
- [ ] `/support#<faq-id>` 직접 진입과 SPA 해시 이동에서 해당 `<details>`가 열리고 화면에 도달한다. 모든 ID는 공개 고객센터 URL에서 확인 가능하다.
- [ ] llms.txt에서 근거 없는 0.8초 최소 표시 시간, 번역 불가 단정, 원출처 과장을 없애고 실제 기능만 안내한다.
- [ ] 모바일 폭에서 질문·답변·내부 링크가 가로로 넘치지 않도록 확인하고 회귀 테스트, 전체 `node --test`, `node scripts/prerender-public-pages.js`를 통과시킨다.
- [ ] 기존 영상 자산, 색상, 히어로 및 레이아웃, 가격·95% 정확도·30일 보관·성능 보장 문구는 변경하지 않는다. 새 route, backend, DB, 의존성, 배포는 만들지 않는다.

## 승인된 실행 계획과 위험 통제

- [x] 본부장 실행 승인: 공유 FAQ 최대 12개, Guide의 기존 5문항 공유 소스 재사용, 랜딩 주요 3문항과 고객센터 앵커 링크, Support SSR/해시 동작, JSON-LD와 메타데이터, llms.txt 및 관련 테스트만 수정한다.
- [x] 사전 검수 조건 반영: FAQ는 코드로 확인 가능한 사실만 쓴다. 변환 차감, 20분 화자 한도, 선택적 한국어→영어 TXT, 재다운로드, 업로드 원본 및 처리 시간은 기존 구현·공개 정책과 대조하고 보관 기간을 새로 약속하지 않는다.
- [x] schema와 화면의 문구 불일치 위험을 단일 데이터 소스 및 SSR/구조화 데이터 일치 테스트로 통제한다. Google FAQ 리치 결과는 2026년 5월 7일부터 표시되지 않으므로 FAQ schema를 검색 리치 결과 획득 수단으로 홍보하지 않는다.
- [x] 앵커 직접 진입·SPA 도착 시 닫힌 `<details>`가 그대로 남는 위험은 공개 id와 해시 반응 처리, SSR 출력·링크 테스트로 점검한다.
- [x] 좁은 모바일에서 긴 질문/링크가 화면 너비를 넘는 위험은 `min-width: 0`, 줄바꿈 규칙, CSS와 브라우저 QA로 확인한다. 영상·전체 레이아웃은 유지한다.
- [x] AI 답변 인용/검색 노출은 보장하지 않는다. Google 공식 가이드는 추가 AI 전용 최적화나 schema가 필요하지 않다고 설명하며, 노출·인덱싱도 보장하지 않는다. llms.txt는 Google 검색 노출·순위에 영향이 없다고 안내한다.
- [x] 계획 근거: Google Search Central, [AI features and your website](https://developers.google.com/search/docs/appearance/ai-features), [Search documentation updates](https://developers.google.com/search/updates). 2026-10-12 확인.

## 검증 기록

- [x] Node.js 22 `node --test`: 438/438 통과, 실패·건너뜀 0.
- [x] `node scripts/prerender-public-pages.js`: 69개 모듈 빌드 및 공개 페이지 prerender 성공.
- [x] 생성된 `dist/public-pages/support.html`에서 12개 공개 FAQ ID·답변이 존재하고 FAQ JSON-LD 항목 수와 답변, `dist/llms.txt` 앵커가 공유 데이터와 맞는 것을 확인.
- [x] 변경 파일 9개 모두 CRLF 줄바꿈이며 후행 공백 0. 검증용 archive에 `.git` 디렉터리가 없어 `git diff --check`는 실행할 수 없었다.
- [x] 본부장 독립 브라우저 QA에서 `/support#download-again`의 privacy hash 링크 도착과 모바일 가로 넘침을 다시 확인한다.
- 운영 배포는 수행하지 않았다. 본부장 브라우저 QA와 독립 검수 통과 후 구현 완성 승인.

### 브라우저 검수 재현 및 보완 승인

- 본부장 브라우저 QA에서 `/support#download-again`의 개인정보처리방침 링크가 `/privacy#privacy-purpose`로 이동했지만 해시 대상 위치로 스크롤하지 않는 문제를 재현했다.
- 원인: SPA `<Link>`의 경로 변경은 되었지만 다른 공개 문서의 해시 목적지까지 스크롤하지 않았다.
- [x] 본부장 보완 승인: 다른 공개 문서의 해시 목적지는 native `<a href>`로 전환해 서버 렌더링 문서 로드와 브라우저 기본 해시 이동을 사용한다. 동일 `/support#...` 이동은 기존 해시 처리 훅을 유지한다. Guide의 FAQ 링크도 native anchor로 변경하며, 랜딩의 고객센터 링크는 검증된 기존 SPA 이동을 유지한다.
- 이 수정은 해시 도착 동작만 보완하며 FAQ 내용·새 경로·서버 동작은 바꾸지 않는다.

### 본부장 최종 승인
- 2026-10-12: 독립 검수관의 완성 승인 권고를 수용한다. 미해결 중대 결함 없음.
- 배포와 동일한 공개 HTML 라우터로 모바일 390px, 키보드 Enter 펼침/닫힘, 랜딩에서 고객센터 질문 이동, 사용법/개인정보 문서 해시 도착을 확인했다.
- 기존 영상/포스터 유지. 검색 색인 및 AI 인용은 미검증이며 배포 후 별도 관찰한다.
- 원격 게시와 운영 배포는 사용자 승인 전 미실행.

### 2026-10-12 배포 승인
- 사용자 명시 승인: AEO 수정본 배포 진행. 검증된 변경만 PR로 제출하고 CI 통과 후 병합한다.
- 운영 health의 commit 일치, FAQ 12개 공개 HTML 및 앵커, 랜딩 주요 3문항 확인 후 배포 완료를 기록한다.
- 실패 시 직전 정상 배포로 되돌리고 원인을 조사한다.

## 2026-10-12 무료 체험 IP 제한 + 반복 시도 인증 (진행 중)
- 사용자 승인: 같은 IP 24시간에 1개 계정만 10분 지급, 반복 가입 추가 인증. 추가 인증은 지급 상한을 우회하지 않는다.
- 기준: remote main 60ba9d7, 별도 prtext-welcome-guard checkout. 기존 dirty 폴더 보존.
- 조사: 이메일 signup 및 OAuth/auth middleware ensureProfile가 지급 진입점. 최신 원장 migration 기준 사용. CAPTCHA 기존 없음.
- 계획: 기존 프로필/잔액 보존, 신규 프로필은 0분으로 준비한 뒤 인증된 무료 체험 지급 endpoint에서 DB 원자 판정. 이메일 인증 확인, identity 재지급방지, HMAC IP rolling24h1회. 반복 신규 계정 시도는 Turnstile 서버 검증 필요. UI에 지급/추가확인/한도/장애 상태, 로그인·유료사용 유지. CAPTCHA 통과도 IP 상한 우회 불가.
- 위험: NAT 오차단, VPN/IP변경은 완전방지 불가. req.ip 신뢰프록시 설정/IPv4mapped·IPv6정규화, 동시성, 오래된 지급RPC 우회, 원장 일치, 재시도 중복, 기존계정 소급차감 금지. IP 원문 저장금지, 제한기록기간명시, 실패시무료지급만보류.
- 검증: Node 테스트/빌드 + 실제 Postgres migration/권한/동시지급/24h경계/계정중복/소셜경로/CAPTCHA오류·만료·재사용/기존잔액유지. 검수관 독립검수.
- 운영: 코드·로컬 검증까지 우선. Turnstile 실제 키와 신뢰프록시 운영검증, DB migration 및 배포는 별도 준비완료 후 상태를 명확히 보고한다. 새 외부 계정 가입/유료서비스 결제하지 않는다.
- 사전 검수 대기. 구현 시작 미승인.
- 사전검수 필수조건 채택 및 본부장 실행 승인: 기존 ensure RPC는 0분 생성만, 새 authenticated claim만 지급. 미인증 이메일 지급 금지. IP/계정/identity 잠금 및 credit_lot 원자생성. 반복판정은 지급한도와 별도 영속 기록. Turnstile 키·IP확인 실패시 무료지급만 보류, 기존 로그인/결제 유지. IPv6 정규화 및 prefix 우회 위험 명시. 같은IP 24h 1회 고정.
- 단독 개발자에게 소유권 위임. 신규프로필만 pending eligibility 표시, 기존프로필을 소급대상으로 만들지 않음. 반복시도 challenge 상태는 새 계정별 첫 시도를 기준으로 영속화하고 단순 새로고침은 반복가입으로 세지 않음. CAPTCHA 성공은 동일 user+IP 1회 제출에서만 사용하고 quota를 넘지 않음. 원문IP는 DB·로그에 넣지 않음.
- 롤백은 신규 지급 중지 유지(구 RPC 자동지급 부활 금지). 실제 Turnstile 키 설정/운영프록시 검사 미완료면 운영검증완료로 선언하지 않는다.
- [x] DB 최신 migration을 격리 PG17에서 적용하고 기존 계정 잔액, 신규 0분, repeat-account challenge, 이메일 인증, IP 24시간 상한, identity 중복, atomic lot/원장, browser 권한을 검증한다.
- [x] 같은 IP에서 두 계정의 유효한 challenge claim을 서로 다른 DB 연결로 동시에 실행해 지급이 한 번만 성공함을 검증한다.
- [x] 기존 profile preparation RPC도 신규 0분만 만들도록 교체하고, 수급 기록/기존 잔액을 유지한다.
- [x] HMAC IP/account/attempt DB와 제한된 7일 정리 작업, 매시간 worker, 개인정보 고지 및 운영 설정 runbook을 추가한다.
- [x] 로그인 사이드바의 신규 자격 계정 전용 카드에 추가확인·한도 재확인·오류 재시도를 연결하고 작은 화면의 challenge를 compact로 표시한다.
- [x] 본부장 로컬 Vite/API synthetic fixture 브라우저 QA: 390x844, 220px 사이드바의 883px 콘텐츠 스크롤 후 하단 고객센터 도달, 가로 넘침 없음, 지급 전 0분→mock 지급 후 10분/성공 문구, 한도 재확인 키보드 Enter 동작.
- [x] 전체 Node 테스트 465/465, production build 70 modules, Postgres 기존 operations 16/16 및 신규 PG17 기능/동시성 테스트 통과. 저장소 CRLF 규칙을 지정한 `git -c core.whitespace=cr-at-eol diff --check` 통과.
- [x] 독립 검수관 최종 변경 확인: 중대한 미해결 보안·원자성 결함 없음. 본부장 로컬 구현 완성 승인(2026-10-12). 최신 Node 465/465, production build 70 modules, 기존 PG operations 16/16 및 신규 PG 검증 8개 그룹 통과. 실제 Turnstile 및 운영 IP 검증·배포는 별도 미완료 상태로 유지한다.
- 검증 제약: browser UI는 synthetic API/mock으로 검증했으며 실제 Cloudflare Turnstile 운영 키/hostname 검증과 Railway `req.ip`/X-Forwarded-For spoof 검증은 하지 않았다. 두 항목은 runbook staging/운영 전 gate로 남긴다. 운영 DB·변수·배포는 하지 않았다.
- 실행/검증 메모: 최초 전체 suite에서 읽기 쉬운 최소 글자 크기 미달 1건을 발견해 14px 이상으로 수정했다. Turnstile error-loop 회귀 테스트 포함 465/465 통과. 운영 Cloudflare challenge와 Railway proxy 헤더 검증은 배포 전 설정 gate다.
- CI에 `scripts/validation/db-welcome-credit.cjs`를 추가해 PG17 workflow에서 실제 신규 기능 검증도 실행한다.
- 운영 설정/검증 순서와 무료 지급 중지·안전한 코드 롤백 지침: `docs/welcome-credit-ip-protection.md`.

### 2026-10-12 운영 배포 승인
- 사용자 배포 명시 승인. 운영 인증 설정 미준비 상태를 고지했으며 신규 무료 지급은 보류한다. DB migration 선행 후 검증본 배포, 기존 로그인/결제/잔액 보존과 health 확인. 실제 Turnstile/IP 신뢰 검증 전 활성화 금지.

### 배포 확인 — 2026-10-12 17:35 KST
- PR #125 squash merge d74996b1c6ccaec475ed476d8b91c61f41d92664. GitHub Test/build 및 PG17 CI 성공.
- Supabase welcome_ip_verification migration 성공. authenticated claim 실행 불가, service_role만 가능.
- Railway f2be22b2-dfde-4540-8141-3f233b6bb17a SUCCESS, 운영 health ok/commit d74996b 일치.
- 랜딩/개인정보 페이지 HTTP200, HMAC/IPv6/7일 고지 확인. 비로그인 무료지급 API401. 시작로그 Toss live checkout enabled=true, 변환worker 정상. 실제 결제 거래는 실행하지 않음.
- 신규 무료 지급 전면 보류: Turnstile site/secret, HMAC, trusted proxy 검증 미준비. 인증 설정 및 운영 IP spoof 검증은 미완료. 배포 완료와 기능 활성화를 구분한다.

## 2026-10-13 신규 무료 지급 복구 (완료)
- 사용자 명시 요청: 신규 무료10분 지급 재개. 운영 복구·배포 포함. 본부장 판단: 신뢰 IP/Turnstile 준비를 기다리며 정상가입을 막지 않고 임시 identity-only 모드로 복구, IP/추가인증은 미적용 고지.
- 계획: pending 자격+확인된 이메일에 한해 서비스 전용 새 원자 지급 RPC, 기존 identity 잠금·잔액원장 일치·수동수급 보존. /auth/me에서만 자동 지급하고 기존 claim endpoint는 재시도 지원. 기존 인증/변환 요청마다 추가 RPC 호출 금지. 기존 ensure는 0분 준비 유지.
- 완료조건: 신규/기존pending에 10분, 수동수급 및 기존회원중복없음, 미인증거부, 동시재시도1회, 결제잔액보존. UI·약관과 임시모드 일치. Node/build/PG 검증·독립검수 후 DB선행배포 및 실제응답검증.
- 위험: 다른메일 별도계정 남용은 임시모드에서 완전방지불가. 자동 config fallback 대신 명시 guarded 모드에서만 IP/CAPTCHA 적용. 복구기본 identity, guarded 설정누락은failclosed.
- 사전검수 /auth/me 한정 권고 채택. 본부장 실행 승인.
- [x] Supabase CLI로 identity 지급 RPC migration 생성. 신규/기존 pending은 이메일 인증, identity/user/credit 잠금, 원장 일치 확인 후 원자 지급한다. 이미 welcome lot이 있으면 재지급하지 않고, 다른 계정이 identity를 먼저 claim했으면 pending 자격만 종료한다.
- [x] `WELCOME_CREDIT_MODE`를 기본 identity, 명시 guarded, 오타/기타 값 disabled로 분리. identity 자동지급은 `/api/auth/me`에서만 시도하며 지급 실패가 로그인 응답을 막지 않는다. 기존 claim endpoint는 모드에 따라 일관되게 재시도하고 guarded 설정 누락은 무료 지급만 보류한다.
- [x] 가입/결제 화면, 이용약관, 개인정보처리방침 및 운영 메모를 임시 identity 방식에 맞춰 변경. 외부 인증 키가 준비되지 않았다는 이유로 정상 신규 혜택을 보류하는 배포를 금지하는 예방 원칙을 `tasks/lessons.md`에 추가.
- [x] Node 테스트 476/476, PG17 기존 operations 16/16, concurrency 9/9, welcome-credit 기능/권한/동시성 그룹 통과. identity 중복 pending 자격종료, 수동 welcome lot, adjustment·유료 잔액 보존 및 동일 계정 동시재시도 확인. production build 70 modules 성공. `git -c core.whitespace=cr-at-eol diff --check` 통과.
- 독립 검수 및 운영 DB migration/PR/배포/health 확인은 본부장 진행 예정. 이 개발자 작업에서는 운영 시스템을 변경하지 않았다.

- 본부장 배포 승인: 독립 관련 테스트 29/29 및 전체 검증 증거 확인. 운영 DB 선행 적용 후 앱 배포·health·권한·기존 수동 지급 불변 확인 진행.

### 운영 복구 확인 — 2026-10-13
- PR #126, squash f283a463dd2347198049573069aa609e605d285c. GitHub Node/build 및 PostgreSQL17 CI 성공.
- 운영 identity RPC migration 적용, API schema 반영 및 anon/authenticated 실행 금지·service_role 실행 권한 확인.
- Railway 84212d47-23a9-424c-87d5-7a6de680b381 SUCCESS. 운영 health ok/f283a46, 랜딩200, 비로그인 auth/me 및 auth/welcome-credit401. Toss live checkout 및 변환 worker 시작 정상.
- 기존 수동 지급 계정 잔액10·welcome lot1 유지. 조회 시 최근24시간 생성 profile7건 모두 welcome lot 존재, pending0. 실제 신규 사용자 가입부터 로그인까지 운영 E2E는 계정 세션 부재로 미실행이며 로컬 실제 HTTP/DB 및 CI로 검증함.
- 본부장 운영 배포 완성 승인. 임시 identity 모드이므로 다른 이메일 반복가입/IP 남용 제한은 미적용. 로컬 PG 검증 서버 종료.

## 2026-10-13 자동 무료 지급과 IP24시간 제한 병행 (진행 중)
- 목표: 신규 이메일 인증 자동10분, 동일IP24h1계정. CAPTCHA 설정과 독립. 기존 수동/유료잔액보존.
- 조사: 기존 guarded IP원장/락 재사용, prepare의 CAPTCHA 의존성은 새 ip RPC에서 제외. Railway X-Real-IP 공식헤더를 실제위조요청과 대조 후 신뢰.
- 계획: 명시 ip 모드·service-only 원자 RPC·자동 /me 및 POST 공통IP추출. 단계배포는 identity유지→IP검증→ip활성화. 한도초과 안내/24h재시도와 개인정보고지. 원문IP 저장금지.
- 검증: 같은IP 다른계정 동시1회, 24h경계, 다른IP, 신원중복/수동지급/유료보존/미인증/ACL. 실제 proxy위조 및 서로다른출발IP 구분, CI/build/독립검수.
- 위험: 공유네트워크 정상2번째제한, VPN/IP변경 우회 가능, 과거IP기록 소급불가. IP설정오류에 identity로 fallback금지.
- 검수관 조건부권고 반영. 본부장 구현 승인. 프록시검증용 임시토큰 보호 진단은 IP HMAC만 반환하며 검증뒤 토큰제거로 비활성화. 무료지급을 실제로 만들지 않는 진단.
- [x] explicit `ip` mode와 CAPTCHA 독립 RPC/status를 구현. identity mode는 기본 유지하고 잘못된 설정은 무료 지급만 비활성화한다.
- [x] `/api/auth/me` 자동지급과 claim GET/POST에 `X-Real-IP` 전용 검증을 적용. 신뢰 플래그·키·헤더가 누락되면 로그인은 유지하고 지급만 보류한다.
- [x] probe endpoint는 32바이트 이상 비밀 토큰을 header에서만 받고, no-store 응답에 HMAC/source/mode/ready/requestId만 반환한다. 쿼리 토큰은 인증에 사용하지 않고 DB 지급 호출을 하지 않는다.
- [x] 화면·약관·개인정보 고지에 24시간/공유 네트워크/7일 HMAC 보관 내용을 반영. 운영 적용 단계와 공식 Railway X-Real-IP 문서를 runbook에 기록한다.
- [ ] Node/PG17/build/CI 테스트와 독립 검수 완료 후 파일 소유권 반환. 운영 DB/변수/배포는 본부장 작업으로 분리한다.
- [x] 본부장 최종 재검증: Node487/487, build70모듈, PG17 welcome10그룹·operations16/16·concurrency9/9 통과. 한도초과 분기 종료 누락을 실제PG에서 검출·수정하고 두번째계정 profile0/lot0 회귀 통과.
- 독립검수관 최신SQL 재검수 및 배포권고. 본부장 코드·DB배포 승인, 실제proxy검증후 ip활성화 게이트유지. 기존 전역 분당제한(req.ip)의 헤더위조 가능성은 별도 후속보안검토로 기록.
# 2026-10-21 다화자 완료 음원 정리 주기 분리 (진행 중)
- 목표: Supabase 호출을 줄이면서 새 변환의 감지·시작 속도와 안정성을 보존한다.
- 완료 조건: job claim은 기존 5초 간격·기동 즉시 실행 유지. 완료/실패 오디오 정리는 60초 주기 별도 실행하며 느림·실패가 claim을 막지 않는다. 성공·실패·취소 후 즉시 삭제 유지. 10건 조회 한도와 오래된 backlog 처리량 유지, 중복 정리·종료/재시작 안전.
- 범위: `diarization-jobs.js`와 관련 테스트, 이 기록 및 lessons만. 일반 전사 운영/DB/비용·제품 동작은 건드리지 않는다.
- 위험: 정리 실패 시 오디오 보관 시간 증가, 동시 정리로 Storage 중복 호출, backlog 장기 적체, 종료 중 타이머 잔존.
- 통제: 정리 주기별 단일 실행, 한 회차 최대 12개 10건 batch, 실패 시 해당 회차 중단, worker claim과 별도 타이머, shutdown에서 두 타이머 정리.
- 검증: mock timer 및 fake storage로 5초 claim/60초 cleanup, cleanup 지연·실패와 claim 독립, >10건 연속 batch, 중복 및 stop/restart 확인. Node 전체 테스트, build, diff-check.
- 본부장 실행 승인: 2026-10-21. 사용자 요청에 따라 1차 구현·검증·배포 진행.
- 승인 상태: 실행 승인됨. 배포/외부 반영은 본부장이 별도 승인·수행한다.
- 진행 상태: 조사 완료, 구현 시작.
- 검증 완료: Node 629/629 (skip 0), 운영 build 77 modules, diff-check 통과. scheduler 모의 테스트 6개로 느림/실패/누적/재시작 검증. 실제 음원 전사 시간은 아직 측정하지 않음. 검수관 독립 검수 승인 권고를 받아 본부장 CI 통과 후 배포 승인. 운영 요청률과 오류/정리 적체 확인 예정.
# SRT 시작 안내 제거 및 랜딩 버전 갱신

## 목표와 완료 조건

- 자동 삽입되던 `0~2초 자막 시작 구간입니다!` 안내를 신규 SRT, 기록 재다운로드, 묶음 ZIP의 SRT에서 제거한다.
- 실제 첫 대사의 시작·끝과 텍스트는 그대로 두고 SRT 번호는 1부터 시작한다. 실제 대사 문구가 안내 문구와 같더라도 보존한다.
- 대사가 없는 변환은 개별 SRT를 만들거나 다운로드하지 않으며, ZIP에는 빈 SRT를 제외하고 안내문에 제외 사실과 건수를 적는다.
- 연관 UI 안내와 `AGENTS.md`의 이전 시작 안내 정책을 갱신하고 랜딩 페이지 버전을 V.1.4로 표시한다.
- 전사·번역·문법·DB·크레딧 경로는 변경하지 않는다.

## 계획 및 위험

- 생성기와 세 다운로드 경로, 빈 결과 처리, ZIP README 및 랜딩 페이지 문자열을 추적해 최소 변경한다.
- 신규/빈/일반/다화자/ZIP/재다운로드 회귀를 검증하고 전체 테스트, 빌드, diff 검사를 실행한다.
- 위험: 다운로드 경로 중 하나에 마커가 남거나, 빈 변환이 빈 SRT로 오해될 수 있음. 각 진입점을 직접 검증하고 UI/ZIP 안내에서 결과 건수를 구분한다.
- 승인 범위 밖의 수정이나 데이터 변경이 필요해지면 중단하고 보고한다.

## 승인 및 진행

- 본부장 실행 승인: 승인됨 (사용자 요청 및 본부장 지휘, 2026-10-28). 배포는 본부장이 별도로 수행한다.
- 진행 상태: 구현·검증 완료, 본부장 최종 검수 대기. 배포는 본부장이 별도로 수행한다.

## 검증 결과

- `node --test --test-isolation=none`: 744 passed, 0 failed, 0 skipped. 루프백을 쓰는 통합 테스트를 포함해 실행했으며 로그는 `C:\Users\USER\AppData\Local\Temp\prtext-srt-marker-tests.log`에 보관.
- `node scripts/prerender-public-pages.js`: 통과, Vite 78 modules transformed.
- `git -c core.whitespace=cr-at-eol diff --check`: 통과.
- 실제 첫 대사의 원문·타임코드 보존, SRT 1번 시작, 구 안내와 같은 실제 대사 보존, 빈 결과 개별 다운로드 오류, 빈 ZIP SRT 제외 및 건수 분리를 회귀 테스트로 확인.

- 본부장 최종 판단: 검수관 배포 진행 권고 확인. 기본 node --test도 744/744 통과(실패·건너뜀 0). CI 통과 후 배포 승인. 운영 브라우저는 로그아웃 상태여서 실계정 다운로드 대신 인증 모의 라우트로 검증했으며 배포 SHA와 운영 버전 표기를 추가 확인한다.

- 배포 완료(2026-10-28): PR #139 squash 1e8968c002796501d7365c58d61c220963a77f54. CI Test and build 및 PostgreSQL 17 recovery and concurrency 모두 성공. Railway 9f938e6e-07c0-43b7-960e-bcb289e96d8a SUCCESS. 운영 /api/health status=ok, commit=1e8968c 일치. 랜딩 HTTP 200 및 실제 브라우저 V.1.4 확인(V.1.3 없음). 본부장 완성 승인.

# 한국어 문법 다듬기 선택 모드 (2026-10-28)

- 목표: 변환 전 원문 보존(기존 맞춤법 교정, 기본) / 문법 다듬기(한국어)를 선택한다. 두 모드 모두 기존 맞춤법 교정이 선행된다.
- 완료 조건: 기본 모드 기존 출력/추가 API 0회, opt-in 모드에서만 문법 수정. 타임코드/화자/순서/무음과 기존 내보내기 규칙 보존, 오류/제한/불확실한 결과는 기존 교정 결과 유지 및 안내. 선택값은 작업/재시도/복구/묶음에 고정 저장.
- 설계: 기존 교정 및 정렬 완료 뒤 보수적 별도 문법 단계. 전용 프롬프트와 검증, 원문 보관, 제한 시간/동시성/입력량 제한. 기본 해시는 과거와 동일, 문법 모드만 별도 해시. DB 변경은 추가형 migration으로 기존 함수 호환성을 보존한다.
- 주요 위험: 의미/부정/숫자/고유명사 변경, 단어 타이밍 훼손, 옵션 유실, 중복 차감, 추가 API 지연/비용. 일반 모드는 변경하지 않고 문법 전용 실패는 변환 실패로 전파하지 않는다. 모든 의미 보존을 자동으로 보장한다고 표현하지 않는다.
- 검증: 기본 모드 동등성, 시간/원문 보존, 모델 오류/빈 결과/잘못된 구조/숫자/부정/긴 문장/비한국어, API 경계/동일 키 옵션 충돌/재시도/체크포인트, 전체 테스트·빌드·격리 PostgreSQL 회귀 및 독립 검수.
- 사용자 기존 API 재사용 승인됨. 로컬 키는 없으며 모의 호출 검증과 실제 AI 품질 평가는 구분한다. 운영 키 열람/복사·운영 DB 적용·배포는 이번 단계에서 하지 않는다.
- 상태: 본부장 구현 승인 완료, 구현 진행 중 (2026-10-28). 사용자가 승인한 API 재사용과 로컬 migration만 진행하며 운영 DB·키·배포는 제외.
- 사전 검수 보완: buildSubtitleCues로 저장용 행을 재분할하지 않는다. 최종 기존 결과 행 중 28자 이하의 단순 행만 대상으로 하며 compact wordAlignedCues/미해결 교정 후보 등은 명시적으로 미적용 처리한다. 변경 후에도 28자 이하/동일 구간·화자·순서를 유지한다. UI에 보수적 적용 범위와 추가 시간·일부 미적용 가능성을 설명한다.
- 기본 교정 프롬프트는 수정하지 않고 문법 전용 호출을 분리한다. 기본 해시 완전 호환, 업로드 무결성 검증/묶음 양 단계 해시/다화자 작업에 저장 mode를 일관 사용한다. 기존 체크포인트는 재호출 없이 확정한다.
- 본부장 구현 승인: 위 제한과 검수관 위험 대응을 반영한 범위 승인. 개발자 단독 쓰기, 코드·로컬 migration·검증까지 진행. 배포 및 운영 DB 변경 제외.
- 실행 계획: UI에서 preserve/grammar 선택 → 일반 작업 해시·저장·원본검증·재시도/복구, 다화자 worker, 묶음 fingerprint/audioHash/retry에 전달 → 맞춤법·word alignment·review 이후 별도 보수 문법 다듬기 → immutable timeline/export cue 검증 → PostgreSQL 17 migration replay와 전체 테스트·빌드·diff-check.
- DB 변경: 새 추가형 migration에서 `transcription_operations`, `transcription_batches`, `transcription_jobs`에 `polish_mode` 기본 `preserve`를 더한다. 기존 RPC signature는 유지하고 service_role 전용 mode 인자 overload를 제공하며 묶음 stage는 부모 batch의 mode를 복사한다.
- 진행 체크: [x] mode/UI/재시도 경로 [x] 전용 polish/가드/타임라인 회귀 [x] 추가형 SQL·PG17 operations/concurrency/batch 검증 [x] 전체 검증 및 빌드.
- 구현 완료: 기본 preserve 모드는 기존 맞춤법 처리와 출력 흐름을 유지하며 문법 호출·문법 계측을 추가하지 않는다. grammar는 교정·정렬·review 완료 후 별도 적용하고 실패/위험 후보는 교정 직후 원문 텍스트로 되돌린다. 문법 응답에는 줄별 baseline과 적용 상태를 저장한다.
- 적용 범위 안내: 한국어 자막의 28자 이하 단일 행에서 받침에 따라 달라지는 조사 형태를 보수적으로 고치는 1차 기능이다. 문장 전체 재작성은 보장하지 않는다. 요청당 최대 12행, 파일당 최대 120행/3,360자/60초이며 초과·미지원·검증실패 항목은 기존 맞춤법 결과를 유지하고 결과 화면에 상태를 표시한다. 신규 문법 API 지연 안내도 화면에 둔다.
- 별도 계측: 문법 전용 `grammarPolish` 타이밍에 모델, 요청 수, wall time, API 토큰 사용량을 기존 맞춤법 교정 계측과 분리해 저장한다. 원문 로그는 남기지 않는다.
- 검증: 전체 Node 테스트 754/754 통과(초기 sandbox localhost 차단으로 실패한 실행 뒤 승인된 로컬 루프백 권한으로 재실행), 문법/묶음/UI/다화자 관련 집중 테스트 34/34 통과. production build 성공(Vite 78 modules). 격리 PostgreSQL 17: 신규 mode 5개 검증 그룹, operations 16/16, concurrency 9/9, batches 22/22, batches-backend 17/17 통과. `git -c core.whitespace=cr-at-eol diff --check` 통과.
- 수동 UI 확인: 본부장이 mock-auth 로컬 브라우저에서 기본 preserve 선택, 키보드 라디오 선택/포커스, 묶음 모드 선택을 확인했다. 실제 API/운영 사용은 하지 않았다.
- 한계와 배포 상태: 실제 모델 호출 및 AI 결과 품질 평가는 하지 않았고, 문법 정확도나 의미 보존을 완전 보장하지 않는다. 로컬 migration만 생성/fixture 재생했다. 운영 DB 적용, 커밋, PR, 배포는 하지 않았다. 본부장 독립 최종 검수 대기.
- 본부장 최종 검증: 기본 node --test 독립 재실행 754/754 통과(실패/건너뜀 0), 로그 D:/App codex/downloads/grammar-final-tests.log. 검수관 집중 63/63 및 diff-check 통과, 중대 미해결 결함 없음으로 로컬 완성 승인 권고 확인. 본부장 승인: 제한된 조사형 교정 1차 로컬 구현 완료. 포괄적인 문장 재작성 및 실제 AI 품질평가 완료로 해석하지 않는다.
- 사용자 종료 요청: 구현/검증 증거를 로컬에 보존하고 테스트용 Vite·PostgreSQL을 정리한 뒤 Windows 정상 종료를 요청한다. 운영 배포는 미실행.

# 실제 문법 품질 비교 (2026-10-29)
- 사용자 승인: 기존 API 재사용, 품질 비교와 효과 부족 시 개선 계획. 배포 금지.
- 상태: 인증 연결 대기. 운영 OPENAI_API_KEY 존재는 확인했으나 Railway OAuth는 이름만 제공한다. 로컬 프로세스/사용자 환경과 예상 env 파일에는 키가 없고 Railway CLI 인증도 확인되지 않았다. 실제 API 호출 0회, 품질 개선율 미측정.
- 계획: 개인정보 없는 합성 표본을 오류 유형별로 구성하고, 기존 맞춤법 처리의 최종 결과를 동일하게 공유한 뒤 문법 단계만 추가 비교한다. 모델 원응답과 가드 통과 최종 출력을 구분하며 수정 성공/불필요 수정/의미 손상/적용 제외/지연/토큰을 기록한다. 실제 제품 파이프라인과 같은 검증·내보내기 조건을 적용한다.
- 완료 조건: 추가 개선 건수와 대상 분모 공개, 모델 및 fallback/오류 명시, 숫자·부정·이름·반복·시간·화자 보존 검수. 합성 텍스트 평가를 실제 음원 전사 평가로 표현하지 않는다. API 실측 전 효과나 지연 개선을 주장하지 않는다.
- 코드 확인: 새 모드는 받침 조사 형태 한 곳만 허용하며 기존 교정과 중복 가능성이 있다. 28자 초과/compact 단어 큐/미해결 교정 후보는 제외된다. 기존 교정은 모델 접근 실패 시 fallback을 지원하지만 문법 호출은 같은 fallback이 없으며 실패를 timeout으로 통합 표시하므로 원인별 집계가 필요하다.
- 본부장 승인: 읽기 전용 조사와 품질평가 계획 승인. 제품 코드·설정·DB·배포 변경 없음. 효과가 부족하면 문맥 기반 교정 범위와 타이밍 보호를 다시 설계하고 구현은 별도 판단한다.
- 2026-10-29 실측 완료: 사용자가 제공한 기존 키를 Git 제외 .env로 이동하고 .env.example은 HEAD로 복원. gpt-6-luna로 합성 24문장 × 2회 실행. 추가 개선 0건/회, 문법 추가 7.421초·7.504초, 1280·1134토큰. API 오류 없음, 최종 출력/내보내기 시간 동일. 실음원 검증 아님.
- 독립 검수: 추가 효과 없음 및 적용 제외 원인 확인, 현재 버전 배포 보류 권고. 본부장 판단: 이번 표본에서 추가 효과 부족, 제품 코드 수정 없이 개선 계획 승인(구현 미승인). 보고서 tasks/grammar-quality-review-2026-10-29.md와 원자료에 증거 보관. 검증 스크립트 구문 검사 통과. 배포하지 않음.

# 문법 모드 품질 개선 2차 (2026-10-29)
- 사용자 승인: 리스크 점검 후 구현·기존 경로 회귀·실제 기존 API 품질 검증. 배포 금지.
- 사전 검수: 단일 API 통합은 기존 baseline 복구와 검증 계약을 바꿀 위험이 있어 이번에는 두 단계 유지. 기본 프롬프트/교정/정렬/DB/결제 경로 불변. 문법 전용 프롬프트와 종류별 허용 규칙을 확장하고 API 오류를 구분한다.
- 위험 대응: 조사 역할 교환/시제/부정/숫자/고유명사/반복/행 순서 변경 금지. review_pending·compact wordAlignedCues는 우회하지 않는다. 지원 어미 패턴별 보수적 검사와 정확한 내보내기 구간 비교, 실패 시 baseline 유지. 문장 전체 재작성은 제외.
- 완료 조건: 명시 지원 범위 내 실제 추가 개선 확인, 기본모드 출력/추가호출 불변 회귀, 위험 변경 거부, 전체 테스트·빌드 및 독립 검수. 기존 24개와 새 독립 표본을 따로 평가하고 지연/미적용/한계 공개. 효과 부족 시 구현완료와 출시 적합 판단 분리.
- 본부장 실행 승인: 위 범위로 개발자 단독 구현, 검수관 독립검증. 중복호출 통합은 별도 후속 검증으로 보류. 운영 변경 없음.
- 최종 구현/검증: 초기 확장안에서 정상 반례12개 중8개 의미변경이 실API로 확인돼 자동수락범위를 재설계. 목표/목적은 단일 목적어+명시된 목적어·동사쌍, 이유/까닭은 단일 주어+부족/불편만 허용. 인명/대명사/복수절과기존검토후보를거부. 기본교정코드동일확인.
- 최종 실API: 새24개×2 각5개추가개선, 정상반례12개×2 잘못된수정0. 추가시간6.060/5.902초, 토큰1503/1566. 모든회차큐시간동일. 전체756테스트/빌드통과, 본부장집중9재실행통과. 상세 tasks/grammar-v2-quality-report.md. 포괄문법전체가아닌한정호응지원,실음원검증아님. 배포없음.
- 본부장 완성 승인: 검수관 최종 코드/실API증거 독립검수에서 한정범위 내 중대미해결결함없음 권고 확인. 제한된 호응 교정의 로컬 구현·검증 완료로 승인하며 일반 문법 전체 완성이나 배포 승인을 의미하지 않는다. 운영변경 없음.

# 문장 다듬기 자연스러움 검수 보완 (2026-10-29)
- 목표: grammar 모드의 수정안이 단순 의미 보존뿐 아니라 원문보다 문법·자연스러움을 실제로 개선하는지 독립 검수한다.
- 승인 범위: 문장 다듬기 rewrite/verifier 프롬프트의 일반 한국어 품질 기준, cue materialization 동등성 방어, abort listener 정리 버그, 관련 회귀 테스트만 수정한다. preserve/default 경로는 불변이며 배포하지 않는다.
- 위험/대응: 자동 검수의 오탐은 원문 유지(fail closed)로 제한한다. cue 수·시각·화자 동등성이 다르면 API 적용 전/후 모두 baseline으로 되돌린다. 의미·타임코드 보존 조건은 계속 적용한다.
- 승인: 본부장이 2026-10-29 보완 작업 승인. 본부장이 동일 실음원 표본을 다시 API 검증한다.
- 완료 조건: 목적·이유 표현 등 일반적인 주술·호응과 어색한 어미가 자연스러움 검수 기준에 포함되고, 임의의 한 예시만 외우는 규칙은 만들지 않는다. 오탈자·띄어쓰기·구두점 개선은 의미/시간 조건을 만족할 때 허용한다. listener 제거가 등록 handler와 일치한다. 집중 테스트, 프로덕션 빌드, diff-check 통과.
- 구현/검증: rewrite와 verifier에 문장 전체의 자연스러움 개선, 주어-서술어·목적/이유 호응, 부자연스러운 연결·어미 판단을 넣었다. subtitle materialization 전후 cue timeline 비동등 시 API 호출 전 baseline으로 돌아가며 abort handler를 올바르게 해제한다. 원문 복원 요약은 저장된 편집 상태에서 derive해 새로고침 후에도 유지한다. SRT 복원 타임코드, 긴 입력/word cue, timeline fallback과 prompt assertions 포함 집중 테스트 31/31 통과, production build·syntax·diff-check 통과. 본부장 실음원 API 재검증 대기.

## cue 단어 소유권 최종 보완 (2026-10-29)
- 목표: 그룹 내 cue 간 한국어 어절 이동을 원문 cue 단위 소유권 비교로 차단하고, 종결 말투를 보존하도록 안내한다.
- 승인 범위: 문장 다듬기 전용 guard/prompt 및 반례 회귀 테스트만 수정. 숫자·영어 보호 유지, 기존 어절 allowlist 제한을 추가하지 않는다. 기본 원문 유지와 교정 경로 불변, 배포 없음.
- 위험/대응: 조사·어미가 같은 cue 안에서 바뀌는 건 허용하고, 원문 cue의 한국어 어절이 그 cue에서 사라져 다른 cue에서 새로 나타나는 경우만 전체 그룹을 거부한다. 단어 이동을 잡지 못하면 전체 그룹 rollback.
- 승인: 본부장이 2026-10-29 마지막 코드 보완 승인. 실API 합성 반복 및 실음원 두 건 재검증은 본부장 담당.
- 구현/집중 검증: token-count 기반 cue 소유권 guard, 종결 말투 유지 prompt, 단어 이동 재현 및 prompt 회귀 검사를 반영했다. 집중 테스트 32/32, production build, 구문 검사와 diff-check 통과. 최신 코드 기준 본부장 실API 재측정 대기.
- 최종 guard 보완: destination cue에 해당 어절이 원문에도 일부 있더라도 candidate count가 원문 count보다 늘고 source cue에서 줄면 이동으로 거부한다. 반복 어절 반례를 추가하며 API 프롬프트는 그대로 둔다.

# 문장 전체 다듬기 모드 3차 (2026-10-29)
- 사용자 승인: 원문 유지 모드는 불변, 문장 전체 자연화(어순/중복/호응) 선택권 구현, 기존 API 의미·싱크검증, 배포 금지. 앞선 제한된 어미 allowlist를 최종기능으로간주하지않는다.
- 리스크검수: 수정어휘는원음에없는표현일수있어기존wordtimestamp를정확단어시간으로붙이지않는다. baseline 표시cue를 materialize하고 화자/무음경계내 전체문맥으로rewrite하되cue개수/ID/시간과내용대응을보존한다. 다른cue로정보이동이필요하면원문유지. 긴문장원문28자제한제거,최종표시28자유지. 실제긴문장개선율별도확인.
- 의미검증: 전용rewrite+별도semantic/cue대응검수, deterministic숫자·영문·형식검사. 모델판단은보장아님, 독립사람검수와반례실API평가필수. 기본맞춤법프롬프트/기본호출불변. 위험후보/오류는baseline유지.
- 시간검증: speech_window marker를내보내기전파/병합제외전경로처리,수정된행의오래된word정보제거. baseline/final cue/SRT/ASS 시간·화자·행수검사. 원문백업과복원UI포함. 새로운DB/운영변경없음.
- 본부장 실행 승인: 위조건으로개발자단독구현. 기본무음정책변경금지,다화자positivegap문맥group불가. API평가는본부장,검수관독립검수후완성판단. 사용자가제공한MP3로실제오디오확인예정. 구현상못검증한단어싱크를보장하지않는다.
- 최종 검증(2026-10-29): 전체 763/763 통과, production build 성공, 검수관 독립 집중22/22 통과. 기본 교정 프롬프트 및 preserve 호출 경로 불변 확인. 원문 복원 UI와 실제 대화 복원 SRT/ASS/held 시간 동일 확인.
- 최종 실제 API: 합성20문장 두 회차 중 1회30.020초 timeout으로 원문 유지, 다른 회차33.659초에8cue수정(개선대상8문장중6개 개선+보호대상 구두점2개). 대화29.5초는23.211초/2cue소폭수정, 노래189.88초는30.003초 timeout/원문 유지. 각 결과 export 시간동일. 마지막 반복어절 guard 추가 후 저장된 실제 응답 재생에서도 성공 결과동일. 실제 API 새 호출과 재생을 구분함.
- 본부장 완성 판단: 검수관 권고를 받아 로컬 구현·안전fallback 검증은 승인. 출시 적합성은 실API4회중2회timeout 및 인간청취/프리미어 실제싱크 미확인으로 보류한다. 배포·운영DB변경 없음. 후속은 묶음크기4~6개 실측비교와 비용/지연/부분적용률 평가이며 이번 범위에서 추가 실행하지 않음. 상세 tasks/sentence-mode-v3-validation-2026-10-29.md.

# 文장 다듬기 묶음 축소 안정성 개선 (2026-10-29)
- 사용자 승인: 처리 묶음 축소 구현, 기존 변환 불변·실제 기존 API 품질/안정성 재검증. 배포 금지. 기존 키 재사용 승인 유지.
- 목표: 문맥 단위는 보존하고 한 요청에 담는 묶음을 줄여 배치 timeout을 낮춘다. 총60초·배치30초 한도, 기본 교정 경로와 모델/품질 프롬프트/의미/시간 보호는 유지한다.
- 계획: 길잡이 코드 조사와 검수관 사전 검수 → 본부장 최소 변경 승인 → 개발자 단독 구현·회귀 → 동일 saved baseline 합성20문장 반복 및 승인된 두 실음원 결과에 실제 API 호출 → 모든 실패/부분성공/시간/토큰/품질/내보내기 시간을 포함 비교 → 전체 테스트·빌드·독립 검수.
- 위험: 작은 묶음은 호출 수·총 지연·비용을 늘릴 수 있고 총60초에 먼저 닿을 수 있다. 기존 결과 보존을 유지하며 단순 적용 건수만 성공률로 과장하지 않는다. 음원 재전사 없이 이미 전사한 동일 입력의 후처리를 비교해 묶음 변경 효과를 분리한다.
- 승인 상태: 사전 검수 대기. 코드 변경 전 최종 묶음 전략을 기록한다. 운영 DB·설정·배포 제외.
- 본부장 실행 승인: 사전검수 반영, 우선 MAX_GROUPS_PER_CALL만12→6. 문맥group12cue/파일120cue·3360자/쌍30초·전체60초/모델·프롬프트·실패정책 불변. 축소로 총시간이 늘 수 있으므로 같은 savedbaseline의12개와6개 실API 비교로 최종판단한다. 자동재시도·병렬화는 이번 최소안에 추가하지 않는다.
- 구현/검증: `MAX_GROUPS_PER_CALL`만 6으로 낮췄다. 13개 문맥 group이 6/6/1로 분리되고 첫 12-cue group이 온전히 유지되며, 중간 배치 오류에서도 앞선 6개 적용과 나머지 원문 보존을 확인했다. preserve/default API 호출 0회 회귀도 유지. 전체 테스트 765/765, production build, 구문 검사 및 diff-check 통과. 실API A/B는 본부장 진행.

## 격식 종결 말투 보호 보완 (2026-10-29)
- 승인 범위: grammar-polish의 후보 안전성 검사만 추가. source cue가 종결 `니다/니까/십시오` 형태면 candidate도 그 격식 종결형을 가져야 한다. 문장부호는 종결 판정에 허용하며, 구체적인 ending allowlist나 프롬프트/모델/배치/timeout 변경은 없다.
- 위험/대응: 적법한 문장 재작성까지 막지 않도록 격식체의 세부 어미 동일성을 강요하지 않고 종결 높임 수준만 검사한다. 해요체/반말은 현재 동작을 유지한다.
- 본부장 실행 승인: 실제 API 결과에서 formal→casual 위반 재현을 받아 이 작은 guard와 회귀 테스트를 추가 승인. 저장 후 본부장이 저장 응답들을 재생 검증한다.
- 구현/검증: source가 격식 종결(`니다/니까/십시오`)이면 candidate도 격식 종결을 유지하도록 deterministic guard 추가. `쉽습니다→쉬워서예요` 거부, `쉽습니다→간단합니다` 허용, 해요체/반말 기존 경로 허용을 확인했다. 문장 다듬기 테스트 16/16, build·syntax·diff-check 통과. API 프롬프트와 기존 배치/time budget 불변.
- 최종 실제 API 검증: 동일 저장 입력 A/B 8회, 기존12방식 형식오류2/timeout1/정상1,6방식4회모두처리오류없음. 격식종결보호 추가후 실제6방식합성1회추가도34.006초/7개개선/오류없음(총6방식5/5). 모델응답재생은별도집계, 격식체이탈후보1개만거부됨. 전체실측·재생에서cue/SRT/ASS/hold양쪽시간동일.
- 최종 회귀: 전체766/766 통과, production build 및 diff-check 성공. 검수관 독립16/16 통과, 기본preserve추가호출0·문맥비분할·실패이전성공보존 확인.
- 본부장 완료 승인: 검수관 권고를 받아 로컬 묶음축소/격식체보호/회귀검증 완료 승인. 배포·운영변경없음. 가사2곳은독립음성대조로확증못해품질개선산입제외,의미변경위험과출시승인은보류. 호출·토큰증가와일부총시간증가,작은표본의한계공개. 상세 tasks/sentence-batch-validation-2026-10-29.md.

# 문장 다듬기 운영 배포 (2026-10-29)
- 사용자 승인: 노래가사는출시차단제외. DB변경부터배포,운영원문유지/문장다듬기와다운로드검증까지명시승인.
- 계획: 운영스키마·migration미적용확인→검수관호환/권한검수→최종코드커밋/PR·CI검증→추가형DBmigration적용및권한확인→병합/배포SHA확인→운영로그인계정으로승인된짧은대화음원두모드변환·다운로드확인.
- 복구: 기존함수signature보존·기존레코드preserve기본값, 문제시이전서버SHA로복귀하고추가컬럼/함수는남겨데이터삭제회피. 변경전운영SHA1e8968c002796501d7365c58d61c220963a77f54.
- 승인: 배포사전검수진행중. 운영개인정보/비밀값은기록하지않음. 공개커밋에검증음원·원문·키·node_modules미포함.
- 배포 증거: PR #140 병합 c1c48c3a26c226cbf6e39816514d39574fa82695. CI run40818942951 Test and build/PostgreSQL17 recovery and concurrency 모두success. Supabase migration20261029043917 적용성공,3polish_mode NOTNULL DEFAULT preserve 및구/신RPC service_role전용권한확인. Railway d6aae90a-bb60-4820-8d7f-3a18d22850c5 SUCCESS,운영healthcommitc1c48c3/ok.
- 운영검증: 로그인테스트계정에서동일29.5초대화음원을 preserve/grammar 각1회실제변환. 양쪽completed/12cue/각1분정산,원문모드추가문법metrics없음,문장모드1applied·8검수보류·3unchanged. 문장추가19.644초3APIcalls,timeout/api_error없음. 검수보류구간원문유지확인.
- 다운로드: 각모드SRT/TXT/ASS 실제파일6개 생성확인,각SRT/ASS12cue와유효시간형식,두모드시간동일. 저장내역각SRT재다운로드는최초파일과SHA256동일. 테스트잔액총2분사용. 고객원문·음원·계정정보는공개기록에미포함,증거파일은비공개로컬검증폴더에보관.
- 본부장 완성 승인: 검수관이 운영 다운로드 파일을 독립 파싱해 각12cue·TXT비어있지않음·시간동일·문구1cue수정 확인,새중대결함없음 권고. 사용자요청 DB→배포→운영두모드/다운로드 검증 완료. 사람별묶음·다화자 운영실측과프리미어반입은이번운영검증범위외임을구분한다.

## 문장 다듬기 안내 축약 (2026-10-29)
- 목표: 단일·묶음 업로드 설명을 같은 한 문장으로 축약. 기능 변경 없음.
- 계획/위험: 두 JSX 안내만 수정, nowrap 강제 없이 모바일 자연 줄바꿈 유지. 빌드와 diff 및 운영 배포 버전·번들 검증.
- 사전 검수: 검수관이 두 위치 확인, 자막 구간 보존으로 표현 명확화 권고.
- 본부장 실행 승인: 원문의 의미를 살리며 문장을 자연스럽게 다듬고, 자막 구간은 유지합니다. 문구 채택. 사용자 배포 승인 있음.
- 검증: 두 안내 문구만 변경, 검수관 독립 diff 승인. bundled Node로 production build 성공, diff-check 통과. 기존 스타일·이벤트·서버 로직 불변. 배포 확인 진행.


## 2026-11-01 로컬 반복·확정 무음 자막 제외 — 구현·검증

- [x] 사용자 구현·검증 승인. 운영 main 2cb584ff 기반 feat/local-transcript-filter-20261101에서 작업. 과거 미커밋 노트는 ../.tools/ep50-local-filter-20261101/preserved-notes/와 전용 stash에 해시 포함 보존. 별도 worktree·기존 stash 삭제·배포 없음.
- [x] 개발·프런트 구현 및 독립 QA 분리. 기존 AI 처리 후 로컬 원정밀도 검사, 복합 근거·유일 원전사 대응·단독 큐 소유권 검증, 문구/시간 바인딩 제외·복원과 내보내기 장벽 구현. Whisper/GPT·기본 교정·grammar 모델/요청 수정 없음.
- [x] 프런트 관련·접근성 79/79 회귀와 78모듈 빌드 확인. 합성 브라우저에서 자동 제외/복원·사용자 제외·저장 후 새로고침·전체 제외 다운로드 차단·편집 후 낡은 제외 무효화 확인. 373px/1280px 가로 넘침0·콘솔 오류0. 실제 계정·키·DB는 로드하지 않음.
- [x] 최종 Node22 전체 814/814, 독립 집중 32/32 및 ZIP 안내 회귀 1/1 통과. production build·공백 검사 통과. 실제 사용자 저장 응답 2건의 문구·시간과 SRT/ASS 바이트 불변, 추가 AI 호출0. 음향 신호가 있는 의심 반복은 자동 삭제하지 않고 검토 10개/1개로 보존됨.
- [x] 실제 브라우저 ZIP의 5개 SRT와 CRC·다운로드 바이트 일치 확인. 선택한 행만 제외되고 다른 4개 트랙은 문구·시간 불변. 전체 제외와 실제 빈 전사의 ZIP 안내를 구분. 구현·검증 완료이며 배포·운영 DB쓰기·음원 전송·추가 종료 요청은 실행하지 않는다.

## 2026-11-01 로컬 자막 검토 배포

- [x] 사용자 운영 배포 승인. 기존 전사·교정 모델/AI 요청/프롬프트 및 운영 환경변수·DB 스키마를 유지한다. 기존 운영 기준 2cb584ff와 현재 검증 파일 일치 확인.
- [x] 사전 점검에서 MP3 실패 창의 임시 파일을 즉시 정리하도록 최소 보강. 자체 실패 정리 회귀 추가 후 Node22 npm test 815/815 및 build 78모듈 통과. Linux FFmpeg 바이너리 차이는 검증 실패 시 원문 보존으로 제한한다.
- [x] PR #142 최종 diff 21파일(1461추가/35삭제), 검증 트리 57f42e00 확인. PR CI 41241842846와 main CI 41241922449의 Test and build·PostgreSQL17 두 작업 모두 success. 보호 규칙 우회 없이 병합 53d1b565db045e84dcbdac087c54ab97fd5e0376.
- [x] Railway 배포 08dcb52b-2f8d-4973-8b07-6349bac14d34 SUCCESS. 양쪽 운영 도메인의 /api/health commit 53d1b56/HTTP200, 홈·사용법·결과 SPA 200, JS/CSS 로컬 빌드 SHA256 동일·새 기능 문구 포함, 무인증 download401 확인. 운영 인증 내보내기·실음원 전사는 미실행, 추가 AI호출0·운영DB쓰기요청0·환경/모델 변경0. 로컬 main도 같은 커밋으로 동기화했으며 기존 stash는 보존했다.

## 2026-11-01 사용자 음원 실제 원문 모드 재검증

- [x] 사용자 승인으로 기존 키·모델·배포 서비스 코드의 전체 원문 변환 1회 실행. 원본 844.517333초, 전사8/기본교정14 API 정상 완료, 문장 다듬기 추가 단계 없음. 로컬 검토 추가 AI0. 운영 웹 작업·DB 쓰기·제품 수정·추가 배포 없음.
- [x] 새 SRT430큐와 전사/교정 원응답 보존, 기존 원본/음원 해시 보존. 같은 fresh 결과의 제외 OFF/ON은 SRT/ASS 바이트 동일·자동제외0이므로 실음원의 반복 개선 성과로 과장하지 않는다.
- [x] 사용자 제시 사례 둘을 단계별 추적: 한 사례는 기본 교정 성공 후 단어 시간 경계 가드가 원문으로 되돌렸고, 다른 사례는 최종 교정이 유지됨. 경계 교정 거부는8행이며 후보 전체의 정답을 의미하지 않는다.
- [x] 원음의 정확0과 저음량 검토를 분리. 기존/새 SRT 무음 겹침6/4큐와 전체무음 안의 큐1/0 확인, 재전사 변동과 로컬 수정 효과를 분리. 새 파일의 무음 중간 시작도 최소0.188초/0.619초 남음. 직접 청취·전체 정답표·프리미어 반입은 미검증으로 기록. 비공개 근거는 ../.tools/ep50-reconvert-20261101/에 보존하며 고객 대사를 저장소에 복사하지 않는다.

## 2026-11-01 일반 변환의 문맥·말차례 경계 원인 조사

- [x] 사용자 요청에 따라 기존 저장 응답을 재사용해 약9분54초 구간을 단계별 추적. 원전사·기본교정·초기 짧은 구절 처리는3행 유지, 단어 시간 정렬 후 종속 표현 재결합에서2행으로 변하며 사용자가 다른 화자라고 알려준 경계를 병합함. 단어 시간상 후속 구절이 약2.36초 선행 표시되는 구조를 확인.
- [x] 원인은 연결 어미와 다음 담화표지를 종속 표현으로 판단하는 공통 병합 규칙과 화자정보 부재의 결합. 0초 간격은 동일화자 근거가 아님. 합성 언어 제어 사례와 독립 QA로 재현, 화자 라벨 대조 실험은 사용자 제공 라벨을 직접 넣은 실험으로 구분. 원전사 경계와 실제 화자 경계가 항상 같다는 보장 없음.
- [x] 특정 예문 예외·단어 치환·강제 공백 추가 없이 진단 완료. 제품 코드·모델·프롬프트·운영 DB·배포 변경0, 추가 AI요청0. 고객 문구와 상세 시간은 ../.tools/ep50-reconvert-20261101/context-turn-0954/에만 보관. 직접 청취·자동 화자 검출 검증은 하지 않았다.

## 2026-11-01 문맥 교정·말차례 보존 구현과 배포

- [x] 사용자 플랜 승인 및 구현·검증·배포 명시 승인. 운영 main 53d1b565 기준 feat/context-turn-finalization-20261101 사용. 기존 미커밋 진단 문서3개는 ../.tools/context-turn-fix-20261101/preserved-notes/에 해시 확인 후 보존했으며 이번 관련 기록과 함께 유지한다. 기존 stash·원본 음원·SRT는 수정하지 않는다.
- [x] 본부장 실행 기준: 기존 모델/프롬프트/전사·재검토·기본교정·grammar 입력/호출을 유지, 모든 AI 뒤의 로컬 최종 확정으로만 수정. 검증 큐 안의 유일한 교정 fallback과 불확실한 source 간 병합 방지, 시간·말투·반복·원문 복원과 컴팩트 경계 보존. 제한된 지침 예외를 사용자 승인 범위로 명시했다.
- [x] 백엔드·클라이언트·독립 QA 분리 완료. Node22 전체867/867(실패/skip0), 독립25/25, 최종79모듈 build와 공백 검사 통과. 합성 CUA에서 원문복원·수동편집 후보해제·저장/새로고침·묶음전환·단일SRT와5개ZIP CRC/시간/1초hold정책 확인. 기존AI8모듈 지문 불변, 저장실응답22개와 모의4시나리오의 본문/음원/호출/사용량 불변(실행시각 임시파일명 차이 별도). 같은 응답의 신규큐교정4/보류4/원경계복원1, 사용자정답 확인은교정1개만으로 구분하고 다른3개를 검증된품질향상으로 산입하지 않음. 고객 대사는 비공개 근거에만 보존.
- [x] PR #143의 검증 트리 b549e110을 확인하고 보호 규칙에 따라 771aebe087ec4e3e41c3a18baee9d6b633c6ee5f로 병합. PR CI41250014299/main CI41250118541 모두 Test and build·PostgreSQL17 두 작업 성공. Railway6a13dcf1-8e89-4d7d-b221-21317d090384 SUCCESS, 두 운영 도메인 health771aebe/ok·홈/사용법/결과200·JS/CSS 로컬 SHA동일·무인증download401 확인. 운영 인증·실전사 미실행, 새AI호출0·DB쓰기요청0·모델/키/환경/스키마 변경0. 로컬 main 동기화와 기존 stash2개 보존 완료. 합성 검증 탭/소유 서버만 종료했고 원본 파일·기존 로컬 도구는 유지했다. 최종 상세 근거와 비교 SRT는 ../.tools/context-turn-fix-20261101/, 운영확인은 PR본문에도 기록했다.

## 2026-11-01 내부 무음 시작 보정·단독 의심 자막 검토

- [x] 사용자 플랜 승인: 로컬 구현·검증과 같은 저장 응답의 개선 전후 SRT·시작 시간 비교부터 보고한다. 배포·운영 변경·새 유료 AI 요청은 승인되지 않았다. 기준 main771aebe에서 feat/local-start-evidence-20261101을 만들고 기존 미커밋 기록2개를 ../.tools/silence-start-fix-20261101/preserved-notes/에 해시와 함께 보존했다. 기존 stash와 원음/SRT는 유지한다.
- [x] 본부장 설계 승인: 기존 AI 입력·요청·모델·문맥 교정은 유지한다. 원문·원시간·고정 큐를 덮어쓰지 않는 최종 큐별 시작 하한, all-channel exact-zero와 유일한 소유권·디코드 시간 원점 검증, 실패 시 원결과 유지, 원시간 복원·낡은 판단 무효화, 기존 단일 1초 표시 유지/묶음 no-hold를 적용한다. 신호가 있는 의심 문장은 기존 듣기·제외·복원에 연결하고 자동 삭제하지 않는다.
- [x] 백엔드·프런트·독립 QA 분리 구현 완료. 보호10파일과 독립 명세 SHA d4bc75bf를 봉인했다. 최종 Node22 전체931/931(실패/skip0), 독립36/36·프런트13회귀 및80모듈 build·공백 검사 통과. 동일start 경쟁fixed큐의 부분보정/복원에서순서역전하는반례를추가발견해 분석·적용전부보류로수정하고전체재검증했다. 작은비영신호·NaN/역상·손상·MP3표본원점·부분/한도실패·JSON안전후퇴·압축/고정큐·복원·원문유지 검증 완료.
- [x] 같은 저장실응답22개와모의4시나리오에서 모델/프롬프트/본문/오디오SHA/호출/usage 불변(임시파일시각nonce구분), 신규유료AI0·외부요청0 확인. 기준/개선431큐 문구·원행/단어/fixed/끝 모두동일, 시작3개와1초정책에따른표시hold1개만변경. SRT/ASS/TXT/ZIP 원시간복원은기준바이트동일. CUA합성화면의단독의심행이동·원시작/재사용·저장/재열기·수동편집invalidate·단일SRT4개/5개ZIP CRC/타트랙불변을확인했고1280×720가로넘침0·검토14px·콘솔오류0이다. 결과물은 ../.tools/silence-start-fix-20261101/에보존. 신호있는의심문장과원끝무음겹침은잔여로구분하며직접청취/음소정답/프리미어반입은미검증이다. 로컬결과보고후사용자가검증완료시배포를추가승인했으며, 기존최초검증/봉인기록은변경하지않는다.
- [ ] 추가 승인 범위로 검증 트리·PR·필수 CI·main 병합·Railway 배포·양쪽 운영 health SHA/자산을 확인한다. 모델·AI 호출·운영 환경/DB는 유지하고 운영 실음원 전사는 하지 않는다.

## 2026-12-24 서비스 안정화 1단계 1~5번
- [x] 운영 기준 7ee6475에서 격리해 번역과 교정 예비 경로를 Luna로 바꾸고 합성 문장 4회로 실제 공급자 응답을 확인했다. 지원 오류만 모의했다.
- [x] 잔액 불일치는 운영 원장과 지급 내역을 읽기 전용으로 대조했다. 운영 데이터 변경이나 재지급은 하지 않았다.
- [x] 아이디어 모델과 차감 규칙을 유지하고 요율, 캐시 쓰기 및 재시도 사용량 집계를 정정했다.
- [x] WAV 150MiB, MP3 64MiB 범위로 로컬 분석을 개선했다. 긴 파일과 손상 음원, 단일 및 묶음 표시 규칙을 검증했다.
- [x] Node 22 전체 테스트 940/940, 독립 QA 12/12, 빌드 81모듈 통과. 원격 반영과 배포는 하지 않았다.

## 2026-12-24 Scribe v3 전환 후보 검증

- [x] 기존 전사·후처리·편집·내보내기·정산 경로 검토
- [x] 서버 설정으로 공급자 분리, 기존 기본값 유지, 유료 POST 자동 재시도와 공급자 간 폴백 방지
- [x] 일반 변환 말차례 경계 보존, 시간 미확정 행 경고와 수동 복구, 묶음 안내
- [x] 실음원 4편 전사 및 원문 보존 교정, 1편 문장 다듬기 추가 검증과 로컬 비교본 작성
- [x] 자동 테스트 980개, 빌드, 격리 PostgreSQL 17 검증 47개 통과. 실제 전사 응답 재사용으로 일반·묶음·다화자 출력 확인
- [ ] 사용자 검수와 배포 결정 대기. 짧은 표시 증가와 시간 미확정 행, 문장 다듬기 부분 처리 확인 필요

## Scribe 후처리 C · 오프라인 검증

- [x] 1단계. 단일 SRT에서 200ms 미만 76개와 편집 목록의 시간 미확정 59행을 분리해 집계했다.
- [x] 2단계. 같은 말차례와 단어 근거가 있는 짧은 자막을 연결하고 원본 행을 보존했다.
- [x] 3단계. 로컬 음원 근거로 앞말 4행을 복구하고 발화 끝 7건을 보정했다. 미확정 55행과 수동 후보를 구분했다.
- [x] 4단계. 기존 한도에서 다듬기 대상을 시간대별로 선별하고 부분 실패와 말투·반복·숫자 보호를 검사했다.
- [x] 5단계. 4편의 기존 응답과 원음으로 단일·묶음·다화자 경로를 확인했다. 자동 테스트 1,005개, 격리 DB 47개, 빌드, 비교 화면과 ZIP 검사를 통과했다.
- [ ] 로컬 비교본 청취 및 별도 배포 승인 대기. 외부 AI 요청과 배포는 수행하지 않았다.

## Scribe 후처리 D · 저장 응답 재검증

- [x] 단일 일반 자막은 실제 발화 구간과 화면 유지 시간을 구분했다. 짧은 한글의 최소 표시 목표는 1~2자 400ms, 3~5자 600ms다.
- [x] 단어 시각과 파형이 뒷받침하는 같은 말차례에서만 연결했다. 복원 가능한 원행과 원시각을 보존했다.
- [x] 시간 미확정 55행을 추적했다. 같은 말차례의 앞말 1행을 복구했고 54행은 검수 대상으로 남겼다. 이 중 2행에 청취용 후보가 있다.
- [x] 기존 짧은 자막 69건 중 51건을 개선했다. 미확정 경계 보호로 2건이 새로 짧아져 최종 20건이다.
- [x] 4회차 원본과 캐시로 단일·묶음·다화자 재현, 말차례별 원문 대조·표시 겹침·묶음 ZIP 검증, 테스트 1,018개, 빌드, 로컬 A/B/C/D 비교 화면과 SRT 16개 검증을 완료했다.
- [ ] 청취 검토와 운영 전환 승인 대기. 외부 모델 요청 및 배포는 진행하지 않았다.

## Scribe 후처리 E · 미확정 대사 전수 대조

- [x] 1단계. D의 미확정 54행을 51개 시점으로 묶고 원문과 말차례를 추적했다.
- [x] 2단계. 로컬 원음의 분석 범위를 발화 길이에 따라 조절하고, 같은 시작 시각이나 근거 충돌이 있는 행은 자동 적용에서 제외했다.
- [x] 3단계. 기존 자막 2,205개의 문구와 양쪽 경계를 고정하고 3개 앞말만 표시했다. 200ms 미만 20개 유지, 새로 확정한 음성 끝 0개, 검수 대상 51행과 48개 시점이 남았다.
- [x] 4단계. 검수 화면에서 원음 반복 재생, 프레임 단위 조절, 이웃 행 일괄 저장, 원복과 재시도를 확인했다. 단일·재다운로드·묶음에서 누락 안내와 동의를 검사했다.
- [x] 5단계. 캐시와 원음으로 네 회차 단일·묶음·다화자 회귀 검사, SRT 20개 및 비교 보고서, ZIP 검사, 데스크톱·모바일 브라우저와 자동 테스트 1,041개, 빌드 통과. 다화자 교정은 원문 반환 대역을 사용했다. 기존 입력 282개가 그대로임을 확인했다.
- [ ] 사용자 원음 검토와 운영 배포 승인 대기. 추가 AI 요청과 결제는 없었다.

## Scribe 후처리 F · 양방향 검수

- [x] 1단계. 저장된 일반 전사 4편의 정상 단음절 73개를 시작·끝 기준으로 각각 가린 146회와 음성 대조 184회를 검사했다. 비교 기준은 기존 공급자 시각이다.
- [x] 2단계. 양방향 음성 구간 분석과 원시각 보호, 표시 유지 조건 재검증을 구현했다. 앞 자막 2개의 표시 끝만 변했고 기존 발화 시간을 보존했다.
- [x] 3단계. 동일 파일·화자·표현의 복수 음원으로 양방향 DTW를 검사했다. 기준을 통과한 것이 없어 자동 적용을 하지 않는다.
- [x] 4단계. 동시 시각을 묶어서 음성 구간·말차례·충돌을 검사한다. 독립적인 근거 없이 대사를 시간에 비례해 배분하지 않는다.
- [x] 5단계. E 미확정 51행 중 표시용 4행을 추가했다. 남은 47행은 검수 후보 14행과 보류 33행이다. 정상 2,208행 유지, 짧은 자막 및 겹침 추가 0개. 두 차례 전체 회차 재생성, 단일·묶음·다화자 검사, 로컬 비교 화면·SRT 8개·ZIP 검사, 테스트 1,051개와 빌드 통과.
- [ ] 미확정 15개 이하 목표 미달. 운영 전환 및 배포는 사용자 검토와 승인 대기.

## Scribe G · 짧은 표시와 검수량 비교

- [x] 1단계. 단일 표시에서 같은 말차례·단어 시간·원문을 대조해 20쌍만 묶었다. 질문, 응답, 인사, 검수 중인 행을 보호하고 개별 및 일괄 해제를 제공한다.
- [x] 2단계. 미확정 47행을 우선 검토 24행과 짧은 반응 23행으로 구분했다. 시간 근거 부족으로 자동으로 되살린 행은 없다.
- [x] 3단계. 발화 원시각을 보존하고 국소 음원 양 채널 검사로 한 곳의 표시 끝을 55ms 늘렸다. 1초 공백 규칙 1,819건을 확인했다.
- [x] 4단계. 네 편 3종 SRT 12개 검증. 20개 산출물 반복 생성 일치. 표시 조정 해제 시 네 편 모두 F로 복귀. 단일·묶음·다화자 점검, 테스트 1,063개 및 빌드 통과. 기존 응답을 사용하고 다화자 교정은 원문 반환으로 대체했다.
- [ ] 500ms 미만 275→266개, 집중 검수 58→55개. 뒤 구절 표시가 220~860ms 앞당겨진다. 실제 작업 시간은 미측정이며 사용자 검토 및 배포 승인 대기.

## Scribe G 및 GPT-6 Luna 전환

- [x] 일반·다화자·묶음의 전사 설정을 시작 단계와 접수·전송 단계에서 확인한다. 기존 환경은 명시적으로 전환할 때만 전송 업체를 바꾼다.
- [x] 전사 전 길이 불명 파일을 거절하고 빈 응답은 성공 처리하지 않는다. 유효 구간이 전혀 없는 대역과 인증 실패에서 예약분 1회 복원을 확인했다.
- [x] 네 가지 아이디어 유형의 기본값을 GPT-6 Luna로 바꾸고 일반 및 문맥 요청, 구버전 복귀와 단가를 모의 검증했다. 스타일 지침과 사용자 차감 정책은 유지했다.
- [x] 기존 네 편의 저장 응답으로 G 결과 파일 20개 일치, 전체 테스트 1,073건과 운영 빌드, 격리 PostgreSQL 17 검증 79건 통과. 기존 미확정 47행과 겹친 다화자 복구 제약은 남아 있다.
- [ ] 전사 운영 전환은 상업용 구독과 운영 키가 필요하다. 아이디어는 별도 설정 가능하다. 배포 전환 여부와 실계정 확인을 별도로 기록한다.

## 랜딩 페이지 v.1.5

- [x] 새 30초 MP4 한 편을 첫 화면에 배치하고 기존 상단 배경 영상과 아래 소개 영상, 배경 이미지와 포스터를 제거했다.
- [x] 제목과 버튼은 영상 바깥에 배치했다. 영상은 음소거로 반복 재생하고, 동작 줄이기·데이터 절약 설정에서는 직접 재생한다.
- [x] 원본과 배포용 파일의 바이트 일치, 이전 경로 제거, HTTP 구간 요청, Chrome 6개 화면 폭에서 재생과 스크롤, 로그인·변환·사용법을 확인했다.

## 프리미어 컷 맞춤 v.1.6

- [x] 일반 단일 변환에서 선택한 시퀀스의 편집점을 브라우저에서 읽고 같은 작업의 SRT 출력에만 적용했다.
- [x] 단어 시각이 있는 단독 자막의 1초 이내 연장분만 단축한다. 수동 시각, 발화, 짧은 표시, 상위 영상, 전환은 보호했다.
- [x] 로컬 Chrome에서 저장된 전사 결과와 실제 XML로 기준 트랙 추천, 해제, 재선택, 길이 불일치, 새로고침, 기존 대비 39개 종료만 달라지는 결과를 확인했다.
- [x] XML 없이 네 편의 단일·묶음·다화자 출력 36개와 ZIP이 이전 결과와 동일했다. npm test 1,092개 통과, 프로덕션 빌드와 공백 검사 통과.
- [ ] Premiere에서 실제로 가져온 뒤의 표시 확인과 운영 배포 승인은 별도다.

## 변환 전 XML 안내와 일반 한국어 문장 경계

- [x] 파일 선택 영역 바로 아래에서 XML의 용도와 내보내기 경로를 안내한다. 로그인과 파일 선택 후 같은 자리에서 첨부한다.
- [x] 새 일반 단일 변환에서 원문 단어 시각과 같은 화자를 확인한 뒤 짧은 명사 서술어를 앞 관형어와 한 줄로 표시한다. 편집 행과 TXT는 그대로 둔다.
- [x] 실제 음원 4편과 저장된 응답을 오프라인에서 재처리했다. 한 편에서만 두 자막이 하나로 바뀌었고 묶음과 다화자 SRT는 모두 동일했다. 브라우저의 모의 전사와 실제 다운로드 처리로 XML 유무에 따른 39개 종료 조정을 대조했다.
- [x] 로컬 테스트 1,095개 통과, 빌드 및 공백 검사 통과. 운영 배포는 보류했다.

## 재로그인 후 완료 작업 자동 열림 방지

- [x] 앞선 XML 안내 및 문장 경계 수정은 PR #150 병합 후 운영 상태 응답에서 6dec8d5를 확인했다. 공개 화면 코드 일치와 모의 API로 묶음 ZIP, 동일 빌드로 단일과 XML 컷 맞춤을 검증했다.
- [x] 단일 완료 키와 묶음 접수 기록으로 재로그인 및 새로고침 시 이전 결과가 다시 뜨는 현상을 로컬 Chrome에서 재현했다.
- [x] 완료 키는 로그인 복구에서 제외하고, 진행 작업과 기록 직접 열기는 보존했다. 묶음 목록과 상세 조회 사이에 종료된 경우도 복구 대상에서 제외한다.
- [x] 모의 로그인 및 복구 8건, 단일·묶음·XML 다운로드, 전체 테스트 1,098개, 빌드와 공백 검사를 통과했다.
