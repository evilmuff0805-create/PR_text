# Lessons

- Premiere XML의 클립 시작·종료는 시퀀스의 프레임을 사용한다. 속도 변경 시 소스 연속성은 Premiere 틱을 우선하고 전환이 표시된 -1은 숫자 시간으로 쓰지 않는다.
- 컷 맞춤은 원본 단어 종료와 최종 표시 종료를 따로 비교한다. 기존 표시 연장만 줄이고 다른 트랙이 가리거나 수동 확정한 구간은 보호한다.

- Persistent server work must not be represented by a route-local timer. Keep request and polling ownership above routes, and show an indeterminate state unless the API exposes real progress.
- Korean sentence-ending syllables such as `다` and `요` are safe subtitle cut points only at a word boundary; otherwise they can split ordinary words.
- Place generated-content history beside the workflow that creates and reuses it. Keep account usage pages focused on ledger changes so users do not have to guess where past results live.
- Do not raise a public media-duration limit because documentation omits a cap. Verify the provider boundary with a real request first, then keep a small measurement margin so users are rejected before credits are reserved.
- PR_text spoken subtitles are a strict single-line product format. Normalize all edited whitespace before export, forbid ASS automatic wrapping and `\\N`, and keep every generated cue within the existing 28-character boundary.
- Locale-formatted timestamps must not rely on a narrow fixed column with visible overflow. Split date and time into stable lines and contain the cell so adjacent history columns can never overlap.
- Never derive speaker IDs with character arithmetic from a provider label. Normalize opaque labels by identity and first appearance, and repair legacy out-of-range IDs at the download boundary.
- Explicit silence-marker filters do not catch plausible-language Whisper loops. Guard only strong provider-shaped repetition evidence, preserve ordinary repeated speech, and run the guard before GPT correction can legitimize the loop.
- When an expiring credit lot has both available and reserved amounts, releasing an expired reservation must atomically zero and subtract any still-available balance. Marking the lot expired without reconciling that balance leaves `profiles.credits` stale.
- Diarized short-cue merging must not bridge even a brief positive silence between the same speaker's turns. Regressions must check original end times and the blank interval in both SRT and ASS; reading-duration targets do not authorize padding into silence.
- Korean quoted forms ending in `-라고/-다고/-냐고/-자고` are not independent clause endings merely because their last syllable is `고`. Keep dependent phrases with their predicates and check the user's complete sentence, not an isolated token.
- SRT exports contain recognized dialogue only. Preserve the first cue's original text and timestamps, number cues from one, and never remove a real utterance because it matches an obsolete 안내 phrase. Do not emit empty SRT files; batch archives must report completed transcriptions separately from included SRT files.
- Commit, push, passing CI, and a healthy production deployment are separate evidence. Verify the target SHA through production health; verify Notion writes by reading the page again rather than marking synchronization done when only local Markdown exists.
- Equal-start cues must survive timeline normalization independently, including ties created by splitting long subtitles. Filter empty and zero-length cues before trimming overlaps; never invent a speaker order to avoid a tie.
- A matching correction line count does not guarantee speech preservation. Reject blank lines, clear character-only deletion/addition, and changed short repetition counts per line, including changes hidden by a spelling correction elsewhere.
- Averaging audio channels can cancel opposite-phase speech. Preserve channels during large-WAV optimization, reduce sample rate only to meet the existing byte cap, and exercise per-channel signals and batch boundaries in regressions.
- A supported M4A need not be converted before diarization. Keep original bytes first and use a separate higher-quality conversion policy when format or size requires it; verify encoder behavior with synthetic audio instead of claiming recognition accuracy from mocks.
- A hard character cap is a constraint, not a target. Plan ordinary Korean phrase boundaries together so the final dependent predicate is not orphaned; compute the full plan once per source.
- Resolve ordinary source-window conflicts before long-text splitting. Equal-start unlabelled sources need stable source order and text preservation; speaker-labelled simultaneous speech follows its separate preservation policy.
- SRT absolute milliseconds do not store a frame rate. Separate editor sequence settings from file timestamps, expose milliseconds in the UI, and distinguish a reproducible file overlap from an unverified editor rendering issue.
- Rejoining a provider-separated Korean predicate needs a dependent predecessor and the existing ordinary pause bound. Respect terminal punctuation, speaker boundaries, and provider word timings.
- Semantic subtitle boundaries alone do not align speech. Request and preserve complete word times through correction, verify all spoken characters against the final text, and use first/last word edges without padding short responses. Reject stale or incomplete alignments rather than inventing times.
- Moving export splitting into stored editor rows can exceed existing row and per-row text limits. Keep verified compact cue timing for large results, revalidate it against edited text, and test JSON roundtrips and download limits together.
- Validate provider timestamp types before adding chunk offsets: coercing null, false, or empty strings can fabricate a valid zero. A chosen word boundary must also keep decimal and English internal periods inside their token so export cleanup cannot erase them.
- Do not deploy a signup benefit in a disabled state because optional external verification keys are unfinished. Keep the normal benefit available in an explicitly documented identity mode; enable stricter IP/CAPTCHA gating only with an exact opt-in mode and fail closed on invalid configuration values.
- Do not treat temporarily disabling the requested IP limit as the completed restoration. Keep the normal new-user credit available while designing the IP quota independently from optional CAPTCHA; only activate network gating after the production proxy source has been checked.
- Keep maintenance cleanup off the worker job-claim path. Slow or failing storage deletion must not delay new work; retain a bounded cleanup rate and stop retrying a failing batch until the next scheduled interval.
- Optional AI stages must demonstrate incremental benefit over the final guarded baseline with real API samples before release. Extra calls with unchanged results are not a completed quality improvement; report exclusion rates and added latency separately.
- Test apparently correct grammar rewrites against normal counterexamples before accepting them: a topic particle may mark an object (이유는 제가 설명합니다), so suffix preservation alone does not preserve meaning. Keep failed live samples, narrow acceptance rules, and rerun both positive and adversarial cases.
- For whole-sentence subtitle rewriting, unchanged timestamps do not prove unchanged speech correspondence. Check cross-cue token ownership, including repeated-token counts, and review meaning separately; transformed-word alignment cannot be claimed from the old audio word timestamps.
- A semantic verifier can approve an awkward sentence or overlook token movement. Test naturalness independently, retain failed real API cases, and distinguish local implementation completion from release reliability when bounded calls frequently fall back.
- Compare smaller AI batches on identical saved inputs, sequentially, counting all malformed/timeout fallbacks. Lower failure frequency can increase total latency and token use; do not compare a fast failed request with a successful request as a speed gain.
- Successful execution and equal subtitle times do not establish lyrical meaning preservation. If independent audio evidence is inconclusive, exclude those rewrites from quality wins and keep release approval separate from bounded local implementation completion.
- Keep upload option descriptions to one concise user-facing sentence; keep implementation limits in documentation and contextual result notices.
- An exact-silence decision needs all original channels and sample precision; downmix cancellation or low-volume quantization must never become deletion evidence. Keep unsupported decoding and exhausted budgets as unavailable.
- Bind a reversible subtitle exclusion to its exact text and source range. Freeze splitting and overlap handling before filtering, preserve mixed-source ownership, and prevent a display hold from refilling an excluded interval.
- Repeated text over sound is not evidence of absent speech. Preserve uncertain phrases for review, distinguish zero-signal measurements from human speech judgments, and report unchanged real-file output honestly.
- Convert audio duration to frame boundaries carefully: floating-point multiplication can invent an extra frame at EOF. Compare exact file frame counts and test non-integral decimal durations.
- Trace raw ASR, correction response, speech-preservation acceptance, and word-alignment acceptance separately. A contextually correct correction can be rolled back by a later timing guard; do not attribute every final error to the language model.
- A real retranscription comparison mixes recognition variability with product changes. Isolate local export masking on one shared fresh result, label a derived baseline honestly, and separate partial silence overlaps from display holds and wholly silent cues.
- A zero gap and valid word times do not prove the same speaker. Preserve uncertainty at source boundaries; dependent-predicate joins must distinguish dialogue-opening discourse markers from syntactic continuations and must not erase a known speaker boundary.
- 교정 내용의 보존 검사와 단어 시간 대응 검사는 별개다. 원전사·현재 결과·유일한 큐 소유권이 검증된 경우에만 기존 큐 시간으로 문구를 확정하고, 복원 정보와 저장·내보내기 경계도 함께 보존한다.
- 같은 글자 수나 긴 문장 전체의 낮은 편집 비율은 가까운 철자 교정의 근거가 아니다. 변경 부분의 한글 자모·부정 표현·말투·반복을 따로 검사하고, 동의어 치환과 숫자 변경 등의 정상적으로 보이는 위험 반례를 기존 전체 회귀에 포함한다.
- 최종 큐의 시작만 바꾸는 보정도 동일 시작 경쟁 큐의 일부에 적용하면 순서와 겹침을 바꿀 수 있다. 원시각과 고정 교정 계획을 유지하는 별도 근거로 처리하고, 부분 성공·사용자 원복·분석 한도에 따른 비대칭 상태를 함께 검증한다. 큐 끝을 잘라 반례를 숨기지 않는다.

