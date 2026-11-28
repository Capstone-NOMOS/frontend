"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, CheckCircle2, Loader2, Lock, Play } from "lucide-react";
import { errorDetails, errorMessage, type Schemas } from "@/shared/api";
import type { TeamRole } from "@/shared/model";
import {
  Badge,
  Button,
  ConfirmButton,
  RemovalError,
  RevocationNotice,
  SectionTitle,
  Segmented,
  Textarea,
} from "@/shared/ui";
import { fmtDateTime } from "@/shared/lib/format";
import { agentKeys, useOrgAgents } from "@/entities/agent";
import { useOrgMembers } from "@/entities/org";
import {
  ProjectStatusBadge,
  useAbortProject,
  useAssignMember,
  useDeleteProject,
  useProject,
  useResendGithubInvite,
  useStartProject,
  useUnassignMember,
  useUpdateProjectSettings,
  useUpdateRoutingRules,
} from "@/entities/project";
import { TEAM_ROLE_META, TeamRoleBadge, useTasks } from "@/entities/task";
import { useCurrentUser } from "@/entities/user";

const ROLES: TeamRole[] = ["FRONTEND", "BACKEND"];

type Member = Schemas["ProjectMember"];
type OrgAgent = Schemas["OrgAgent"];

/** 진행 중(planning·active·halted). 끝난 프로젝트(completed·aborted)는 멤버·중단 모두 409 PROJECT_NOT_OPEN */
const isOpen = (status: Schemas["Project"]["status"]) => status !== "completed" && status !== "aborted";

export function SettingsView({ projectId }: { projectId: string }) {
  // AuthGate·AppShell 안쪽이므로 me와 프로젝트 상세가 있다
  const me = useCurrentUser().me!;
  const isRep = me.orgRole === "REPRESENTATIVE";
  const { project, repos, members } = useProject(projectId).data!;
  const started = project.startedAt !== null;
  const open = isOpen(project.status);
  // 에이전트 주인 닉네임·배정 후보·접속 상태
  const agents = useOrgAgents(me.orgId);

  // 스크롤·여백·탭은 설정 페이지가 그린다
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight">프로젝트 설정</h1>
        <p className="mt-1 text-[14px] text-ink-500">
          {isRep
            ? "에이전트 역할을 배정하고 프로젝트를 시작합니다."
            : "대표가 역할을 배정하고 프로젝트를 시작합니다. 현재 설정을 확인하세요."}
        </p>
      </div>

      <section className="card p-5">
        <SectionTitle>기본 정보</SectionTitle>
        <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-[13.5px] sm:grid-cols-2">
          <Row k="이름">{project.name}</Row>
          <Row k="상태">
            <ProjectStatusBadge status={project.status} />
          </Row>
          <Row k="마감일">{project.deadline ?? "없음"}</Row>
          <Row k="레포">
            {repos.length > 0 ? (
              <span className="flex flex-col gap-0.5 font-mono text-[13px]">
                {repos.map((r) => (
                  <span key={r.id}>{r.fullName}</span>
                ))}
              </span>
            ) : (
              "없음"
            )}
          </Row>
        </dl>
      </section>

      <MembersSection
        projectId={projectId}
        orgId={me.orgId!}
        members={members}
        agents={agents.data?.agents}
        agentsError={agents.error}
        open={open}
        isRep={isRep}
        myUserId={me.userId}
      />

      <QuestionRelaySection projectId={projectId} project={project} editable={isRep && !started} />

      {/* 저장된 규칙이 바뀌면(다른 탭·저장 후 다시 읽기) 입력 칸을 새로 채운다 */}
      <RoutingRulesSection
        key={JSON.stringify(project.routingRules)}
        projectId={projectId}
        project={project}
        editable={isRep && open}
      />

      <StartSection projectId={projectId} project={project} members={members} isRep={isRep} />

      {isRep && open && <AbortSection projectId={projectId} />}
      {isRep && <DeleteSection projectId={projectId} />}
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-16 shrink-0 text-ink-500">{k}</dt>
      <dd className="min-w-0 font-medium">{children}</dd>
    </div>
  );
}

function ownerName(agents: OrgAgent[] | undefined, agentId: string | null) {
  const a = agents?.find((x) => x.agentId === agentId);
  return a ? (a.nickname ?? "이름 없음") : null;
}

