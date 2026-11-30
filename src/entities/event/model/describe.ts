import type { Schemas } from "@/shared/api";

type ProjectEvent = Schemas["ProjectEvent"];
export type EventTone = "default" | "success" | "warn" | "danger";

/** payload에는 id만 있다. 이름은 화면이 가진 목록(태스크·에이전트·멤버)에서 찾는다 */
export interface EventLookup {
  task: (id: string) => string | undefined;
  agent: (id: string) => string | undefined;
  person: (userId: string) => string | undefined;
}

/** 화면이 이미 받아 둔 목록으로 찾기 함수를 만든다. 목록이 아직 없으면 이름 대신 기본 문구가 나온다 */
export function makeEventLookup(
  tasks: { id: string; title: string }[] = [],
  agents: { agentId: string; agentName: string }[] = [],
  members: { userId: string; nickname: string | null; loginId?: string | null }[] = [],
): EventLookup {
  return {
    task: (id) => tasks.find((t) => t.id === id)?.title,
    agent: (id) => agents.find((a) => a.agentId === id)?.agentName,
    person: (id) => {
      const m = members.find((x) => x.userId === id);
      return m ? (m.nickname ?? m.loginId ?? undefined) : undefined;
    },
  };
}

const ROLE: Record<string, string> = { FRONTEND: "FE", BACKEND: "BE", PM: "PM(대표)" };

/** 누가 했는가. 에이전트가 했으면 에이전트, 아니면 책임 주체(사람 또는 system:*) */
export function eventActor(e: ProjectEvent, l: EventLookup) {
  // 배정·해제는 actorAgentId에 배정된 에이전트가 들어 있다 — 한 사람은 대표다
  const byPerson =
    e.type === "MEMBER_ASSIGNED" || e.type === "MEMBER_UNASSIGNED" || e.type === "GITHUB_COLLABORATORS_INVITED";
  if (e.actorAgentId && !byPerson) return l.agent(e.actorAgentId) ?? "에이전트";
  if (e.onBehalfOf === "system:pm") return "PM";
  if (e.onBehalfOf === "system:experiment") return "실험 자동";
  if (e.onBehalfOf.startsWith("system:")) return "시스템";
  return l.person(e.onBehalfOf) ?? "사람";
}