- 모델 종료 시 번역과 오류 시 대체 호출, JSON 검수, 비교 도구까지 확인한다. 기본 모델 실패를 모의한 시험과 실제 예비 모델 응답을 구분한다.
- 같은 텍스트 모델의 가격은 한 단가표를 사용한다. 재시도 후 성공하면 응답별 사용량으로 추정하고 사용자 차감 정책과 분리한다.
- 입력 파일 용량과 검증에 필요한 샘플 용량을 구분한다. MP3 디코딩 오류가 보고된 구간은 자동 보정 근거로 사용하지 않고 동일한 디코드 샘플 원점으로 대조한다.

## 2026-12-24 전사 공급자 변경 검증

- 짧은 표본과 전체 파일은 같은 모델에서도 분할과 인식이 다르다. 원본과 내보낸 파일을 함께 대조하고 확인된 시작점과 단순 이동량을 구분한다.
- 내보낼 수 없는 시간 미확정 행을 편집 목록에 보존한다. 다듬기 성공 시 출력 가능한 큐로 목록을 재구성하는 경우에도 이 행이 남는지 검증한다.
- 말차례 경계를 문장 다듬기·단어 정렬·내보내기까지 유지한다. 표시 유지 시간을 발화 종료 시각으로 사용하지 않는다.

