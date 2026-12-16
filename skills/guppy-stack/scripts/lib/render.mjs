import { SUMMARY, playbookOf, stageLabel, stageOfType, stageSpec } from './playbooks.mjs';
import { changedFiles, sectionBody } from './gates.mjs';
import { escapeHtml as e, renderMarkdown, splitSections } from './md.mjs';
import { verdictOf } from './rundoc.mjs';

const REFRESH_SECONDS = 5;

const STATUS_TEXT = { running: '진행 중', paused: '사람 대기 중', completed: '완료', halted: '중단' };
const HYPOTHESIS_TEXT = { open: '미확인', adopted: '채택', rejected: '기각', inconclusive: '판단 불가' };
const ROLE_TEXT = { investigator: '조사', fixer: '수정', verifier: '검증' };

const pad = (n) => String(n).padStart(2, '0');
const clock = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const dateTime = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clock(ms)}`;
};
export function duration(ms) {
  if (ms > 0 && ms < 1000) return '1초 미만';
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}시간 ${m}분`;
  if (m > 0) return `${m}분 ${s}초`;
  return `${s}초`;
}

/** One folded part of the page. Everything below the top card is one of these. */
const zone = (id, title, body, note = '') => ({ id, title, body, note });
const renderZone = ({ id, title, body, note }, openId) =>
  `<details class="zone" id="${id}"${id === openId ? ' open' : ''}><summary>${e(title)}${note ? ` <span class="note">${e(note)}</span>` : ''}</summary>${body}</details>`;
const empty = (text) => `<p class="empty">${e(text)}</p>`;
const list = (items) => (items.length ? `<ul>${items.map((item) => `<li>${e(item)}</li>`).join('')}</ul>` : empty('없음'));
const badge = (kind, text) => `<span class="badge ${kind}">${e(text)}</span>`;

const isLive = (state) => state.status === 'running' || state.status === 'paused';

function stepper(state) {
  const items = playbookOf(state).stages.map(({ key, label }, index) => {
    const status = state.stages[key]?.status ?? 'pending';
    const mark = status === 'done' ? '✓' : String(index + 1);
    return `<li class="${status}"><span class="dot">${mark}</span><span class="name">${e(label)}</span></li>`;
  });
  return `<ol class="stepper">${items.join('')}</ol>`;
}

function header(state, doc, nowMs) {
  const endMs = isLive(state) ? nowMs : state.updatedMs;
  const reason = state.statusReason ? `<p class="reason">${e(state.statusReason)}</p>` : '';
  const stage = state.status === 'completed' ? '끝' : stageLabel(state, state.stage);
  const verdict = verdictOf(state, doc);
  const summary = sectionBody(doc, SUMMARY);
  return `<header>
  <div class="top">${badge(state.status, STATUS_TEXT[state.status] ?? state.status)}${badge('playbook', playbookOf(state).label)}${verdict ? badge(verdict === 'PASS' ? 'ok' : 'bad', verdict) : ''}<span class="meta">${e(state.id)}</span></div>
  <h1>${e(state.goal)}</h1>
  ${reason}
  ${summary ? `<div class="md summary">${renderMarkdown(summary)}</div>` : empty(`아직 요약이 없습니다. 지금 단계: ${stage}`)}
  <dl class="facts">
    <div><dt>현재 단계</dt><dd>${e(stage)}</dd></div>
    <div><dt>경과</dt><dd>${e(duration(endMs - state.createdMs))}</dd></div>
    <div><dt>확인 시도</dt><dd>${state.attempts.length}회</dd></div>
    <div><dt>사람 개입</dt><dd>${state.humanInterventions}회</dd></div>
  </dl>
  ${stepper(state)}
</header>`;
}

