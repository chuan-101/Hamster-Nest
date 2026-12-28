// Keep this route inert across full deployments. Never load credentials or parse payloads.
Deno.serve(() => Response.json(
  { error: 'endpoint_retired' },
  { status: 410, headers: { 'Cache-Control': 'no-store' } },
))