function MembersSection({
  projectId,
  orgId,
  members,
  agents,
  agentsError,
  open,
  isRep,
  myUserId,
}: {
  projectId: string;
  orgId: string;
  members: Member[];
  agents: OrgAgent[] | undefined;
  agentsError: Error | null;
  open: boolean;
  isRep: boolean;
  myUserId: string;
}) {
  const queryClient = useQueryClient();
  const assign = useAssignMember(projectId);
  const unassign = useUnassignMember(projectId);
  const orgMembers = useOrgMembers(orgId).data;
  // 배정이 바뀌면 에이전트의 assignment도 바뀐다 (entities끼리 키를 못 쓰므로 위젯에서 무효화)
  const refreshAgents = () => queryClient.invalidateQueries({ queryKey: agentKeys.org(orgId) });
  // 시작 뒤에도 빼고 넣을 수 있다 — 빠진 역할의 태스크는 새로 배정할 때까지 기다린다
  const editable = isRep && open;
  const busy = assign.isPending || unassign.isPending;

  return (
    <section id="members" className="card scroll-mt-6 p-5">
      <SectionTitle>역할 배정</SectionTitle>
      {!open && (
        <p className="mb-3 flex items-center gap-1.5 text-[13px] text-ink-700">
          <Lock size={13} /> 끝난 프로젝트는 멤버를 바꿀 수 없습니다.
        </p>
      )}
      <ul className="divide-y divide-ink-100">
        {ROLES.map((role) => {
          const member = members.find((m) => m.teamRole === role);
          return (
            <li key={role} className="flex flex-wrap items-center gap-3 py-3">
              <span className="w-10">
                <TeamRoleBadge role={role} />
              </span>
              {member ? (
                <>
                  <span className={member.agentName ? "text-[14px] font-medium" : "text-[14px] text-ink-500"}>
                    {member.agentName ?? "에이전트 연결 필요"}
                  </span>
                  {ownerName(agents, member.agentId) && (
                    <span className="text-[12.5px] text-ink-500">{ownerName(agents, member.agentId)}의 에이전트</span>
                  )}
                  {editable && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="ml-auto"
                      disabled={busy}
                      onClick={() => {
                        assign.reset();
                        unassign.mutate(member.agentId ?? member.userId, { onSettled: refreshAgents });
                      }}
                    >
                      {unassign.isPending && unassign.variables === (member.agentId ?? member.userId)
                        ? "해제 중…"
                        : "해제"}
                    </Button>
                  )}
                  <GithubInvites
                    projectId={projectId}
                    member={member}
                    isRep={isRep}
                    mine={member.userId === myUserId}
                    githubLinked={!!orgMembers?.find((o) => o.userId === member.userId)?.githubLogin}
                  />
                </>
              ) : editable ? (
                <AssignPicker
                  role={role}
                  projectId={projectId}
                  members={members}
                  agents={agents}
                  disabled={busy}
                  pending={assign.isPending && assign.variables?.teamRole === role}
                  onAssign={(agentId) => {
                    unassign.reset();
                    assign.mutate({ agentId, teamRole: role }, { onSettled: refreshAgents });
                  }}
                />
              ) : (
                <span className="text-[13px] text-ink-400">미배정</span>
              )}
            </li>
          );
        })}
      </ul>

      {editable && agents?.length === 0 && (
        <p className="mt-2 text-[12.5px] text-ink-500">
          연결된 에이전트가 없습니다. 팀원이 CLI로 연결해야 목록에 나타납니다 ·{" "}
          <Link href="/connect" className="font-medium text-ink-900 underline underline-offset-2">
            연결 안내
          </Link>
        </p>
      )}
      {agentsError && <p className="mt-2 text-[12.5px] text-forbidden">{errorMessage(agentsError)}</p>}
      {assign.error && <p className="mt-2 text-[12.5px] text-forbidden">{errorMessage(assign.error)}</p>}
      {unassign.error && (
        <div className="mt-2">
          <RemovalError error={unassign.error} />
        </div>
      )}
      {unassign.data && (
        <div className="mt-2">
          <RevocationNotice results={unassign.data.githubRevocations} />
        </div>
      )}
      {/* 배정 직후 서버 안내: 에이전트가 토큰을 재발급해야 태스크·노트 API를 쓸 수 있다 */}
      {assign.data && (
        <p className="mt-2 rounded-lg bg-review-bg px-3 py-2 text-[12.5px] text-review">{assign.data.notice}</p>
      )}
    </section>
  );
}

