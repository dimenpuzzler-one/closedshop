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