function goalZone(state) {
  const { brief, checks, red } = state;
  const folder = `<h3>작업 폴더</h3><p><code>${e(state.cwd)}</code></p>`;
  if (!brief.symptom && !brief.repro) return zone('goal', '목표와 검사', `${folder}${stageOfType(state, 'brief') ? empty('아직 정리되지 않았습니다.') : ''}`);
  const isFix = playbookOf(state).key === 'fix';
  const repro = brief.repro ? `<h3>${isFix ? '재현 방법' : '확인 방법'}</h3><p>${e(brief.repro)}${brief.manualRepro ? ' <span class="note">(수동 재현)</span>' : ''}</p>` : '';
  const checkRows = checks
    .map((check) => {
      const before = red?.results.find((result) => result.name === check.name);
      const beforeText = before ? (before.code === 0 ? '통과' : `실패 (exit ${before.code})`) : '—';
      return `<tr><td>${e(check.name)}</td><td>${e(check.kind === 'repro' ? '재현' : '정적')}</td><td><code>${e(check.cmd)}</code></td><td>${e(beforeText)}</td></tr>`;
    })
    .join('');
  const checkTable = checks.length
    ? `<h3>검사</h3><table><thead><tr><th>이름</th><th>종류</th><th>명령</th><th>변경 전 결과</th></tr></thead><tbody>${checkRows}</tbody></table>`
    : '';
  return zone(
    'goal',
    '목표와 검사',
    `${folder}<h3>${isFix ? '증상' : '할 일'}</h3><p>${e(brief.symptom)}</p>
${repro}
<h3>건드려도 되는 범위</h3>${list(brief.scope)}
<h3>완료 기준</h3>${list(brief.done)}
${checkTable}${red?.skipped ? `<p class="warn">수정 전 실패 확인을 건너뜀: ${e(red.skipped)}</p>` : ''}`,
  );
}

function hypothesesZone(state) {
  if (state.hypotheses.length === 0) return zone('hypotheses', '가설', empty('아직 가설이 없습니다.'));
  const rows = state.hypotheses
    .map(
      (h) => `<tr class="h-${h.status}">
  <td class="id">${e(h.id)}</td><td>${e(h.claim)}</td><td>${e(h.predict)}</td><td>${e(h.check)}</td>
  <td>${badge(`h-${h.status}`, HYPOTHESIS_TEXT[h.status] ?? h.status)}</td><td>${renderMarkdown(h.evidence || '')}</td></tr>`,
    )
    .join('');
  return zone(
    'hypotheses',
    '가설',
    `<div class="scroll"><table class="hyp"><thead><tr><th></th><th>가설</th><th>맞다면 보일 것</th><th>확인 방법</th><th>결과</th><th>증거</th></tr></thead><tbody>${rows}</tbody></table></div>`,
  );
}

const CHANGES_HEADING = '바꾼 것';

function changedList(state, git) {
  if (!git.git) return '<p class="warn">git 저장소가 아니라 바뀐 파일과 범위를 검사하지 못했습니다.</p>';
  return `<h3>바뀐 파일</h3>${list(changedFiles(git, Boolean(playbookOf(state).allowCommit)))}`;
}

/** Every section of the run's document except the summary, which the top card shows. */
function docZones(state, doc, git) {
  return splitSections(doc)
    .sections.filter(({ heading }) => heading !== SUMMARY)
    .map(({ heading, body }, index) => {
      if (!body) return zone(`doc-${index + 1}`, heading, empty('아직 쓰지 않았습니다.'), '비어 있음');
      return zone(`doc-${index + 1}`, heading, `<div class="md">${renderMarkdown(body)}</div>${heading === CHANGES_HEADING ? changedList(state, git) : ''}`);
    });
}

/** While the run is going, the one part the current stage is working on. */
function openZoneId(state, doc, zones) {
  if (!isLive(state)) return '';
  const { type, headings = [] } = stageSpec(state, state.stage)?.gate ?? {};
  const fixed = { brief: 'goal', hypotheses: 'hypotheses', judged: 'hypotheses', verify: 'verify' }[type];
  if (fixed) return fixed;
  const current = headings.find((heading) => !sectionBody(doc, heading)) ?? headings[0];
  return zones.find(({ title, id }) => title === current && id.startsWith('doc-'))?.id ?? '';
}