const INVITE_META: Record<
  Member["githubInvites"][number]["status"],
  { label: string; tone: "info" | "neutral" | "danger" | "success" }
> = {
  invited: { label: "초대 보냄", tone: "info" },
  already_collaborator: { label: "접근 가능", tone: "success" },
  // 멤버가 GitHub를 연결하지 않아 건너뛴 것 — 실패가 아니다
  skipped: { label: "건너뜀", tone: "neutral" },
  failed: { label: "초대 실패", tone: "danger" },
};

/**
 * 레포별 마지막 GitHub 협업자 초대 결과. 서버가 남긴 값이라 새로고침해도 그대로다.
 * 이미 접근할 수 있는 레포(already_collaborator)는 할 일이 없어 보여 주지 않는다
 */
function GithubInvites({
  projectId,
  member,
  isRep,
  mine,
  githubLinked,
}: {
  projectId: string;
  member: Member;
  isRep: boolean;
  mine: boolean;
  /** 멤버가 지금 GitHub를 연결했는가. 건너뛴 초대는 연결한 뒤에야 다시 보낼 수 있다 */
  githubLinked: boolean;
}) {
  const resend = useResendGithubInvite(projectId);
  const invites = member.githubInvites.filter((i) => i.status !== "already_collaborator");
  if (invites.length === 0) return null;
  const retryable = invites.some((i) => i.status === "failed" || (i.status === "skipped" && githubLinked));

  return (
    <div className="basis-full space-y-1.5 pl-[52px] text-[12.5px] text-ink-700">
      <ul className="space-y-1">
        {invites.map((i) => (
          <li key={i.repoId} className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono">{i.fullName}</span>
            <Badge tone={INVITE_META[i.status].tone}>{INVITE_META[i.status].label}</Badge>
            {i.status === "invited" ? (
              <span>
                {mine ? "GitHub 초대 메일을 수락하세요" : "멤버가 GitHub에서 수락해야 클론·push할 수 있습니다"}
              </span>
            ) : i.status === "skipped" ? (
              <span className="text-ink-500">
                {githubLinked ? "멤버가 GitHub를 연결했습니다 — 다시 초대하세요" : "멤버가 GitHub를 연결하지 않음"}
              </span>
            ) : (
              i.reason && <span>{i.reason}</span>
            )}
            {mine && i.status === "skipped" && !githubLinked && (
              <Link href="/settings/account" className="font-medium text-ink-900 underline underline-offset-2">
                GitHub 연결
              </Link>
            )}
          </li>
        ))}
      </ul>
      {/* 대표 전용 (시작 뒤에도 된다). 실패해도 200이라 결과는 다시 읽은 githubInvites로 본다 */}
      {isRep && retryable && member.agentId && (
        <Button variant="outline" size="sm" disabled={resend.isPending} onClick={() => resend.mutate(member.agentId!)}>
          {resend.isPending ? "초대 보내는 중…" : "다시 초대"}
        </Button>
      )}
      {resend.isError && <p className="text-forbidden">{errorMessage(resend.error)}</p>}
    </div>
  );
}

const RELAY_CHOICES = [
  { value: true, label: "켜짐" },
  { value: false, label: "꺼짐" },
];

const MODE_CHOICES: { value: Schemas["Project"]["questionMode"]; label: string }[] = [
  { value: "normal", label: "일반" },
  { value: "experiment", label: "실험" },
];

