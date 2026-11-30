import { readAllData, buildCoachBriefMarkdown } from '../server/validation.mjs';

const { profile, plan, logs } = readAllData();
const format = process.argv.includes('--json') ? 'json' : 'markdown';

if (format === 'json') {
  console.log(
    JSON.stringify(
      {
        schemaVersion: '1.0.0',
        kind: 'guitar-assist-bundle',
        exportedAt: new Date().toISOString(),
        profile,
        plan,
        logs,
      },
      null,
      2
    )
  );
} else {
  console.log(buildCoachBriefMarkdown(profile, plan, logs));
}