## Scribe의 짧은 표시와 미확정 시각 검수

- 편집 행의 발화 길이와 최종 표시 길이를 각각 잰다. 미확정 앞말을 복구하면 직전의 표시 유지 시간이 줄어들 수 있으므로 새로 짧아진 이웃도 검사한다.
- 동일 화자라도 다른 말차례를 합치지 않는다. 음량만으로 시각을 채우지 않으며, 자동 복구 전후에는 원래의 모든 행을 복원해 문자 순서와 화자 경계를 비교한다.
- 선별 범위와 실제 교정 성공률을 분리한다. 모의 응답의 부분 실패 처리 검사는 실제 문장 교정 정확도 근거가 아니다.

## Scribe 미확정 경계와 표시 시간

- 시간 없는 편집행을 최종 파일에서 제외해도 그 시각은 앞 자막의 표시 유지가 넘지 못하는 경계다. 뒤 자막의 시작을 옮겨 길이를 확보하지 않는다.
- 최소 표시 목표는 최종 표시 단계에서만 적용한다. 발화 연속성, 단어 정렬, 교정, 묶음과 다화자 검증에는 원래 시간을 사용한다.
- 전체 짧은 자막 수와 기존 대상의 개선 수를 따로 계산하고, 새로 짧아진 자막도 별도로 공개한다. 원음 검토 후보를 시간 복구 성과에 합산하지 않는다.

## 미확정 대사의 표시와 원음 검수

