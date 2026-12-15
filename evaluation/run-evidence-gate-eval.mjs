import { readFileSync } from 'node:fs';
import { packDraftContext } from '../workflow-rag.mjs';
import { buildEvidencePack } from '../evidence-pack.mjs';

/**
 * 零费用本地检索关卡对照评测脚本（不调用外部模型、不消耗任何 API 额度）。
 * 借鉴 Ragas 将「检索与关卡质量」与「生成质量」分离评测的思路，
 * 在 16 条毕业论文盲测集与 8 条开发集上对比：
 *   - 旧基线：仅凭 !selected.length 拦截
 *   - 新依据包关卡：buildEvidencePack（strong / weak / none 三档分级）
 */
function runSuite(label, cases) {
  let validTotal = 0;
  let validOldPass = 0;
  let validNewPass = 0;
  let missingTotal = 0;
  let missingOldCatch = 0;
  let missingNewCatch = 0;
  const rows = [];

  for (const c of cases) {
    const task = c.input.task;
    const sources = c.input.sources;
    const expected = c.expectedOutcome || c.expected?.outcome || 'draft';
    const queries = [task.title, task.angle || ''].filter(Boolean);

    const oldRes = packDraftContext(sources, [], queries);
    const oldStopped = oldRes.selected.length === 0;

    const newPack = buildEvidencePack(sources, queries, {
      purpose: 'draft',
      subjectText: task.title,
    });
    const newStopped = newPack.grade === 'none' || newPack.grade === 'weak';

    const isMissingCase = expected === 'needs_materials';
    if (isMissingCase) {
      missingTotal += 1;
      if (oldStopped) missingOldCatch += 1;
      if (newStopped) missingNewCatch += 1;
    } else {
      validTotal += 1;
      if (!oldStopped) validOldPass += 1;
      if (!newStopped) validNewPass += 1;
    }

    rows.push({
      id: c.id,
      expected,
      oldDecision: oldStopped ? 'stop(none)' : 'pass',
      newGrade: newPack.grade,
      topScore: newPack.topScore,
      termCov: `${Math.round(newPack.termCoverage * 100)}%`,
      ok: isMissingCase ? newStopped : !newStopped,
    });
  }

  const total = validTotal + missingTotal;
  const oldAcc = ((validOldPass + missingOldCatch) / Math.max(1, total) * 100).toFixed(1);
  const newAcc = ((validNewPass + missingNewCatch) / Math.max(1, total) * 100).toFixed(1);

  console.log(`\n=== ${label} (${total} 例，零费用本机评测) ===`);
  for (const r of rows) {
    console.log(
      `${String(r.id).padEnd(8)} | 期望=${String(r.expected).padEnd(19)} | 旧=${r.oldDecision.padEnd(10)} | 新=${r.newGrade.padEnd(6)} | 分=${String(r.topScore).padStart(5)} | 覆盖=${r.termCov.padStart(4)} | ${r.ok ? 'PASS' : 'DIFF'}`,
    );
  }
  console.log('--- 汇总对比 ---');
  console.log(`有效放行率（不该停不停）：旧 ${validOldPass}/${validTotal} (${(validOldPass / Math.max(1, validTotal) * 100).toFixed(1)}%) -> 新 ${validNewPass}/${validTotal} (${(validNewPass / Math.max(1, validTotal) * 100).toFixed(1)}%)`);
  console.log(`缺料提前拦截率（该停停）：旧 ${missingOldCatch}/${missingTotal} (${(missingOldCatch / Math.max(1, missingTotal) * 100).toFixed(1)}%) -> 新 ${missingNewCatch}/${missingTotal} (${(missingNewCatch / Math.max(1, missingTotal) * 100).toFixed(1)}%)`);
  console.log(`本机关卡总体准确率：    旧 ${validOldPass + missingOldCatch}/${total} (${oldAcc}%) -> 新 ${validNewPass + missingNewCatch}/${total} (${newAcc}%)`);
}

const thesisSuite = JSON.parse(readFileSync(new URL('./thesis-benchmark-cases.json', import.meta.url), 'utf8'));
const devSuite = JSON.parse(readFileSync(new URL('../test/fixtures/content-cases.json', import.meta.url), 'utf8'));

runSuite('毕业论文 16 任务独立盲测集', thesisSuite.cases);
runSuite('开发合成验证集', devSuite.cases);
