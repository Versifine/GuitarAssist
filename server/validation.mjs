import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
export const SCHEMAS_DIR = path.join(ROOT_DIR, 'schemas');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

const profileSchema = loadJson(path.join(SCHEMAS_DIR, 'profile.schema.json'));
const planSchema = loadJson(path.join(SCHEMAS_DIR, 'plan.schema.json'));
const logsSchema = loadJson(path.join(SCHEMAS_DIR, 'logs.schema.json'));
const bundleSchema = loadJson(path.join(SCHEMAS_DIR, 'bundle.schema.json'));

ajv.addSchema(profileSchema);
ajv.addSchema(planSchema);
ajv.addSchema(logsSchema);
ajv.addSchema(bundleSchema);

const validateProfileFn = ajv.getSchema(profileSchema.$id);
const validatePlanFn = ajv.getSchema(planSchema.$id);
const validateLogsFn = ajv.getSchema(logsSchema.$id);
const validateBundleFn = ajv.getSchema(bundleSchema.$id);

function formatAjvErrors(errors = []) {
  return errors.map((e) => {
    const loc = e.instancePath || '/';
    return `${loc}: ${e.message}${e.params ? ` (${JSON.stringify(e.params)})` : ''}`;
  });
}

export function validateProfile(data) {
  const ok = validateProfileFn(data);
  if (!ok) {
    return { valid: false, errors: formatAjvErrors(validateProfileFn.errors) };
  }
  return { valid: true, errors: [] };
}