/** 이벤트 한 줄 요약과 색. 모르는 type은 서버 이름을 드러내지 않고 "기타 활동"으로 보인다 */
export function describeEvent(e: ProjectEvent, l: EventLookup): { text: string; tone: EventTone } {
  const p = e.payload as Record<string, unknown>;
  const str = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : "");
  const num = (k: string) => (typeof p[k] === "number" ? (p[k] as number) : 0);
  const task = () => l.task(str("taskId")) ?? "태스크";
  // 기획 단계 질문은 태스크가 없다 (옛 이벤트에는 stage가 없다 = 구현 중)
  const questionOf = () =>
    str("stage") === "feature_spec" ? "기능 명세" : str("stage") === "contract" ? "API 계약" : task();
  const agent = () => l.agent(str("agentId")) ?? "에이전트";
  const role = () => ROLE[str("teamRole")] ?? str("teamRole");

  switch (e.type) {
    case "PROJECT_CREATED":
      return { text: "프로젝트 생성", tone: "default" };
    case "MEMBER_ASSIGNED":
      return { text: `${role()} 배정 · ${agent()}`, tone: "default" };
    case "MEMBER_UNASSIGNED":
      return { text: `${role()} 배정 해제 · ${agent()}`, tone: "default" };
    case "MEMBER_AGENT_DETACHED":
      return { text: `${role()} 에이전트 연결 해제 · 담당은 그대로 · ${agent()}`, tone: "warn" };
    case "MEMBER_AGENT_ATTACHED":
      return { text: `${role()} 에이전트 다시 연결 · ${agent()}`, tone: "default" };
    case "ROOM_MESSAGE_SENT":
      return { text: `${ROLE[str("role")] ?? str("role")} 룸에 메시지 · ${str("text").slice(0, 40)}`, tone: "default" };
    case "TASK_CANCELLED":
      return { text: `태스크 취소 · ${str("title") || task()}${str("reason") && ` — ${str("reason")}`}`, tone: "warn" };
    case "PROJECT_STARTED":
      return { text: `프로젝트 시작 · 태스크 ${num("taskCount")}개`, tone: "success" };
    case "SPEC_CREATED":
      return { text: `명세 생성 · ${str("featureKey")}`, tone: "default" };
    case "TASK_CREATED":
      return { text: `태스크 생성 · ${str("title")}`, tone: "default" };
    case "TASKS_IMPORTED": {
      const n = (k: string) => (Array.isArray(p[k]) ? (p[k] as unknown[]).length : 0);
      return { text: `가져오기 · 명세 ${n("specIds")}개 · 태스크 ${n("taskIds")}개`, tone: "default" };
    }
    case "TASK_CLAIMED":
      return { text: `태스크 수령 · ${task()}`, tone: "default" };
    case "ARTIFACT_SUBMITTED":
      return { text: `제출 · ${task()} (${num("attempt")}회차)`, tone: "default" };
    case "VERIFICATION_COMPLETED": {
      const outcome = str("outcome");
      if (outcome === "DONE") return { text: `검증 통과 · 완료 · ${task()}`, tone: "success" };
      if (outcome === "AWAITING_APPROVAL") return { text: `검증 통과 · 승인 대기 · ${task()}`, tone: "warn" };
      if (outcome === "ESCALATED") return { text: `검증 3회 실패 · 에스컬레이션 · ${task()}`, tone: "danger" };
      if (outcome === "RETRY") return { text: `검증 실패 · 재시도 · ${task()}`, tone: "danger" };
      if (outcome === "PENDING") return { text: `검증 진행 중 · ${task()}`, tone: "default" };
      return { text: `검증 ${outcome} · ${task()}`, tone: "default" };
    }
    case "APPROVAL_REQUESTED":
      return { text: `승인 요청 · ${task()}`, tone: "warn" };
    case "APPROVAL_RESULT":
      return str("decision") === "APPROVE"
        ? { text: `승인 · ${task()}`, tone: "success" }
        : { text: `반려 · ${task()}${str("reason") && ` — ${str("reason")}`}`, tone: "danger" };
    case "NOTE_PUBLISHED":
      return { text: `인계 노트 · ${str("title")}`, tone: "default" };
    case "NOTES_ACK_REQUIRED": {
      const n = Array.isArray(p.noteIds) ? p.noteIds.length : 0;
      return { text: `확인할 노트 ${n}개 · ${task()}`, tone: "warn" };
    }
    case "DECISIONS_ACK_REQUIRED": {
      const n = Array.isArray(p.decisionIds) ? p.decisionIds.length : 0;
      return { text: `새 결정 확인 요청 ${n}개 · ${task()}`, tone: "warn" };
    }
    case "TOOL_DENIED":
      return { text: `도구 사용 거부 · ${str("actionKey")}${str("path") && ` ${str("path")}`}`, tone: "danger" };
    case "PM_REVIEW_DEGRADED":
      return { text: `PM 리뷰 없이 자동 처리 · ${str("actionKey")}`, tone: "warn" };
    case "PM_PLAN_REQUESTED":
      return { text: str("kind") === "revise" ? "PM 수정 요청" : "PM 계획 요청", tone: "default" };
    case "PM_CALL":
      return { text: `PM 호출${e.tokenCost !== null ? ` · $${e.tokenCost.toFixed(2)}` : ""}`, tone: "default" };
    case "PM_PLAN_DRAFTED":
      return { text: `PM 초안 · 명세 ${num("specCount")}개 · 태스크 ${num("taskCount")}개`, tone: "default" };
    case "PM_PLAN_FAILED":
      return { text: `PM 계획 실패 (${str("reason")})`, tone: "danger" };
    case "PLAN_APPLIED": {
      const n = (k: string) => (Array.isArray(p[k]) ? (p[k] as unknown[]).length : 0);
      return { text: `계획 승인 · 명세 ${n("specIds")}개 · 태스크 ${n("taskIds")}개`, tone: "success" };
    }
    case "PLAN_REJECTED":
      return { text: `계획 반려${str("reason") && ` — ${str("reason")}`}`, tone: "default" };
    case "TASK_DISPATCHED":
      return { text: `실행 지시 · ${str("title") || task()}`, tone: "default" };
    case "AGENT_RUN_STARTED":
      return { text: `에이전트 실행 시작 · ${task()}`, tone: "default" };
    case "AGENT_RUN_ENDED":
      return str("outcome") === "disconnected"
        ? { text: `에이전트 연결 해제로 실행 중지 · ${task()}`, tone: "warn" }
        : { text: `에이전트 실행 종료 · ${task()}`, tone: "default" };
    case "TASK_BLOCKED":
      return { text: `제출 없이 멈춤 · 담당 확인 필요 · ${task()}`, tone: "warn" };
    case "TASK_RESUMED":
      return { text: `재개 · ${task()}${str("note") && ` — ${str("note")}`}`, tone: "default" };
    case "RELEASE_REQUESTED":
      return { text: `모든 태스크 완료 · 통합 확인 요청 (확인 항목 ${num("checkCount")}개)`, tone: "warn" };
    case "RELEASE_DECIDED":
      return str("decision") === "APPROVE"
        ? { text: "통합 확인 승인 · 프로젝트 완료", tone: "success" }
        : { text: `통합 확인 반려${str("reason") && ` — ${str("reason")}`}`, tone: "danger" };
    case "ACTION_DETECTED":
      return { text: `행동 감지 · ${str("actionKey")} · ${task()}`, tone: "warn" };
    case "GITHUB_COLLABORATORS_INVITED": {
      const results = Array.isArray(p.results) ? (p.results as { status?: unknown }[]) : [];
      // skipped는 멤버가 GitHub를 연결하지 않아 건너뛴 것 — 실패가 아니다
      const failed = results.filter((r) => r.status === "failed").length;
      const skipped = results.filter((r) => r.status === "skipped").length;
      if (failed > 0)
        return { text: `GitHub 협업자 초대 · ${results.length}개 레포 중 ${failed}개 실패 · ${agent()}`, tone: "warn" };
      if (skipped > 0)
        return { text: `GitHub 협업자 초대 건너뜀 · 멤버가 GitHub를 연결하지 않음 · ${agent()}`, tone: "default" };
      return { text: `GitHub 협업자 초대 · 레포 ${results.length}개 · ${agent()}`, tone: "default" };
    }
    case "PROJECT_SETTINGS_UPDATED": {
      const after = p.after as { questionRelay?: unknown; questionMode?: unknown } | undefined;
      const mode = after?.questionMode === "experiment" ? " · 실험 모드" : "";
      return { text: `질문 중계 ${after?.questionRelay === false ? "끔" : "켬"}${mode}`, tone: "default" };
    }
    case "ROUTING_RULES_UPDATED":
      return { text: p.after ? "질문 라우팅 규칙 변경" : "질문 라우팅 규칙 삭제", tone: "default" };
    case "QUESTION_ASKED":
      return {
        text: `${str("askerRole") === "PM" ? "PM" : (ROLE[str("askerRole")] ?? "에이전트")} → ${ROLE[str("targetRole")] ?? "자기 소관"} 질문 · ${questionOf()}`,
        tone: "default",
      };
    case "QUESTION_ANSWERED":
      return {
        text: `${str("source") === "auto_first_option" ? "자동 답(추천안)" : "질문에 답함"} · ${questionOf()}`,
        tone: "default",
      };
    case "TASK_COMPLETED_MANUALLY": {
      const paths = Array.isArray(p.changedPaths) ? p.changedPaths.length : 0;
      return {
        text: `직접 완료 · 커밋 ${str("commitSha").slice(0, 7)} · 파일 ${paths}개 · ${str("title") || task()}`,
        tone: "success",
      };
    }
    case "QUESTION_REROUTED":
      return {
        text: `${ROLE[str("fromRole")] ?? "담당"} → ${ROLE[str("targetRole")] ?? str("targetRole")} 질문 다시 보냄${str("reason") && ` — ${str("reason")}`} · ${questionOf()}`,
        tone: "default",
      };
    case "QUESTION_GOLD_LABELED":
      return { text: `평가 · 질문에 정답 담당자를 붙임 · ${task()}`, tone: "default" };
    case "QUESTION_EXPIRED":
      // 초안·계약을 "가정으로 확정"하면 남은 질문이 추천안으로 닫힌다
      return str("reason") === "confirmed_with_assumptions"
        ? { text: `가정으로 닫힌 질문 · 추천안 · ${questionOf()}`, tone: "default" }
        : { text: `질문 만료 · 답이 없음 · ${questionOf()}`, tone: "danger" };
    case "CONTRACT_REQUESTED": {
      const n = Array.isArray(p.contractIds) ? p.contractIds.length : 0;
      return { text: `API 계약 작성 요청 · ${n}개`, tone: "default" };
    }
    case "CONTRACT_DRAFTED":
      return { text: `API 계약 초안 · ${str("featureKey")}`, tone: "default" };
    case "CONTRACT_REVISION_REQUESTED":
      return {
        text: `API 계약 수정 요청 · ${str("featureKey")}${str("feedback") && ` — ${str("feedback")}`}`,
        tone: "warn",
      };
    case "CONTRACT_APPROVED":
      return { text: `API 계약 확정 · ${str("featureKey")}`, tone: "success" };
    case "CONTRACT_FAILED":
      return { text: `API 계약 초안 실패 · ${str("featureKey")}`, tone: "danger" };
    case "PROJECT_ABORTED":
      return { text: `프로젝트 중단${str("reason") && ` — ${str("reason")}`}`, tone: "danger" };
    case "PROJECT_DELETED":
      return { text: "프로젝트 삭제", tone: "danger" };
    case "GITHUB_COLLABORATORS_REMOVED":
      return { text: `GitHub 협업자 제거 · ${agent()}`, tone: "default" };
    case "QUESTION_DRAFTED":
      return { text: `질문 초안 · ${questionOf()}`, tone: "default" };
    case "TASK_BLOCKED_ON_QUESTION":
      return { text: `질문 답을 기다리며 멈춤 · ${task()}`, tone: "warn" };
    case "TASK_MERGED_TO_DEFAULT":
      return { text: `기본 브랜치에 병합 · ${task()}`, tone: "success" };
    case "EXPERIMENT_SKIPPED":
      return { text: "실험 모드 · 자동으로 넘어감", tone: "default" };
    default:
      return { text: "기타 활동", tone: "default" };
  }
}
