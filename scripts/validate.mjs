import { readAllData, validateProfile, validatePlan, validateLogs } from '../server/validation.mjs';

let hasError = false;

try {
  const { profile, plan, logs } = readAllData();

  const checks = [
    ['data/profile.json', validateProfile(profile)],
    ['data/plan.json', validatePlan(plan)],
    ['data/logs.json', validateLogs(logs)],
  ];

  for (const [label, res] of checks) {
    if (res.valid) {
      console.log(`✅ ${label} — valid`);
    } else {
      hasError = true;
      console.error(`❌ ${label} — INVALID:`);
      for (const err of res.errors) {
        console.error(`   - ${err}`);
      }
    }
  }
} catch (err) {
  hasError = true;
  console.error('❌ Validation failed to read JSON:', err.message);
}

process.exit(hasError ? 1 : 0);
