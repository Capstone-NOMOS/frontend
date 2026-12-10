<div align="center">

# 🧭 NOMOS frontend

**AI 에이전트 팀이 일하는 걸 사람이 지켜보고, 승인하고, 질문에 답하는 협업 도구**

![Next.js](https://img.shields.io/badge/Next.js_16-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_v4-06B6D4?logo=tailwindcss&logoColor=white)
![TanStack Query](https://img.shields.io/badge/TanStack_Query-FF4154?logo=reactquery&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?logo=vercel&logoColor=white)

[백엔드 레포](https://github.com/Capstone-NOMOS/backend) · [문서](./docs/README.md) · [ADR](./docs/adr/)

</div>

<br />

> 에이전트가 태스크를 받아 구현하면 서버가 검증함.
> 사람은 대시보드와 룸에서 진행 상황을 실시간으로 보다가 **필요한 순간에만 개입함.**

| 대시보드 | 역할 룸 |
| --- | --- |
| ![프로젝트 대시보드 — 에이전트 상태, 태스크 칸반, 승인 대기, 최근 활동](./docs/images/dashboard.png) | ![FE 룸 — 에이전트·PM의 진행 기록과 질문 카드](./docs/images/room.png) |

<sub>※ 스크린샷은 로컬 테스트 데이터임</sub>

<br />

## 📚 목차

- [🛠 스택](#-스택)
- [🏗 아키텍처](#-아키텍처)
- [⚡ 성능](#-성능)
- [🤖 AI 활용 방식](#-ai-활용-방식)
- [🚀 실행](#-실행)
- [📖 문서](#-문서)

<br />

## 🛠 스택

`src`에서 실제로 import하는 것만 적음.

| 영역 | 사용 |
| --- | --- |
| 프레임워크 | Next.js 16 (App Router · Turbopack) · React 19 · TypeScript |
| 서버 상태 | `@tanstack/react-query` |
| 긴 목록 | `@tanstack/react-virtual` (활동 로그) |
| 실시간 | 브라우저 기본 `WebSocket` (라이브러리 없음) |
| 스타일 | Tailwind CSS v4 · `lucide-react` 아이콘 |
| API 타입 | `openapi-typescript`로 백엔드 OpenAPI에서 생성 |
| 품질 | ESLint + `eslint-plugin-boundaries` · Prettier · Vitest · GitHub Actions |
| 배포 | Vercel |

> 전역 상태 라이브러리, UI 컴포넌트 라이브러리, 마크다운 라이브러리는 안 씀.
> 화면의 데이터는 전부 서버에서 오고 **쿼리 캐시가 유일한 보관소임.**

<br />

## 🏗 아키텍처

서버는 화면에 **데이터를 밀어 주지 않음.** "무엇이 바뀌었는지"만 알려 주고, 화면은 그 신호로 해당 쿼리를 다시 읽음.

```mermaid
flowchart LR
  subgraph BE["백엔드"]
    API["REST API"]
    WS["/api/stream (WebSocket)"]
  end

  subgraph FE["브라우저"]
    direction TB
    subgraph L3["shared"]
      strm["stream.ts<br/>연결 · 재연결 · 구독"]
      client["client.ts<br/>apiFetch · 쓰기 중복 제거"]
    end
    subgraph L2["entities"]
      hooks["쿼리 훅<br/>useTasks · useRoomFeed …"]
    end
    subgraph L1["widgets"]
      rsync["useRealtimeSync<br/>topic → 쿼리 키"]
      view["화면 블록<br/>대시보드 · 룸 …"]
    end
    cache[("쿼리 캐시")]
  end

  WS -->|"changed · topics<br/>(데이터 없음)"| strm
  strm --> rsync
  rsync -->|"invalidateQueries"| cache
  cache --> hooks
  hooks -->|"GET"| client
  client --> API
  hooks --> view
  hooks -.->|"대비용 폴링<br/>연결 중 30초 · 끊기면 4~5초"| client
```

- **📡 신호 경로(실선)** — 서버에서 변화가 커밋되면 `/api/stream`으로 topic이 옴. `useRealtimeSync`가 topic을 쿼리 키로 바꿔 무효화하고, 화면에 떠 있는 쿼리만 다시 읽음
- **🔁 대비용 폴링(점선)** — 신호는 재전송되지 않음. 연결이 끊긴 동안과, 이벤트를 남기지 않는 변화를 위해 폴링을 남겨 둠. 연결 중에는 30초, 끊기면 원래 주기로 돌아감
- **🧱 레이어** — `app → widgets → entities → shared` 한 방향으로만 import함. 문서가 아니라 린트(`eslint-plugin-boundaries`)가 판정함

```
src/
  app/        라우팅 · 레이아웃 · 프로바이더. page.tsx는 위젯을 부르는 얇은 셸
  widgets/    화면 블록 (대시보드, 룸, 받은 편지함 …)
  entities/   도메인별 API 훅 · 쿼리 키 · 도메인 UI (task, room, question …)
  shared/     도메인을 모르는 부품 — fetch 래퍼, 실시간 연결, 포맷 유틸, 기본 UI
```

자세한 내용은 [docs/architecture.md](./docs/architecture.md) 참고.

<br />

## ⚡ 성능

세 가지를 재고 고침. 수치는 한 기기(i7-1165G7 · 16GB · Chrome 157)에서 잰 값임 — 절대값보다 **전후 비율**을 볼 것.

### 1️⃣ 화면을 오갈 때의 재요청 · [ADR 0020](./docs/adr/0020-신호-연결-중-재요청-제거.md)

대시보드 → 활동 → 대시보드를 3번 왕복하며 `/api` 요청 수를 셈 (로컬 백엔드 · 개발 모드 · 신호 연결 상태 · Resource Timing).

| | 활동으로 이동 | 대시보드로 복귀 | 왕복 3회 합계 |
| --- | --- | --- | --- |
| 이전 (`staleTime: 0`) | 3건 | 10건 | 39건 |
| 이후 (30초 안) | **0건** | **0건** | **0건** |

30초가 지난 뒤 돌아오면 이전처럼 다시 읽음.

### 2️⃣ 룸 피드 렌더 · [docs/perf-room-feed.md](./docs/perf-room-feed.md)

더미 피드 500 · 2,000줄, 프로덕션 프로파일링 빌드(`next build --profile`), React `<Profiler>`의 커밋 시간. 예열 3회를 버리고 5회의 중앙값.

| 상황 | 줄 수 | 변경 전 | 변경 후 |
| --- | --- | --- | --- |
| "생각 중" 타이머 1틱 (에이전트 실행 중 매초) | 500 | 138.4ms | **0.1ms** |
| | 2,000 | 619.7ms | **0.4ms** |
| 새 줄 1개 도착 | 500 | 167.3ms | **3.4ms** |
| | 2,000 | 668.0ms | **9.9ms** |
| 처음 그리기 (룸 재진입) | 500 | 246.9ms | 225.1ms |
| | 2,000 | 1314.7ms | 1015.2ms |

- ✅ **고친 것** — 1초 타이머가 피드 전체를 다시 그리던 것(타이머 state를 작은 컴포넌트로), 새 줄 하나에 모든 줄이 다시 그려지던 것(줄 `memo` + id 기준 구조 공유)
- 🔍 **재 보니 병목이 아니었던 것** — 줄 계산(`toRows`). 2,000줄에 0.03ms라 `useMemo`를 안 넣음
- ⏸ **고치지 않은 것** — 처음 그리기. 줄이려면 목록 가상화가 필요한데, 질문 카드에 쓰던 답이 사라지는 문제 등과 충돌함. 룸은 처음에 50줄만 받으므로 지금은 안 하기로 함

### 3️⃣ 활동 로그 가상화 · [docs/perf-activity.md](./docs/perf-activity.md) · [ADR 0021](./docs/adr/0021-활동-로그-가상화.md)

더미 이벤트 3,000건을 전부 펼친 상태("더 보기" 100번), 프로덕션 프로파일링 빌드, 헤드리스 Chrome, 5회 중앙값.

| | 변경 전 | 가상화 없이 ②③만 | 변경 후 |
| --- | --- | --- | --- |
| 처음 그리기 (React 커밋 시간 합) | 680.5ms | 140.1ms | **3.1ms** |
| 새 이벤트 1건 도착 | 773.8ms | 38.9ms | **3.1ms** |
| 스크롤 프레임 간격 (중앙값 / p95) | 16.7 / 17.0ms | 16.7 / 17.0ms | 17.2 / 21.6ms |
| DOM 노드 수 | 21,158 | 21,158 | **347** |
| JS heap | 21.2MB | 21.3MB | **9.5MB** |

- ✅ **고친 것** — ① 화면에 걸린 줄만 그리기(`@tanstack/react-virtual`) ② 줄마다 새로 만들던 날짜 포매터 재사용 ③ 렌더마다 3,000건을 다시 합치던 `select` 함수를 훅 밖으로
- 🔍 **재 보니 가상화가 주범을 고친 게 아니었음** — 변경 전 렌더 시간의 대부분은 DOM이 아니라 ②였음. 가운데 열이 그 몫임. 가상화의 몫은 DOM · 메모리와 140ms → 3ms
- ⚠️ **나아지지 않은 것** — 스크롤. 가상화만 넣었을 때는 프레임 간격이 53.8ms까지 나빠졌고(②③이 스크롤로 옮겨 가 드러남), 둘을 고쳐 변경 전 수준으로 되돌림
- 커밋 시간은 렌더 시간임. 레이아웃 · 페인트는 안 들어 있음. 더미의 줄 구성 비율은 가정임

> 측정 도구(목 서버 · 수집 스크립트)와 원본 값은 [`perf/`](./perf/)에 있음.

<br />

## 🤖 AI 활용 방식

이 레포의 코드는 대부분 Claude Code와 함께 씀. 숨기지 않음 — 머지 커밋을 뺀 81개 커밋 중 80개에 `Co-Authored-By: Claude` 트레일러가 있음.

| 역할 | 담당 |
| --- | --- |
| 무엇을 만들지 — 기능 명세, 백엔드와의 API 계약 | 🧑 사람 |
| 어떻게 만들지의 결정 — ADR. 선택지와 치를 비용을 보고 고름 | 🧑 사람 |
| 구현 · 리팩터링 · 테스트 작성 · 측정 스크립트 실행 · 문서 초안 | 🤖 Claude Code |
| 검증 — 무엇을 어떤 기준으로 잴지 정하기, 결과 판단, 화면 확인, PR 리뷰와 머지 | 🧑 사람 |

AI가 규칙을 "기억"하길 기대하지 않고, **어길 수 없게 고정함.**

- **📜 [`AGENTS.md`](./AGENTS.md)** — 매 세션에 읽히는 규칙. "명세와 코드가 다르면 명세가 맞다", "명세에 없는 결정은 지어내지 말고 질문할 것", "패키지 추가 전 반드시 물어볼 것", 낙관적 업데이트 금지 등
- **🧱 경계 린트** — 레이어 규칙은 문서가 아니라 `eslint-plugin-boundaries`가 판정함. 예외를 추가해 우회하는 건 금지 ([ADR 0006](./docs/adr/0006-규칙을-기계로-고정.md))
- **🚦 CI 게이트** — 포맷 · 린트 · 타입 · 테스트 · 빌드를 통과해야 머지됨
- **📝 ADR** — 한 번 내린 결정을 다음 세션이 뒤집지 않게 함. "왜 이렇게 돼 있지?"의 답이 코드 옆에 있음
- **🔀 흐름** — 이슈 → 브랜치 → 작업 → PR. 머지는 사람이 함

잘 안 됐던 것도 있음. 성능 측정에서 처음 세운 가설("줄 계산이 병목일 것")은 재 보니 틀렸고, 개발 모드 수치는 예열에 따라 몇 배씩 달라져 프로덕션 빌드로 다시 재야 했음. 측정 과정은 [docs/log.md](./docs/log.md)에 그대로 남김.

<br />

## 🚀 실행

Node 20.9 이상 · pnpm 10 이상.

```bash
pnpm install
pnpm dev          # http://localhost:3001
```

백엔드 주소는 `.env.local`의 `NEXT_PUBLIC_API_BASE_URL`로 줌 (예: `http://localhost:3000/api`).

```bash
pnpm format       # Prettier
pnpm lint         # ESLint + 레이어 경계
pnpm typecheck    # next typegen + tsc
pnpm test         # Vitest
pnpm build
pnpm gen:api      # 백엔드 OpenAPI에서 타입 재생성
```

<br />

## 📖 문서

[docs/README.md](./docs/README.md)에 목록이 있음 — 기능 명세, 아키텍처, 컨벤션, 디자인 토큰, ADR.