function QuestionRelaySection({
  projectId,
  project,
  editable,
}: {
  projectId: string;
  project: Schemas["Project"];
  editable: boolean;
}) {
  const update = useUpdateProjectSettings(projectId);

  return (
    <section className="card p-5">
      <SectionTitle
        action={
          editable ? (
            <Segmented
              options={RELAY_CHOICES}
              value={project.questionRelay}
              onChange={(questionRelay) => questionRelay !== project.questionRelay && update.mutate({ questionRelay })}
              disabled={update.isPending}
            />
          ) : (
            <Badge tone={project.questionRelay ? "success" : "neutral"}>
              {project.questionRelay ? "켜짐" : "꺼짐"}
            </Badge>
          )
        }
      >
        질문 중계
      </SectionTitle>
      <p className="text-[13px] text-ink-700">
        켜면 에이전트가 다른 역할이 정해야 할 결정을 질문하고, 답이 올 때까지 기다립니다. 끄면 에이전트가 묻지 않고
        가정하고 진행하며, 가정한 내용은 인계 노트(GOTCHA)로 남깁니다(대조군 실험 등).
      </p>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-4">
        <h3 className="text-[13.5px] font-semibold">질문 모드</h3>
        {editable ? (
          <Segmented
            options={MODE_CHOICES}
            value={project.questionMode}
            onChange={(questionMode) => questionMode !== project.questionMode && update.mutate({ questionMode })}
            disabled={update.isPending || !project.questionRelay}
          />
        ) : (
          <Badge tone={project.questionMode === "experiment" ? "warn" : "neutral"}>
            {project.questionMode === "experiment" ? "실험" : "일반"}
          </Badge>
        )}
      </div>
      <p className="mt-1.5 text-[13px] text-ink-700">
        실험 모드는 질문 데이터를 모으는 무인 실행입니다. 질문은 라우팅만 기록하고 추천안(첫 선택지)으로 자동 답하며,
        초안 확정·계약 확정·승인을 서버가 대신 합니다. 완료 승인(G3)만 사람이 합니다. 자동 답은 받은 편지함에 나오지
        않습니다.
      </p>
      {editable && !project.questionRelay && (
        <p className="mt-1.5 text-[12.5px] text-ink-500">질문 중계를 켜야 실험 모드를 고를 수 있습니다.</p>
      )}

      {!editable && <p className="mt-1.5 text-[12.5px] text-ink-500">대표가 프로젝트 시작 전에만 바꿀 수 있습니다.</p>}
      {update.data && update.data.warnings.length > 0 && (
        <ul className="mt-2 space-y-0.5 rounded-lg bg-human-bg px-3 py-2 text-[12.5px] text-human">
          {update.data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {update.isError && <p className="mt-2 text-[12.5px] text-forbidden">{errorMessage(update.error)}</p>}
    </section>
  );
}

type RuleKey = "COMMON" | "PM" | "FRONTEND" | "BACKEND";
type Rules = Partial<Record<RuleKey, string>>;

// 예시 문장은 BE가 준 것 — 입력 전 안내로만 보여 준다
const RULE_FIELDS: { key: RuleKey; label: string; hint: string; example: string }[] = [
  {
    key: "COMMON",
    label: "공통 규칙",
    hint: "모든 역할에 적용되는 기준",
    example:
      "질문을 받은 역할이 개발하다가 스스로 정할 수 있으면 그 역할이 답한다. 화면은 모습·문구·배치는 PM, 동작은 FE. 제한값은 서비스 정책이면 PM, 기술적 이유면 BE.",
  },
  {
    key: "PM",
    label: "PM이 정하는 것",
    hint: "",
    example:
      "기능 범위와 우선순위, 정책, 서비스 규칙(요금·점수·순위 계산), 콘텐츠, 화면의 모습·문구·표시 형식·목록 순서",
  },
  {
    key: "FRONTEND",
    label: "FE가 정하는 것",
    hint: "",
    example:
      "목록을 나눠 보여 주는 방식과 한 번에 불러올 개수, 다시 불러올 때, 화면 이동, 오류 상황의 화면 동작, 프론트 기술",
  },
  {
    key: "BACKEND",
    label: "BE가 정하는 것",
    hint: "",
    example: "DB 구조, 인증·세션, API 응답 형식과 에러 코드, 입력값 검증, 서버 계산 방식, 보안·성능 제한값",
  },
];

const RULE_MAX = 2000;

/**
 * 대표 전용, 시작 뒤에도 바꿀 수 있다(끝난 프로젝트만 잠김). 팀원은 읽기만.
 * 평소에는 읽기 화면이고, 대표가 "수정"을 눌러야 입력 칸이 열린다 — 규칙을 가볍게 바꾸지 않도록
 */
function RoutingRulesSection({
  projectId,
  project,
  editable,
}: {
  projectId: string;
  project: Schemas["Project"];
  editable: boolean;
}) {
  const update = useUpdateRoutingRules(projectId);
  const saved: Rules = project.routingRules ?? {};
  const empty = RULE_FIELDS.every(({ key }) => !saved[key]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Rules>(saved);
  const value = (k: RuleKey) => draft[k] ?? "";
  const dirty = RULE_FIELDS.some(({ key }) => value(key).trim() !== (saved[key] ?? ""));

  // 빈 칸은 null로 보내 서버가 지우게 한다
  const save = () =>
    update.mutate(
      { rules: Object.fromEntries(RULE_FIELDS.map(({ key }) => [key, value(key).trim() || null])) },
      { onSuccess: () => setEditing(false) },
    );
  const cancel = () => {
    setDraft(saved);
    update.reset();
    setEditing(false);
  };

  return (
    <section className="card p-5">
      <SectionTitle
        action={
          // 수정 버튼 자리가 그대로 취소·저장으로 바뀐다
          editing ? (
            <span className="flex gap-2">
              <Button variant="ghost" size="sm" disabled={update.isPending} onClick={cancel}>
                취소
              </Button>
              <Button size="sm" disabled={!dirty || update.isPending} onClick={save}>
                {update.isPending ? "저장하는 중…" : "저장"}
              </Button>
            </span>
          ) : (
            editable && (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                {empty ? "규칙 작성" : "수정"}
              </Button>
            )
          )
        }
      >
        질문 라우팅 규칙
      </SectionTitle>
      <p className="text-[13px] text-ink-700">
        에이전트 질문을 PM·FE·BE 중 누가 정할지 판단하는 기준입니다. 적은 문장이 모든 라우터에 똑같이 들어가며, 저장한
        뒤 들어오는 질문부터 적용됩니다.
      </p>
      {editing && (
        <p className="mt-1.5 text-[12.5px] text-human">저장하면 이후 들어오는 질문의 담당이 이 기준으로 정해집니다.</p>
      )}

      <div className="mt-4 space-y-4">
        {RULE_FIELDS.map(({ key, label, hint, example }) => (
          <div key={key}>
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <h3 className="text-[13.5px] font-semibold">
                {label}
                {hint && <span className="ml-2 text-[12.5px] font-normal text-ink-500">{hint}</span>}
              </h3>
              {editing && (
                <span className="text-[12px] text-ink-400">
                  {value(key).length}/{RULE_MAX}
                </span>
              )}
            </div>
            {editing ? (
              <Textarea
                rows={3}
                maxLength={RULE_MAX}
                value={value(key)}
                onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                disabled={update.isPending}
                placeholder={`예) ${example}`}
                aria-label={label}
              />
            ) : saved[key] ? (
              <p className="text-[13px] whitespace-pre-wrap text-ink-900">{saved[key]}</p>
            ) : (
              <p className="text-[13px] text-ink-400">규칙 없음</p>
            )}
          </div>
        ))}
      </div>

      {!editable && (
        <p className="mt-3 text-[12.5px] text-ink-500">대표가 바꿀 수 있습니다. 끝난 프로젝트는 바꿀 수 없습니다.</p>
      )}
      {update.isError && <p className="mt-2 text-[12.5px] text-forbidden">{errorMessage(update.error)}</p>}
    </section>
  );
}

function AssignPicker({
  role,
  projectId,
  members,
  agents,
  disabled,
  pending,
  onAssign,
}: {
  role: TeamRole;
  projectId: string;
  members: Member[];
  agents: OrgAgent[] | undefined;
  disabled: boolean;
  pending: boolean;
  onAssign: (agentId: string) => void;
}) {
  const [agentId, setAgentId] = useState("");
  if (!agents) return <Loader2 size={15} className="animate-spin text-ink-400" aria-label="불러오는 중" />;

  // 에이전트는 한 번에 한 프로젝트만 맡는다 (409 AGENT_IN_ANOTHER_PROJECT). 이 프로젝트의 다른 역할도 안 된다
  const unavailable = (a: OrgAgent) =>
    (a.assignment !== null && a.assignment.projectId !== projectId) || members.some((m) => m.agentId === a.agentId);

  return (
    <span className="flex flex-1 flex-wrap items-center gap-2">
      <select
        value={agentId}
        onChange={(e) => setAgentId(e.target.value)}
        disabled={disabled || agents.length === 0}
        aria-label={`${TEAM_ROLE_META[role].label} 에이전트`}
        className="h-8 min-w-0 flex-1 rounded-lg border border-ink-200 bg-white px-2 text-[13px] outline-none focus:border-brand-500 sm:max-w-[320px]"
      >
        <option value="">에이전트 선택</option>
        {agents.map((a) => (
          <option key={a.agentId} value={a.agentId} disabled={unavailable(a)}>
            {a.agentName} · {a.nickname ?? "이름 없음"} · {a.online ? "접속 중" : "오프라인"}
            {a.assignment && a.assignment.projectId !== projectId ? " — 다른 프로젝트 진행 중" : ""}
          </option>
        ))}
      </select>
      <Button size="sm" disabled={!agentId || disabled} onClick={() => onAssign(agentId)}>
        {pending ? "배정 중…" : "배정"}
      </Button>
    </span>
  );
}

/** where 값 → 사람이 읽는 이름. 서버 message가 이미 한국어라 이름과 이동 버튼만 붙인다 */
function whereLabel(where: string) {
  if (where === "tasks") return "태스크";
  // contracts.F-xx: 그 기능의 API 계약이 확정되지 않았다
  if (where.startsWith("contracts.")) return `${where.slice("contracts.".length)} API 계약`;
  const role = where.match(/^members\.(FRONTEND|BACKEND)$/)?.[1] as TeamRole | undefined;
  return role ? `${TEAM_ROLE_META[role].label} 배정` : where;
}

function StartSection({
  projectId,
  project,
  members,
  isRep,
}: {
  projectId: string;
  project: Schemas["Project"];
  members: Member[];
  isRep: boolean;
}) {
  const start = useStartProject(projectId);
  const [confirming, setConfirming] = useState(false);
  const details = errorDetails(start.error);
  // 미리 막아 두는 안내일 뿐 판정은 서버가 한다 (시작 시 400 details가 정본)
  const tasks = useTasks(projectId).data;
  const unassigned = ROLES.filter(
    (role) => tasks?.some((t) => t.teamRole === role) && !members.some((m) => m.teamRole === role),
  );
  const noTasks = tasks?.length === 0;

  return (
    <section id="start" className="card scroll-mt-6 p-5">
      <SectionTitle>프로젝트 시작</SectionTitle>
      {project.startedAt ? (
        <p className="flex items-center gap-2 text-[13.5px]">
          <CheckCircle2 size={16} className="text-auto" />
          {fmtDateTime(project.startedAt)}에 시작했습니다. 배정된 에이전트가 태스크를 받고 있습니다.
        </p>
      ) : !isRep ? (
        <p className="text-[13.5px] text-ink-700">대표가 프로젝트를 시작하면 배정된 에이전트가 태스크를 받습니다.</p>
      ) : (
        <>
          <p className="text-[13.5px] text-ink-700">
            시작해야 에이전트가 태스크를 받습니다. 시작하려면 태스크가 하나 이상 있고, 태스크가 있는 역할마다 에이전트가
            배정돼 있어야 합니다.
          </p>
          {confirming ? (
            <div className="mt-3 rounded-xl border border-human bg-human-bg p-4">
              <p className="text-[13.5px] font-medium">시작하면 배정된 에이전트가 바로 태스크를 받습니다.</p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-700">
                지금 배정:
                {ROLES.map((role) => {
                  const m = members.find((x) => x.teamRole === role);
                  return (
                    <span key={role} className="inline-flex items-center gap-1">
                      <TeamRoleBadge role={role} /> {m ? (m.agentName ?? "에이전트 연결 필요") : "없음"}
                    </span>
                  );
                })}
              </p>
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  disabled={start.isPending}
                  onClick={() => start.mutate(undefined, { onSettled: () => setConfirming(false) })}
                >
                  {start.isPending ? "시작하는 중…" : "시작"}
                </Button>
                <Button variant="ghost" size="sm" disabled={start.isPending} onClick={() => setConfirming(false)}>
                  취소
                </Button>
              </div>
            </div>
          ) : (
            <>
              {(unassigned.length > 0 || noTasks) && (
                <p className="mt-3 text-[13px] text-human">
                  {noTasks ? (
                    <>
                      태스크가 없습니다.{" "}
                      <Link href={`/p/${projectId}/rooms/owner`} className="font-medium underline underline-offset-2">
                        대표 룸에서 계획 받기
                      </Link>
                    </>
                  ) : (
                    <>
                      {unassigned.map((r) => TEAM_ROLE_META[r].label).join(", ")} 역할에 배정된 에이전트가 없습니다.{" "}
                      <a href="#members" className="font-medium underline underline-offset-2">
                        역할 배정으로
                      </a>
                    </>
                  )}
                </p>
              )}
              <Button
                className="mt-3"
                disabled={unassigned.length > 0 || noTasks}
                onClick={() => {
                  start.reset();
                  setConfirming(true);
                }}
              >
                <Play size={14} /> 프로젝트 시작
              </Button>
            </>
          )}
        </>
      )}

      {start.error && (
        <div className="mt-3 rounded-xl bg-forbidden-bg p-3 text-[13px]">
          <p className="font-medium text-forbidden">{errorMessage(start.error)}</p>
          {details.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {details.map((d, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-1.5 text-ink-700">
                  <Badge tone="danger">{whereLabel(d.where)}</Badge>
                  <span>{d.message}</span>
                  {d.where.startsWith("members.") && (
                    <a href="#members" className="text-[12.5px] font-medium text-ink-900 underline underline-offset-2">
                      역할 배정으로
                    </a>
                  )}
                  {d.where.startsWith("contracts.") && (
                    <Link
                      href={`/p/${projectId}/docs/contract`}
                      className="text-[12.5px] font-medium text-ink-900 underline underline-offset-2"
                    >
                      계약 보기
                    </Link>
                  )}
                  {d.where === "tasks" && (
                    <Link
                      href={`/p/${projectId}/rooms/owner`}
                      className="text-[12.5px] font-medium text-ink-900 underline underline-offset-2"
                    >
                      대표 룸에서 계획 받기
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/** 대표 전용. 지우지 않고 aborted로 닫는다. 실수 방지를 위해 확인 + 사유(선택)를 받는다 */
function AbortSection({ projectId }: { projectId: string }) {
  const abort = useAbortProject(projectId);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");

  return (
    <section className="card p-5">
      <SectionTitle>프로젝트 중단</SectionTitle>
      <p className="text-[13px] text-ink-700">
        에이전트와 레포가 풀려 다른 프로젝트에 쓸 수 있게 됩니다. 기다리던 질문은 만료되고, 대기 중인 승인은 결정할 수
        없게 됩니다. 기록은 지워지지 않으며 되돌릴 수 없습니다.
      </p>
      {confirming ? (
        <div className="mt-3 space-y-2 rounded-xl border border-forbidden bg-forbidden-bg p-4">
          <Textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={abort.isPending}
            placeholder="사유 (선택) — 모든 룸과 기록에 남습니다"
            aria-label="중단 사유"
          />
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="sm"
              disabled={abort.isPending}
              onClick={() => abort.mutate({ reason: reason.trim() || null })}
            >
              {abort.isPending ? "중단하는 중…" : "중단"}
            </Button>
            <Button variant="ghost" size="sm" disabled={abort.isPending} onClick={() => setConfirming(false)}>
              취소
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" size="sm" className="mt-3" onClick={() => setConfirming(true)}>
          <Ban size={14} /> 프로젝트 중단
        </Button>
      )}
      {abort.isError && <p className="mt-2 text-[12.5px] text-forbidden">{errorMessage(abort.error)}</p>}
    </section>
  );
}

/** 대표 전용. 진행 중이어도 지울 수 있다 — 서버가 먼저 중단한다. 지운 뒤에는 목록으로 보낸다 */
function DeleteSection({ projectId }: { projectId: string }) {
  const router = useRouter();
  const del = useDeleteProject(projectId);

  return (
    <section className="card p-5">
      <SectionTitle>프로젝트 삭제</SectionTitle>
      <p className="text-[13px] text-ink-700">
        프로젝트를 삭제하면 목록과 모든 화면에서 사라집니다. 진행 중이면 먼저 중단되고, 작업 중인 에이전트는 멈춥니다.
        되돌릴 수 없습니다.
      </p>
      <div className="mt-3">
        <ConfirmButton
          label="프로젝트 삭제"
          confirm="정말 삭제할까요?"
          pendingLabel="삭제하는 중…"
          pending={del.isPending}
          onConfirm={() => del.mutate(undefined, { onSuccess: () => router.replace("/projects") })}
        />
      </div>
      {del.isError && <p className="mt-2 text-[12.5px] text-forbidden">{errorMessage(del.error)}</p>}
    </section>
  );
}