- 원행을 복구할 수 있어도 앞뒤 대사를 한 자막에 담으면 뒷말이 먼저 보인다. 출력된 기존 자막의 문구, 시작과 표시 끝까지 대조한다. 새 표시 구간 때문에 앞 자막이 1초 유지 조건 안으로 들어오는 경우도 검사한다.
- 같은 말차례에서 발화가 이어지는 파형만으로 독립된 말의 종료를 확정할 수 없다. 표시용 끝, 원래 시각, 청취 후보, 수동 확인을 구분한다.
- 내보내기 전 미확정 경고는 현재 저장본과 일치해야 한다. 묶음의 제외 건수가 같아도 내용이 바뀌면 새로 확인한다. TXT에는 시각이 없는 대사와 반복까지 남긴다.

## 양방향 복원 실험

- 가림 시험에서 대조 음성 선택에도 가린 길이를 쓰지 않는다. 다른 표현을 모두 거절해도 정상 표현까지 전부 거절했다면 정확도의 근거로 볼 수 없다.
- 간격에 소리가 있다는 것만으로는 대사·사람·말차례를 판별할 수 없다. 특히 같은 시각에 몰린 여러 화자의 발화, 웃음, 박수, 반향이 있는 구간은 독립 근거가 없으면 보류한다.
- 후속 발화가 추가될 때 앞 자막의 원래 발화 시간과 1초 규칙에 따른 표시 끝을 별도 검증한다. 이전 자막의 발화 끝 이전으로 자르거나, 새로운 짧은 큐가 생기면 자동 표시를 되돌린다.

## Scribe G · 검수 원칙

- 공급자의 동일 말차례에도 상대방의 대답이 섞일 수 있다. 호칭과 인사, 질문과 대답을 별도로 검사한다.
- 편집행의 발화 시각과 합친 SRT에서 뒤 구절이 보이는 시각을 따로 대조한다. 원문 반복, 화자 경계, 전체 해제 후의 복구 결과를 검사한다.
- 병합한 경계 수, 시간 미확정 대사, 짧아서 검토할 자막 수를 따로 보고한다. 편집 기록 없이 작업 시간 감소를 추정하지 않는다.

## Scribe G 및 GPT-6 Luna 전환

- 로컬 전사 키 보유와 구독 조회 권한, 상업 이용 자격은 별개다. 업체 전환은 명시적 설정으로만 진행한다.
- 전체 길이가 불명확한 파일을 마지막 대사 길이로 청구하지 않는다. 대사가 없는 응답도 예약 해제와 이력 생성을 각각 검사한다.
- 모델 기본값 변경 시 기존 모델의 단가 계산과 명시적 복귀를 검증한다. 단가 비교와 실제 생성 품질은 별개로 확인한다.

## 랜딩 미디어 교체

- 새 파일명이 기존 자산과 같아도 사용자가 지정한 화면 위치와 영상 개수를 먼저 확인한다. 서버가 만든 첫 화면과 실제 재생 화면을 모두 대조한다.
- 영상에 문구가 포함된 경우 원본 비율을 유지하고 제목과 버튼은 프레임 밖에 배치한다. 제외한 영상과 포스터는 빌드와 네트워크 요청에서도 사라졌는지 확인한다.

## 변환 옵션과 자막 경계

- 선택 파일이 필요해도 기능 위치와 용도는 주 파일을 고르기 전부터 안내한다. 비활성 버튼에는 다음 동작을 함께 표시한다.
- 쉼으로 분리된 두 행을 표시할 때는 원래 화자와 단어 시각을 검증한다. 관형어와 같은 글자로 끝나는 명사, 조사, 다른 화자의 대답도 반례로 검사한다.

## 로그인 시 변환 복구

- 작업 기록과 재시도용 키가 남아 있어도 완료된 작업을 시작 화면에 자동으로 열지 않는다. 접수 후 응답이 끊긴 경우, 완료 후 재로그인, 같은 탭 새로고침, 기록에서 직접 열기를 구분해 검사한다.
