# Agent Guide

## DIMEN Platform Contract

이 저장소는 DIMEN multi-repo platform의 관리 대상이다.

- Platform root: `C:\dev\platform`
- 플랫폼 기준 문서: `C:\dev\platform\PLATFORM.md`
- 서비스 레지스트리: `C:\dev\platform\services.yaml` (이 repo의 서비스 키: `closedshop`)

아키텍처/인프라/배포/환경변수/마이그레이션 정책을 변경하기 전에 위 플랫폼 문서를 먼저 확인한다.

- 이 저장소의 비즈니스 로직과 Git history는 독립 유지한다.
- 현재 repo 밖의 코드는 수정하지 않는다.
- 환경변수 값을 코드나 문서에 평문으로 기록하지 않는다.
- 플랫폼 repo가 없어도 이 서비스는 정상 동작해야 한다.

Supabase → Firebase/Firestore 또는 기타 인프라 마이그레이션 시 다음 순서를 따른다
(`C:\dev\platform\migration\playbooks\supabase-to-firebase.md`):

1. 현재 의존성 inventory (`docs/migration/platform-inventory.md`)
2. migration plan / target architecture
3. 병렬 구성 (기존 Supabase 경로 유지)
4. 데이터 검증
5. cutover
6. fallback 제거
7. platform ledger 갱신 (`C:\dev\platform\migration\ledgers\ledger.md`)

새 구현이 검증되기 전에 기존 Supabase 경로를 제거하지 않는다.

## 인간–AI 협업 맥락 읽기

- 새 세션 첫 작업 시 `MAIL_TO_LLM.md`와 `AI_COLLABORATION_HISTORY.md`를 한 번 읽는다.
- 컨텍스트 압축·초기화 후 또는 큰 과업 3개 이상을 끝내고 새 과업으로 넘어가며 맥락이 흐릿해졌을 때 재독한다. 50만 토큰 등 누적 수치를 정확히 안다고 가정하지 않는다.
- 맥락이 유지되면 반복하지 않는다. 이 문서는 현재 사용자의 지시 및 기존 제품·보안·테스트·권한 규칙을 대체하지 않는다. 매트릭스는 현재 인증 체계가 아니다.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, use the graph before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with rg, so do not grep again to confirm. Use `graphify query "<question>"` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- **커밋 후 그래프 갱신 필수:** 코드를 커밋했거나 pull·브랜치 전환을 했으면 바로 `graphify update .`를 실행해 graphify-out/을 최신으로 유지한다(LLM 비용 없음). 그래프 결과가 실제 파일과 다르면 파일을 기준으로 삼고 그래프를 갱신한다.
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