function attemptBlock(attempt) {
  const rows = attempt.checks
    .map((check) => {
      const ok = check.code === 0;
      return `<tr><td>${e(check.name)}</td><td>${badge(ok ? 'ok' : 'bad', ok ? '통과' : `실패 (exit ${check.code})`)}</td><td>${e(duration(check.ms))}</td></tr>`;
    })
    .join('');
  // Output sits below the table: a wide <pre> inside a cell would stretch the table past the card.
  const outputs = attempt.checks
    .filter((check) => check.tail)
    .map((check) => `<details${check.code === 0 ? '' : ' open'}><summary>${e(check.name)} 출력</summary><pre><code>${e(check.tail)}</code></pre></details>`)
    .join('');
  const table = attempt.checks.length ? `<table class="narrow"><thead><tr><th>검사</th><th>결과</th><th>걸린 시간</th></tr></thead><tbody>${rows}</tbody></table>` : '';
  const failures = attempt.failures?.length ? list(attempt.failures) : '';
  return `<div class="attempt"><h3>${attempt.n}차 시도 ${badge(attempt.result === 'pass' ? 'ok' : 'bad', attempt.result === 'pass' ? '통과' : '실패')} <span class="note">${e(clock(attempt.ms))}</span></h3>${failures}${table}${outputs}</div>`;
}

function verifyZone(state, files) {
  const attempts = state.attempts.map(attemptBlock).join('');
  const report = files.verify.trim() ? `<h3>verifier 보고</h3><div class="md">${renderMarkdown(files.verify)}</div>` : '';
  const notRun = state.checks.length === 0 ? '<p class="warn">명령으로 돌린 검사가 없습니다. 증거 파일로만 판정합니다.</p>' : '';
  const body = attempts || report ? `${attempts}${report}${notRun}` : empty('아직 확인하지 않았습니다.');
  return zone('verify', stageSpec(state, 'verify')?.label ?? '확인', body);
}

function evidenceZone(files) {
  if (files.evidence.length === 0) return null;
  const items = files.evidence
    .map((name) => {
      const href = `evidence/${encodeURIComponent(name)}`;
      const image = /\.(png|jpe?g|gif|webp)$/i.test(name);
      return image
        ? `<figure><a href="${href}"><img src="${href}" alt="${e(name)}" loading="lazy"></a><figcaption>${e(name)}</figcaption></figure>`
        : `<p><a href="${href}">${e(name)}</a></p>`;
    })
    .join('');
  return zone('evidence', '증거', `<div class="evidence">${items}</div>`, `${files.evidence.length}개`);
}

function childrenZone(state, terminals) {
  if (state.children.length === 0) return null;
  const byAddress = new Map(terminals.map((terminal) => [terminal.address, terminal]));
  const rows = state.children
    .map((child) => {
      const live = byAddress.get(child.address);
      const status = live ? (live.state === 'finished' ? '끝' : (live.status ?? live.state ?? '?')) : '끝 (목록에서 지워짐)';
      const report = child.report ? `<a href="reports/${encodeURIComponent(child.report)}">${e(child.report)}</a>` : '';
      return `<tr><td>${e(child.name)}</td><td>${e(ROLE_TEXT[child.role] ?? child.role)}</td><td>${e(child.address ?? '')}</td><td>${e(status)}</td><td>${e(child.task)}</td><td>${report}</td></tr>`;
    })
    .join('');
  return zone(
    'children',
    '하위 에이전트',
    `<div class="scroll"><table><thead><tr><th>이름</th><th>역할</th><th>터미널</th><th>상태</th><th>맡은 일</th><th>보고</th></tr></thead><tbody>${rows}</tbody></table></div>`,
    `${state.children.length}개`,
  );
}

function logZone(state, nowMs) {
  const rows = state.log.map((entry) => `<li><time>${e(clock(entry.ms))}</time> ${e(entry.text)}</li>`).join('');
  return zone('log', '기록', `<ol class="log">${rows}</ol>`, `갱신 ${dateTime(nowMs)}`);
}

