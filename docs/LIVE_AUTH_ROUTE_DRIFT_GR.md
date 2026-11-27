## Additional local live HTTP evidence — 27 Nov 2026

Using direct HTTP requests inside `iluma-city-private-app-1` without cookies:

| Route | HTTP | Content-Type / shape |
|---|---:|---|
| `/api/auth/get-session` | 200 | application/json, JSON null |
| `/api/health` | 200 | application/json, object status/app/mode |
| `/api/city/leads` | 404 | text/html |
| `/api/__iluma_absent_route_probe_8294` | 404 | text/html |

The get-session endpoint exists, is distinct from unknown routes,
and returns no authenticated session when no cookies are supplied.
This is consistent with Better Auth but does not establish the installed
Better Auth version, plugin configuration, session validity, or 2FA flow.
**DO NOT replace or disable the active auth handler with PR #11's
new independently feature-gated handler until deployed code is inspected.**

### Read-only dependency and route manifest fingerprint

Collect module versions and route *names only* from the running app:

```bash
docker exec -i iluma-city-private-app-1 node <<'NODE'
const fs=require('node:fs'), path=require('node:path');
for(const name of ['better-auth','next','pg']){
  try{
    let dir=path.dirname(require.resolve(name)), found=false;
    while(dir!==path.dirname(dir)){
      const file=path.join(dir,'package.json');
      if(fs.existsSync(file)){
        const pkg=JSON.parse(fs.readFileSync(file,'utf8'));
        if(pkg.name===name){console.log(name, pkg.version);found=true;break;}
      }
      dir=path.dirname(dir);
    }
    if(!found)console.log(name,'RESOLVED_VERSION_UNKNOWN');
  }catch(e){console.log(name,'NOT_RESOLVABLE_FROM_CONTAINER_CWD');}
}
for(const f of ['/app/.next/server/app-paths-manifest.json',
                 '/app/.next/server/app-path-routes-manifest.json']){
  if(!fs.existsSync(f)){console.log(path.basename(f),'NOT_FOUND');continue;}
  try{
    const manifest=JSON.parse(fs.readFileSync(f,'utf8'));
    console.log(path.basename(f), 'AUTH/CRM KEYS:',
      Object.keys(manifest).filter(k=>/auth|city|health/.test(k)).slice(0,25).join(','));
  }catch(e){console.log(path.basename(f),'UNREADABLE');}
}
NODE
```

Never print environment variable values, cookie/session payloads, database
connection strings, auth secrets, 2FA secrets or compiled server bundle.

---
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
