// Vercel cron: the daily buyback & burn. Runs every hour but acts only in the day's secret hour (see server.mjs).
// Needs CRON_SECRET, BURN_KEY and, for $JANUS, REWARDS_KEY in the project's settings. Keys never leave the server.
export const config = { maxDuration: 60 };
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { burnRun } = await import('../_gen/server.mjs');
    const { status, body } = await burnRun({ auth: req.headers.authorization ?? '' });
    res.status(status).json(body);
  } catch (e) {
    console.error('burn-run', e?.name, String(e?.message ?? '').replace(/https?:\/\/\S+/g, '[url]').slice(0, 200));
    res.status(500).json({ error: 'Run failed' });
  }
}