const CSS = `
:root{color-scheme:light dark;--bg:#fafaf8;--card:#fff;--ink:#1c1c1a;--mute:#6b6b66;--line:#e4e3dd;--accent:#2f5d8a;--ok:#2e7d4f;--bad:#b3402f;--warn:#8a6100;--soft:#f1f0ea}
@media (prefers-color-scheme:dark){:root{--bg:#17171a;--card:#1f1f23;--ink:#ecebe6;--mute:#9a9992;--line:#33333a;--accent:#8ab4e0;--ok:#6fc08f;--bad:#e58a78;--warn:#d9b45a;--soft:#26262b}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.65 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Noto Sans KR",sans-serif}
main{max-width:1040px;margin:0 auto;padding:28px 20px 80px}
header,.zone{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:20px 22px;margin-bottom:16px}
h1{font-size:22px;line-height:1.4;margin:10px 0 4px}
h3{font-size:14px;margin:18px 0 6px;color:var(--mute);font-weight:600}
h4,h5,h6{font-size:14px;margin:14px 0 4px}
p{margin:6px 0}ul,ol{margin:6px 0;padding-left:22px}
a{color:var(--accent)}
code{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--soft);padding:1px 5px;border-radius:4px}
pre{background:var(--soft);padding:12px 14px;border-radius:8px;overflow-x:auto;margin:8px 0}pre code{background:none;padding:0}
.top{display:flex;gap:10px;align-items:center}.meta,.note{color:var(--mute);font-size:13px;font-weight:400}
.reason{color:var(--bad)}.warn{color:var(--warn)}.empty{color:var(--mute)}
.badge{display:inline-block;font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;border:1px solid currentColor;white-space:nowrap}
.badge.running,.badge.playbook{color:var(--accent)}.badge.paused{color:var(--warn)}.badge.completed,.badge.ok,.badge.h-adopted{color:var(--ok)}
.badge.halted,.badge.bad{color:var(--bad)}.badge.h-rejected,.badge.h-open,.badge.h-inconclusive{color:var(--mute)}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px 18px;margin:14px 0 4px}
.facts dt{font-size:12px;color:var(--mute)}.facts dd{margin:0;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.stepper{list-style:none;display:flex;flex-wrap:wrap;gap:6px 4px;padding:0;margin:18px 0 0}
.stepper li{display:flex;align-items:center;gap:6px;padding:4px 10px 4px 4px;border-radius:999px;border:1px solid var(--line);color:var(--mute);font-size:13px}
.stepper .dot{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--soft);font-size:12px;font-weight:600}
.stepper li.done{color:var(--ink)}.stepper li.done .dot{background:var(--ok);color:#fff}
.stepper li.active{color:var(--ink);border-color:var(--accent)}.stepper li.active .dot{background:var(--accent);color:#fff}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line)}
th{font-size:12px;color:var(--mute);font-weight:600;white-space:nowrap}td.id{font-weight:600;white-space:nowrap}
tr.h-rejected td{color:var(--mute)}.scroll{overflow-x:auto}.hyp{min-width:760px}table.narrow{width:auto;min-width:320px}
.attempt{border-top:1px solid var(--line);padding-top:4px;margin-top:10px}.attempt:first-child{border-top:0;margin-top:0}
.summary{font-size:16px;margin:12px 0}
.zone{padding:0 22px;margin-bottom:8px}.zone[open]{padding-bottom:18px}.zone>summary{cursor:pointer;padding:12px 0;font-size:15px;font-weight:600}
.zone details{margin-top:8px}.zone details summary{cursor:pointer;color:var(--mute);font-size:13px}
.evidence{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
figure{margin:0}figure img{width:100%;border:1px solid var(--line);border-radius:8px}figcaption{font-size:12px;color:var(--mute);overflow-wrap:anywhere}
.log{list-style:none;padding:0;font-size:14px}.log time{color:var(--mute);font-variant-numeric:tabular-nums;margin-right:8px}
`;

/**
 * The page a person reads: the summary on top, everything else folded.
 * @param state   the run state
 * @param files   { doc: the run's document, verify: the verifier's report, evidence: string[] }
 * @param extra   { terminals: hc terminals, git: gitFacts, nowMs }
 */
export function renderReport(state, files, { terminals = [], git = { git: false, changed: [] }, nowMs = Date.now() } = {}) {
  const refresh = isLive(state) ? `<meta http-equiv="refresh" content="${REFRESH_SECONDS}">` : '';
  const zones = [
    goalZone(state),
    stageOfType(state, 'hypotheses') ? hypothesesZone(state) : null,
    ...docZones(state, files.doc, git),
    stageOfType(state, 'verify') ? verifyZone(state, files) : null,
    evidenceZone(files),
    childrenZone(state, terminals),
    logZone(state, nowMs),
  ].filter(Boolean);
  const openId = openZoneId(state, files.doc, zones);
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${refresh}
<title>${e(STATUS_TEXT[state.status] ?? state.status)} · ${e(state.goal)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
${header(state, files.doc, nowMs)}
${zones.map((item) => renderZone(item, openId)).join('\n')}
</main>
</body>
</html>
`;
}