export function validatePlan(data) {
  const ok = validatePlanFn(data);
  const errors = ok ? [] : formatAjvErrors(validatePlanFn.errors);
  if (!ok) return { valid: false, errors };

  // Semantic checks beyond JSON Schema
  const exerciseIds = new Set();
  for (let i = 0; i < data.exercises.length; i++) {
    const ex = data.exercises[i];
    if (exerciseIds.has(ex.id)) {
      errors.push(`/exercises/${i}/id: duplicate exercise id "${ex.id}"`);
    }
    exerciseIds.add(ex.id);

    if (ex.bpm) {
      if (ex.bpm.min > ex.bpm.max) {
        errors.push(`/exercises/${i}/bpm: min (${ex.bpm.min}) > max (${ex.bpm.max})`);
      }
      if (ex.bpm.default < ex.bpm.min || ex.bpm.default > ex.bpm.max) {
        errors.push(`/exercises/${i}/bpm: default (${ex.bpm.default}) outside [min, max]`);
      }
    }

    if (ex.fretShift) {
      const { minOffset, maxOffset, defaultOffset } = ex.fretShift;
      if (minOffset > maxOffset) {
        errors.push(`/exercises/${i}/fretShift: minOffset (${minOffset}) > maxOffset (${maxOffset})`);
      }
      if (defaultOffset < minOffset || defaultOffset > maxOffset) {
        errors.push(`/exercises/${i}/fretShift: defaultOffset (${defaultOffset}) outside [minOffset, maxOffset]`);
      }
    }

    if (ex.tab) {
      for (let s = 0; s < ex.tab.steps.length; s++) {
        const st = ex.tab.steps[s];
        if (st.step >= ex.tab.totalSteps) {
          errors.push(`/exercises/${i}/tab/steps/${s}/step: ${st.step} >= totalSteps (${ex.tab.totalSteps})`);
        }
        if (ex.fretShift?.enabled) {
          for (let n = 0; n < st.notes.length; n++) {
            const note = st.notes[n];
            if (typeof note.fret === 'number') {
              const low = note.fret + ex.fretShift.minOffset;
              const high = note.fret + ex.fretShift.maxOffset;
              if (low < 0 || high > 24) {
                errors.push(
                  `/exercises/${i}/tab/steps/${s}/notes/${n}/fret: shifted fret range [${low}, ${high}] exceeds [0, 24]`
                );
              }
            }
          }
        }
      }
    }
  }

  const routineIds = new Set();
  for (let r = 0; r < data.routines.length; r++) {
    const rt = data.routines[r];
    if (routineIds.has(rt.id)) {
      errors.push(`/routines/${r}/id: duplicate routine id "${rt.id}"`);
    }
    routineIds.add(rt.id);
    for (let j = 0; j < rt.items.length; j++) {
      const item = rt.items[j];
      if (!exerciseIds.has(item.exerciseId)) {
        errors.push(
          `/routines/${r}/items/${j}/exerciseId: references unknown exercise "${item.exerciseId}"`
        );
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateLogs(data) {
  const ok = validateLogsFn(data);
  const errors = ok ? [] : formatAjvErrors(validateLogsFn.errors);
  if (!ok) return { valid: false, errors };

  const seen = new Set();
  for (let i = 0; i < data.entries.length; i++) {
    const entry = data.entries[i];
    if (seen.has(entry.id)) {
      errors.push(`/entries/${i}/id: duplicate log id "${entry.id}"`);
    }
    seen.add(entry.id);
  }
  return { valid: errors.length === 0, errors };
}

export function validateLogEntry(entry) {
  return validateLogs({ schemaVersion: '1.0.0', entries: [entry] });
}

export function validateBundle(data) {
  const ok = validateBundleFn(data);
  if (!ok) {
    return { valid: false, errors: formatAjvErrors(validateBundleFn.errors) };
  }
  const p = validateProfile(data.profile);
  const pl = validatePlan(data.plan);
  const lg = validateLogs(data.logs);
  const errors = [
    ...p.errors.map((e) => `profile${e}`),
    ...pl.errors.map((e) => `plan${e}`),
    ...lg.errors.map((e) => `logs${e}`),
  ];
  return { valid: errors.length === 0, errors };
}

export function diffPlans(oldPlan, newPlan) {
  const oldEx = new Map((oldPlan?.exercises || []).map((e) => [e.id, e]));
  const newEx = new Map((newPlan?.exercises || []).map((e) => [e.id, e]));

  const addedExercises = [];
  const removedExercises = [];
  const modifiedExercises = [];

  for (const [id, ex] of newEx) {
    if (!oldEx.has(id)) {
      addedExercises.push({ id, title: ex.title });
    } else if (JSON.stringify(oldEx.get(id)) !== JSON.stringify(ex)) {
      modifiedExercises.push({ id, title: ex.title });
    }
  }
  for (const [id, ex] of oldEx) {
    if (!newEx.has(id)) {
      removedExercises.push({ id, title: ex.title });
    }
  }

  return {
    planIdChanged: oldPlan?.planId !== newPlan?.planId,
    oldPlanId: oldPlan?.planId || null,
    newPlanId: newPlan?.planId || null,
    oldTitle: oldPlan?.title || null,
    newTitle: newPlan?.title || null,
    oldStatus: oldPlan?.status || null,
    newStatus: newPlan?.status || null,
    routineCount: { before: oldPlan?.routines?.length || 0, after: newPlan?.routines?.length || 0 },
    exerciseCount: { before: oldPlan?.exercises?.length || 0, after: newPlan?.exercises?.length || 0 },
    addedExercises,
    removedExercises,
    modifiedExercises,
  };
}

export function computeSummary(logs, plan) {
  const entries = logs?.entries || [];
  const totalSessions = entries.length;
  const totalSeconds = entries.reduce((acc, e) => acc + (e.durationSeconds || 0), 0);
  const activeDates = [...new Set(entries.map((e) => e.date))].sort();

  // Compute current streak up to most recent date or today
  let currentStreakDays = 0;
  if (activeDates.length > 0) {
    const dateSet = new Set(activeDates);
    const today = new Date();
    const fmt = (d) => d.toISOString().slice(0, 10);
    let cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (!dateSet.has(fmt(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (dateSet.has(fmt(cursor))) {
      currentStreakDays += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
  }

  const byExercise = {};
  for (const e of entries) {
    if (!byExercise[e.exerciseId]) {
      byExercise[e.exerciseId] = {
        exerciseId: e.exerciseId,
        exerciseTitle: e.exerciseTitle,
        sessions: 0,
        totalSeconds: 0,
        bestBpm: null,
        latestBpm: null,
        lowestStartFret: null,
        latestStartFret: null,
        bestOmcCount: null,
        latestOmcCount: null,
        lastPracticedDate: null,
        recentNotes: [],
      };
    }
    const stat = byExercise[e.exerciseId];
    stat.sessions += 1;
    stat.totalSeconds += e.durationSeconds || 0;
    stat.exerciseTitle = e.exerciseTitle;
    stat.lastPracticedDate = e.date;
    if (typeof e.bpm === 'number') {
      stat.latestBpm = e.bpm;
      stat.bestBpm = stat.bestBpm === null ? e.bpm : Math.max(stat.bestBpm, e.bpm);
    }
    if (typeof e.actualStartFret === 'number') {
      stat.latestStartFret = e.actualStartFret;
      stat.lowestStartFret =
        stat.lowestStartFret === null ? e.actualStartFret : Math.min(stat.lowestStartFret, e.actualStartFret);
    }
    if (typeof e.omcCount === 'number') {
      stat.latestOmcCount = e.omcCount;
      stat.bestOmcCount = stat.bestOmcCount === null ? e.omcCount : Math.max(stat.bestOmcCount, e.omcCount);
    }
    if (e.note && e.note.trim()) {
      stat.recentNotes.push({ date: e.date, note: e.note.trim() });
      if (stat.recentNotes.length > 5) stat.recentNotes.shift();
    }
  }

  const dailyTotals = {};
  for (const e of entries) {
    dailyTotals[e.date] = (dailyTotals[e.date] || 0) + (e.durationSeconds || 0);
  }

  // Compute deterministic Rolling Pool Mastery Progress per exercise in current plan
  const logsByEx = new Map();
  for (const e of entries) {
    if (!logsByEx.has(e.exerciseId)) logsByEx.set(e.exerciseId, []);
    logsByEx.get(e.exerciseId).push(e);
  }

  const mastery = (plan?.exercises || []).map((ex) => {
    const exLogs = logsByEx.get(ex.id) || [];
    const poolStatus = ex.poolStatus || 'active';
    const target = ex.masteryTarget || null;

    if (!target) {
      return {
        exerciseId: ex.id,
        exerciseTitle: ex.title,
        poolStatus,
        hasTarget: false,
        overallPct: 0,
        readyToGraduate: false,
        qualifyingSessions: 0,
        requiredSessions: 0,
        requireAllInSingleSession: false,
        metrics: [],
        omcPairProgress: [],
      };
    }

    const metrics = [];
    const requiredSessions = target.minSessions ?? 1;
    const requireSingle = Boolean(target.requireAllInSingleSession);

    // 1. BPM metric
    if (typeof target.minBpm === 'number') {
      const bpms = exLogs.map((l) => l.bpm).filter((v) => typeof v === 'number');
      const bestBpm = bpms.length ? Math.max(...bpms) : null;
      const startBpm = ex.bpm?.min ?? Math.max(30, Math.round(target.minBpm * 0.55));
      let pct = 0;
      if (bestBpm !== null) {
        if (bestBpm >= target.minBpm) pct = 100;
        else pct = Math.max(5, Math.min(99, Math.round(((bestBpm - startBpm) / Math.max(1, target.minBpm - startBpm)) * 100)));
      }
      metrics.push({
        key: 'bpm',
        label: '速度',
        current: bestBpm,
        target: target.minBpm,
        start: startBpm,
        unit: 'BPM',
        progressPct: pct,
        met: bestBpm !== null && bestBpm >= target.minBpm,
      });
    }

    // 2. Start Fret descent metric (lower fret = harder)
    if (typeof target.maxStartFret === 'number') {
      const frets = exLogs.map((l) => l.actualStartFret).filter((v) => typeof v === 'number');
      const lowestFret = frets.length ? Math.min(...frets) : null;
      const startFret = ex.fretShift?.enabled
        ? ex.fretShift.baseFret + ex.fretShift.defaultOffset
        : target.maxStartFret + 5;
      let pct = 0;
      if (lowestFret !== null) {
        if (lowestFret <= target.maxStartFret) pct = 100;
        else {
          const span = Math.max(1, startFret - target.maxStartFret);
          pct = Math.max(5, Math.min(99, Math.round(((startFret - lowestFret) / span) * 100)));
        }
      }
      metrics.push({
        key: 'startFret',
        label: '把位下探',
        current: lowestFret,
        target: target.maxStartFret,
        start: startFret,
        unit: '品',
        progressPct: pct,
        met: lowestFret !== null && lowestFret <= target.maxStartFret,
      });
    }

    // 3. OMC count metric (with per-pair breakdown when omcPairs defined)
    const omcPairProgress = [];
    if (typeof target.minOmcCount === 'number') {
      const pairs = Array.isArray(ex.omcPairs) && ex.omcPairs.length > 0 ? ex.omcPairs : [];
      if (pairs.length > 0) {
        let pairPctSum = 0;
        let allPairsMet = true;
        let minPairBest = null;
        for (const pair of pairs) {
          const counts = exLogs
            .filter((l) => l.omcPair === pair && typeof l.omcCount === 'number')
            .map((l) => l.omcCount);
          const best = counts.length ? Math.max(...counts) : null;
          const met = best !== null && best >= target.minOmcCount;
          if (!met) allPairsMet = false;
          const pct = best === null ? 0 : Math.min(100, Math.round((best / Math.max(1, target.minOmcCount)) * 100));
          pairPctSum += pct;
          if (best !== null) {
            minPairBest = minPairBest === null ? best : Math.min(minPairBest, best);
          } else {
            minPairBest = 0;
          }
          omcPairProgress.push({ pair, best, target: target.minOmcCount, progressPct: pct, met });
        }
        metrics.push({
          key: 'omcCount',
          label: `OMC 全组合 (${pairs.length}组)`,
          current: omcPairProgress.some((p) => p.best !== null) ? minPairBest : null,
          target: target.minOmcCount,
          start: 0,
          unit: '次/分',
          progressPct: Math.round(pairPctSum / pairs.length),
          met: allPairsMet,
        });
      } else {
        const counts = exLogs.map((l) => l.omcCount).filter((v) => typeof v === 'number');
        const bestOmc = counts.length ? Math.max(...counts) : null;
        const pct = bestOmc === null ? 0 : Math.min(100, Math.round((bestOmc / Math.max(1, target.minOmcCount)) * 100));
        metrics.push({
          key: 'omcCount',
          label: 'OMC 转换',
          current: bestOmc,
          target: target.minOmcCount,
          start: 0,
          unit: '次/分',
          progressPct: pct,
          met: bestOmc !== null && bestOmc >= target.minOmcCount,
        });
      }
    }

    // Count qualifying sessions (where a single log entry passes all numeric thresholds)
    const entryPasses = (l) => {
      if (typeof target.minBpm === 'number' && (typeof l.bpm !== 'number' || l.bpm < target.minBpm)) return false;
      if (
        typeof target.maxStartFret === 'number' &&
        (typeof l.actualStartFret !== 'number' || l.actualStartFret > target.maxStartFret)
      ) {
        return false;
      }
      if (typeof target.minOmcCount === 'number' && (typeof l.omcCount !== 'number' || l.omcCount < target.minOmcCount)) {
        return false;
      }
      return true;
    };

    const qualifyingSessions = exLogs.filter(entryPasses).length;

    // 4. Qualifying sessions metric (shown when minSessions > 1, or when minSessions is the ONLY target)
    if (requiredSessions > 1 || metrics.length === 0) {
      const sessPct = Math.min(100, Math.round((qualifyingSessions / Math.max(1, requiredSessions)) * 100));
      metrics.push({
        key: 'sessions',
        label: requireSingle ? '同次双达标次数' : '达标次数',
        current: qualifyingSessions,
        target: requiredSessions,
        start: 0,
        unit: '次',
        progressPct: sessPct,
        met: qualifyingSessions >= requiredSessions,
      });
    }

    const allMetricsMet = metrics.length > 0 && metrics.every((m) => m.met);
    const singleSessionOk = !requireSingle || qualifyingSessions >= requiredSessions;
    const readyToGraduate = allMetricsMet && singleSessionOk;

    let overallPct =
      metrics.length > 0
        ? Math.round(metrics.reduce((acc, m) => acc + m.progressPct, 0) / metrics.length)
        : 0;
    if (!readyToGraduate && overallPct >= 100) {
      overallPct = 95;
    }

    return {
      exerciseId: ex.id,
      exerciseTitle: ex.title,
      poolStatus,
      hasTarget: true,
      overallPct,
      readyToGraduate,
      qualifyingSessions,
      requiredSessions,
      requireAllInSingleSession: requireSingle,
      metrics,
      omcPairProgress,
    };
  });

  return {
    totalSessions,
    totalMinutes: Math.round((totalSeconds / 60) * 10) / 10,
    activeDays: activeDates.length,
    currentStreakDays,
    lastPracticedDate: activeDates.length ? activeDates[activeDates.length - 1] : null,
    currentPlanId: plan?.planId || null,
    currentPlanStatus: plan?.status || null,
    dailyTotals,
    perExercise: Object.values(byExercise),
    mastery,
  };
}

export function buildCoachBriefMarkdown(profile, plan, logs) {
  const summary = computeSummary(logs, plan);
  const recentLogs = (logs.entries || []).slice(-15);

  const lines = [
    '# GuitarAssist Coach Brief (Fixed Format v1.0.0)',
    '',
    `- ExportedAt: ${new Date().toISOString()}`,
    `- PlanId: \`${plan.planId}\` (${plan.status}) — ${plan.title}`,
    `- Tuning: ${profile.tuning.name} (${profile.tuning.strings.join('-')}, A4=${profile.tuning.referenceHz}Hz)`,
    `- PracticeStats: ${summary.totalSessions} sessions | ${summary.totalMinutes} min total | ${summary.activeDays} active days | streak ${summary.currentStreakDays}d`,
    '',
    '## Learner Context',
    `- Baseline: ${profile.goals?.currentBaseline || 'N/A'}`,
    `- TargetStyles: ${(profile.goals?.targetStyles || []).join('; ') || 'N/A'}`,
    `- TargetArtists: ${(profile.goals?.targetArtists || []).join(', ') || 'N/A'}`,
    `- Hardware: ${profile.guitarContext?.hardware || 'N/A'}`,
    `- PracticeEnv: ${profile.guitarContext?.defaultPracticeEnv || 'N/A'}`,
    ...(profile.constraints || []).map((c) => `- Constraint: ${c}`),
    ...(profile.guitarContext?.physicalNotes || []).map((n) => `- PhysicalNote: ${n}`),
    '',
    '## Rolling Pool Mastery Status (JSON)',
    '```json',
    JSON.stringify(summary.mastery, null, 2),
    '```',
    '',
    '## Per-Exercise Telemetry (JSON)',
    '```json',
    JSON.stringify(summary.perExercise, null, 2),
    '```',
    '',
    '## Recent Practice Logs (Last 15 Entries, JSON)',
    '```json',
    JSON.stringify(recentLogs, null, 2),
    '```',
    '',
    '## Coach Instructions',
    '若需更新课表，请严格输出符合 `schemas/plan.schema.json` (`schemaVersion: "1.0.0"`) 的 JSON 对象，可在 GuitarAssist 的「数据同步 / 导入计划」中直接校验并应用，或直接写入 `data/plan.json` 后运行 `npm run validate`。',
  ];

  return lines.join('\n');
}

export function readAllData() {
  const profile = loadJson(path.join(DATA_DIR, 'profile.json'));
  const plan = loadJson(path.join(DATA_DIR, 'plan.json'));
  const logs = loadJson(path.join(DATA_DIR, 'logs.json'));
  return { profile, plan, logs };
}

export function backupFile(name) {
  const src = path.join(DATA_DIR, `${name}.json`);
  if (!fs.existsSync(src)) return null;
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUPS_DIR, `${name}.${stamp}.json`);
  fs.copyFileSync(src, dest);
  return dest;
}

export function writeDataFile(name, data) {
  const dest = path.join(DATA_DIR, `${name}.json`);
  fs.writeFileSync(dest, JSON.stringify(data, null, 2) + '\n', 'utf8');
  return dest;
}
