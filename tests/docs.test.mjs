import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sectionBody } from '../skills/guppy-stack/scripts/lib/gates.mjs';

const read = (file) => fs.readFileSync(new URL(`../skills/guppy-stack/${file}`, import.meta.url), 'utf8');

test('the investigator separates details that were off from the prediction that decides', () => {
  const role = read('roles/investigator.md');
  assert.match(sectionBody(role, '보고 형식'), /^## 어긋난 세부$/m);
  const verdicts = sectionBody(role, '판정');
  assert.match(verdicts, /`adopted`.*가르는 예측/);
  assert.match(verdicts, /`rejected`.*가르는 예측/);
  assert.match(verdicts, /어긋난 세부/);
  assert.match(role, /가설을 살리려고 예측을 바꾸지 않는다/);
});

test('an investigation that measures or compares sets its criteria first and answers in one table', () => {
  const { 1: question, 2: items, 4: conclusion } = read('playbooks/investigate.md').split(/^### \d\. .*$/m);
  assert.match(question, /척도[\s\S]*누가 정했는지[\s\S]*`--done`/);
  assert.match(items, /재는 항목마다[\s\S]*`--predict`/);
  assert.match(conclusion, /같은 기준으로 견준 표/);
});

test('the verifier is told every verdict the script reads', () => {
  for (const verdict of ['PASS', 'FAIL', 'BLOCKED']) assert.match(read('roles/verifier.md'), new RegExp(`\`VERDICT: ${verdict}\``));
});

test('the skill says what to do when hc wait returns early and when the folder is not trusted', () => {
  const skill = read('SKILL.md');
  assert.match(sectionBody(skill, '하위 에이전트 다루기'), /`message` 나 `timeout`[\s\S]*`turn: 0`/);
  assert.match(sectionBody(skill, '시작'), /`trusted`가 `false`/);
});

test('the verification playbook rejects on the same ground as the investigator', () => {
  assert.match(read('playbooks/verify.md'), /`rejected`: .*주장을 가르는 예측/);
});

test('what differs between users is named by its setting, not by one user\'s tools', () => {
  const dir = new URL('../skills/guppy-stack/', import.meta.url);
  const docs = ['SKILL.md', ...['roles', 'playbooks'].flatMap((folder) => fs.readdirSync(new URL(`${folder}/`, dir)).map((name) => `${folder}/${name}`))];
  for (const file of docs) {
    const text = read(file).replaceAll('(예전 실행에서는 `## BrainClone`)', '');
    assert.doesNotMatch(text, /BrainClone|ego lite|ego-browser/, file);
  }
  assert.match(sectionBody(read('SKILL.md'), '시작'), /`knowledgeBase`[\s\S]*`screenCheck`[\s\S]*Herdr 가 없다고 거절하면/);
  assert.match(read('roles/common.md'), /첫 메시지의 "화면 확인 도구"/);
});
