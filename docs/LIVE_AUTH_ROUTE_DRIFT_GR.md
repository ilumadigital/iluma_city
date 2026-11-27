# Stop gate — Deployed CITY auth endpoint/source parity (27 Nov 2026)

## Evidence
- Production private container has `BETTER_AUTH_SECRET` SET (>=32 chars).
- `BETTER_AUTH_URL` is https://city.iluma.gr.
- `GET http://127.0.0.1:3006/api/auth/get-session` returned HTTP 200.
- `GET /api/health` still returns `{status:ok,app:iluma-city,mode:preview}`.
- GitHub repository `main` has no `app/api/auth/[...all]/route.ts`,
  no `lib/city-auth.ts`, and package.json has no better-auth dependency.
- Therefore HTTP 200 alone does NOT establish Better Auth compatibility.
  Live image can differ from main, or a generic route/middleware can respond.

## Risk
Deploying draft PR #11's catch-all auth handler can conflict with a separately
provided existing auth mechanism or misinterpret sessions/2FA. Do not enable
`CITY_AUTH_ENABLED`, `CITY_CRM_ENABLED` or replace the active image until the
effective running route and deployed source provenance are verified.

## Non-invasive diagnostic (no secrets, cookies or PII output)

```bash
docker exec -i iluma-city-private-app-1 node <<'NODE'
const paths=['/api/auth/get-session','/api/health',
  '/api/city/leads','/api/__iluma_absent_route_probe_8294'];
(async()=>{
  for(const p of paths){
    const r=await fetch('http://127.0.0.1:3000'+p,{
      redirect:'manual',headers:{Accept:'application/json'}
    });
    const ct=(r.headers.get('content-type')||'').split(';')[0];
    let shape='not-json';
    if(ct==='application/json'){
      try{
        const v=await r.json();
        shape=v===null?'JSON null':Array.isArray(v)?'JSON array':
          typeof v==='object'?
          'JSON object keys: '+Object.keys(v).join(','):
          'JSON '+typeof v;
      }catch{shape='invalid-json';}
    }else{await r.body?.cancel();}
    console.log(p, 'HTTP',r.status,ct,shape);
  }
})().catch(e=>{console.error('Request failed:',e.code||e.name);process.exitCode=1});
NODE
```

Notes: no authenticated cookies are sent. A 200 JSON null for get-session
can be the expected unauthenticated Better Auth result, but is not proof
that a real signed-in browser session is valid. If the nonexistent path
returns 200 too, first identify catch-all routing/fallback behavior.

## Next deployment gates
- Retrieve actual running image provenance/revision and plugin versions.
- Compare deployed auth handler with proposed GitHub handler.
- Ensure original auth secret is retained; do not show its value.
- Verify real browser login and 2FA in isolated staging, never via sharing tokens.
- Only then prepare controlled CRM backend rollout.
