#!/usr/bin/env python3
"""ILUMA CITY 15: strictly localhost-only Keycloak PKCE login recovery lab.

On GIANNIS-WS only. Rebuilds a throwaway Keycloak PostgreSQL 16 DB and starts
archived Keycloak over an internal Docker network. Changes client redirect and
origin settings ONLY IN THAT THROWAWAY DB. Uses a host-side TCP forwarder bound ONLY to 127.0.0.1:18781; the archived
Keycloak container has ZERO Docker-published ports and no external network.
The stdlib browser callback binds to 127.0.0.1:18780.
No Finance frontend and NO production systems or domains are involved.
This is a browser Keycloak login test, not a Finance acceptance test.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import ipaddress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import html
import importlib.util
import json
import os
from pathlib import Path
import re
import select
import secrets
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import quote, urlencode, urlsplit, parse_qs
from urllib.request import build_opener, ProxyHandler, Request, HTTPRedirectHandler
from urllib.error import HTTPError

from recovery_image_tags import make_local_tagged_archive

LAB = Path.home() / 'iluma-finance-recovery' / 'restore-lab'
PORT_PAGE = 18780
PORT_KC = 18781
PUBLIC_KC = f'http://127.0.0.1:{PORT_KC}'
PUBLIC_PAGE = f'http://127.0.0.1:{PORT_PAGE}'
CALLBACK = PUBLIC_PAGE + '/callback'
MARKER = 'iluma.city.restore-test=true'
SERVICES = {'finance-postgres','keycloak-postgres','keycloak','finance-backend','finance-frontend'}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Never follow unexpected redirects, particularly to remote sites.
        return None

OPENER = build_opener(ProxyHandler({}), NoRedirect())


def run(args: list[str], *, timeout: int = 60, data: bytes | None = None,
        allowed_fail: bool = False) -> subprocess.CompletedProcess[bytes]:
    try:
        p = subprocess.run(args, input=data, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError('Local Docker operation unavailable or timed out (raw details withheld).') from None
    if p.returncode and not allowed_fail:
        raise RuntimeError('Local Docker operation failed (raw details withheld).')
    return p


def check_local_docker() -> None:
    h = os.environ.get('DOCKER_HOST','')
    if h and not h.startswith('unix://'):
        raise RuntimeError('Remote Docker host refused.')
    ctx = run(['docker','context','show'], timeout=10).stdout.decode().strip()
    uri = run(['docker','context','inspect',ctx,'--format',
               '{{.Endpoints.docker.Host}}'],timeout=10).stdout.decode().strip()
    if not uri.startswith('unix://'):
        raise RuntimeError('Remote Docker context refused.')
    run(['docker','info'],timeout=25)


def check_ports() -> None:
    for port in (PORT_PAGE,PORT_KC):
        with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as s:
            try:
                s.bind(('127.0.0.1',port))
            except OSError:
                raise RuntimeError('Local browser test port is unavailable; refusing to replace existing service.') from None


def sql_literal(value: str) -> str:
    if not value or len(value)>256 or '\x00' in value:
        raise RuntimeError('Unsafe auth DB literal.')
    return "'"+value.replace("'","''")+"'"


def psql(container: str, query: str, *, timeout: int = 30) -> str:
    r = run(['docker','exec','-i',container,'psql','-X','-U','postgres',
             '-d','keycloak_db','-qAt','-v','ON_ERROR_STOP=1','-f','-'],
            timeout=timeout,data=query.encode())
    return r.stdout.decode(errors='replace').strip()


def client_policy_sql(realm: str,client: str) -> str:
    r, c = sql_literal(realm),sql_literal(client)
    # Strict OIDC redirect and web origin: remove any wildcard/production URLs
    # from ONLY the disposable restored Keycloak client configuration.
    lookup=f"SELECT c.id FROM public.client c JOIN public.realm r ON c.realm_id=r.id WHERE r.name={r} AND c.client_id={c}"
    return f"""
BEGIN;
DO $TEST$ BEGIN
 IF (SELECT count(*) FROM public.client c JOIN public.realm r ON c.realm_id=r.id
     WHERE r.name={r} AND c.client_id={c} AND c.enabled=true AND c.public_client=true
       AND c.standard_flow_enabled=true) <> 1 THEN
  RAISE EXCEPTION 'Archived OIDC client not uniquely enabled/public/code-flow';
 END IF;
 IF (SELECT count(*) FROM information_schema.columns
     WHERE table_schema='public' AND table_name='client'
       AND column_name IN ('root_url','base_url','management_url')) <> 3 THEN
  RAISE EXCEPTION 'Incompatible Keycloak client SQL schema';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='realm'
       AND column_name='ssl_required') THEN
  RAISE EXCEPTION 'Incompatible Keycloak realm SQL schema';
 END IF;
END $TEST$;
DELETE FROM public.redirect_uris WHERE client_id=({lookup});
INSERT INTO public.redirect_uris (client_id,value) VALUES (({lookup}),{sql_literal(CALLBACK)});
DELETE FROM public.web_origins WHERE client_id=({lookup});
INSERT INTO public.web_origins (client_id,value) VALUES (({lookup}),{sql_literal(PUBLIC_PAGE)});
UPDATE public.client SET root_url={sql_literal(PUBLIC_PAGE)},base_url={sql_literal(PUBLIC_PAGE)},management_url=NULL
 WHERE id=({lookup});
UPDATE public.realm SET ssl_required='NONE' WHERE name={r};
COMMIT;
"""


def verify_client_policy(container: str,realm: str,client: str) -> None:
    lookup=(" FROM public.client c JOIN public.realm r ON c.realm_id=r.id "
            "WHERE r.name="+sql_literal(realm)+" AND c.client_id="+sql_literal(client))
    value=psql(container,"SELECT count(*)"+lookup+";")
    if value!='1': raise RuntimeError('Temporary Keycloak OIDC client not unique.')
    for table, expected in (('redirect_uris',CALLBACK),('web_origins',PUBLIC_PAGE)):
        v=psql(container,"SELECT count(*) FROM public."+table+" WHERE client_id=(SELECT c.id"+lookup+") AND value="+sql_literal(expected)+";")
        n=psql(container,"SELECT count(*) FROM public."+table+" WHERE client_id=(SELECT c.id"+lookup+");")
        if v!='1' or n!='1':
            raise RuntimeError('Local Keycloak redirect/web origin policy did not match exact expected value.')
    print('Restored OIDC client: local redirect and origin exactly constrained.')


def source_config(lab: Path) -> tuple[dict[str,str],str,str]:
    root=lab/'opt'/'iluma-finance'
    raw=run(['docker','compose','--project-directory',str(root),
             '--env-file',str(root/'.env'),'--file',str(root/'docker-compose.yml'),
             'config','--format','json'],timeout=30).stdout
    try: obj=json.loads(raw)
    except ValueError:
        raise RuntimeError('Cannot parse archived local Compose.') from None
    sv=obj.get('services') or {}
    if not SERVICES.issubset(sv): raise RuntimeError('Archived Compose has missing services.')
    env=(sv['finance-backend'].get('environment') or {})
    realm=env.get('KEYCLOAK_REALM','')
    client=env.get('KEYCLOAK_CLIENT_ID','')
    if not isinstance(realm,str) or not isinstance(client,str):
        raise RuntimeError('Unexpected archived Keycloak identifiers.')
    sql_literal(realm);sql_literal(client)
    return sv,realm,client


def image_ids(lab:Path) -> dict[str,str]:
    mapping={}
    for ln in (lab/'meta'/'running-images.tsv').read_text().splitlines():
        parts=ln.split('\t')
        if len(parts)!=3 or not re.fullmatch(r'sha256:[a-f0-9]{64}',parts[2]):
            raise RuntimeError('Invalid source image inventory.')
        mapping[parts[0]]=parts[2]
    if set(mapping)!=SERVICES: raise RuntimeError('Unexpected source container image mapping.')
    return mapping


def local_response(endpoint:str,timeout:int=8) -> tuple[int,bytes]:
    # No proxies, no redirects. Only fixed loopback HTTP endpoints are allowed.
    if urlsplit(endpoint).hostname!='127.0.0.1':
        raise RuntimeError('Nonlocal URL blocked in browser recovery lab.')
    with OPENER.open(endpoint,timeout=timeout) as res:
        return res.status,res.read(100_000)


def inspect_private_keycloak_ip(container:str,network:str) -> str:
    """Only Docker internal network IP can be reached by the host loopback proxy.

    IMPORTANT: Never attach the Keycloak/PG containers to a non-internal bridge
    to make Docker's -p work: that would introduce an Internet egress route.
    """
    network_doc=json.loads(run(['docker','network','inspect',network],
                               timeout=15).stdout)
    if len(network_doc)!=1 or network_doc[0].get('Internal') is not True:
        raise RuntimeError('Keycloak test Docker network is not internal; refusing forwarding.')
    data=json.loads(run(['docker','container','inspect',container],
                        timeout=15).stdout)
    if len(data)!=1:
        raise RuntimeError('Keycloak container inspect failed.')
    cfg=data[0]
    networks=(cfg.get('NetworkSettings') or {}).get('Networks') or {}
    if set(networks)!={network}:
        raise RuntimeError('Keycloak container joined an unexpected Docker network.')
    if (cfg.get('HostConfig') or {}).get('PortBindings'):
        raise RuntimeError('Keycloak test must not publish any Docker ports.')
    ip_str=networks[network].get('IPAddress') or ''
    try:
        ip=ipaddress.ip_address(ip_str)
    except ValueError:
        raise RuntimeError('Keycloak isolated Docker IP not available.') from None
    if not isinstance(ip,ipaddress.IPv4Address) or not ip.is_private:
        raise RuntimeError('Keycloak target is not a private IPv4 address.')
    return str(ip)


class FixedDestinationForwarder(socketserver.BaseRequestHandler):
    """TCP streams only between local 127.0.0.1 and a FIXED container IP:8080.

    No HTTP URL parsing, dynamic DNS lookups, external IdPs or reverse proxy
    targets are allowed. Do not log HTTP requests or OIDC credentials.
    """
    def handle(self) -> None:
        try:
            with socket.create_connection(self.server.target,timeout=4) as peer:
                self.request.settimeout(None)
                peer.settimeout(None)
                active={self.request,peer}
                while active:
                    ready,_,_=select.select(list(active),[],[],30)
                    if not ready:
                        break
                    for sock in ready:
                        block=sock.recv(131072)
                        other=peer if sock is self.request else self.request
                        if not block:
                            active.remove(sock)
                            try:other.shutdown(socket.SHUT_WR)
                            except OSError:pass
                        else:
                            other.sendall(block)
        except OSError:
            # The remote Keycloak may not be listening during startup.
            # Never leak request headers, cookies, codes or token payloads.
            pass


class LocalKeycloakForwarder(socketserver.ThreadingTCPServer):
    allow_reuse_address=False
    daemon_threads=True

    def __init__(self,target_ip:str):
        ip=ipaddress.ip_address(target_ip)
        if not isinstance(ip,ipaddress.IPv4Address) or not ip.is_private:
            raise RuntimeError('Refusing non-private Keycloak proxy destination.')
        super().__init__(('127.0.0.1',PORT_KC),FixedDestinationForwarder)
        self.target=(str(ip),8080)


def check_discovery(realm:str,container:str) -> None:
    issuer=PUBLIC_KC+'/realms/'+quote(realm,safe='')
    endpoint=issuer+'/.well-known/openid-configuration'
    started=time.monotonic()
    next_update=0
    while time.monotonic()-started<150:
        elapsed=time.monotonic()-started
        if elapsed>=next_update:
            state=run(['docker','inspect','--format',
                       '{{.State.Status}}',container],
                      timeout=10,allowed_fail=True)
            status=state.stdout.decode(errors='replace').strip()
            if state.returncode!=0 or status in ('dead','exited','removing'):
                raise RuntimeError('Temporary Keycloak container exited or was removed before OIDC readiness.')
            print('Keycloak startup/OIDC readiness pending; container:',
                  'running' if status=='running' else 'starting',flush=True)
            next_update=elapsed+20
        try:
            status,raw=local_response(endpoint,timeout=3)
            if status==200:
                info=json.loads(raw)
                if info.get('issuer')!=issuer:
                    raise RuntimeError('Keycloak OIDC issuer is not strictly localhost as expected.')
                for name in ('authorization_endpoint','token_endpoint'):
                    url=info.get(name,'')
                    parts=urlsplit(url)
                    if parts.scheme!='http' or parts.hostname!='127.0.0.1' or parts.port!=PORT_KC:
                        raise RuntimeError('OIDC discovery exposes an unexpected nonlocal endpoint.')
                print('Keycloak localhost discovery/issuer/auth/token endpoints: PASS')
                return
        except HTTPError as err:
            if err.code in (301,302,303,307,308,403,404):
                raise RuntimeError('Keycloak local OIDC discovery returned unexpected HTTP status '+str(err.code)) from None
        except (OSError,ValueError):
            pass
        time.sleep(2)
    raise RuntimeError('Temporary Keycloak did not serve localhost OIDC discovery; do not browse or use production URLs.')


def verify_backup(second:Path,lab:Path) -> None:
    originals=list(lab.parent.glob('*.tar.gz.gpg'))
    if len(originals)!=1:
        raise RuntimeError('Cannot uniquely find original encrypted off-host backup.')
    a=originals[0].resolve(strict=True)
    b=second.expanduser().resolve(strict=True)
    if a.samefile(b) or a.stat().st_dev==b.stat().st_dev:
        raise RuntimeError('Second encrypted backup must reside on a different filesystem/device.')
    if a.stat().st_size!=b.stat().st_size:
        raise RuntimeError('Second encrypted backup copy size differs.')
    def sha(path:Path) -> str:
        h=hashlib.sha256()
        with path.open('rb') as f:
            for chunk in iter(lambda:f.read(4*1024*1024),b''): h.update(chunk)
        return h.hexdigest()
    if sha(a)!=sha(b):
        raise RuntimeError('Independent encrypted backup SHA-256 mismatch.')
    print('Second encrypted backup: matching SHA-256 on a different filesystem.')
    print('Storage-device independence (not just filesystem): operator must verify.')



def verify_drive_download(download_directory:Path,lab:Path,confirmed:bool) -> None:
    """Compare user-downloaded Google Drive files with original encrypted archive.

    Google Drive upload/storage is USER-attested: this script has NO Google
    account access and cannot independently prove remote retention. It DOES
    independently hash both local files, one obtained from Drive by the user.
    These two verified local files may be on the same filesystem, unlike an
    independent attached USB/SSD.
    """
    if not confirmed:
        raise RuntimeError('Confirm private Google Drive upload and independent re-download via --confirm-drive-stored.')
    originals=list(lab.parent.glob('*.tar.gz.gpg'))
    if len(originals)!=1:
        raise RuntimeError('Cannot uniquely identify local original encrypted archive.')
    original=originals[0]
    if original.is_symlink() or not original.is_file():
        raise RuntimeError('Original encrypted archive invalid.')
    folder=download_directory.expanduser().resolve(strict=True)
    if not folder.is_dir() or folder == lab.parent.resolve():
        raise RuntimeError('Downloaded Google Drive files must be in a separate local folder.')
    archive=folder/original.name
    source_sha=lab.parent/(original.name+'.sha256')
    downloaded_sha=folder/(original.name+'.sha256')
    for p in (archive,source_sha,downloaded_sha):
        if p.is_symlink() or not p.is_file():
            raise RuntimeError('Encrypted backup download or checksum missing/symlink.')
    if original.samefile(archive):
        raise RuntimeError('Drive download points to the original file, not an independent download.')
    if source_sha.stat().st_size>4096 or downloaded_sha.stat().st_size>4096:
        raise RuntimeError('Unexpected large checksum manifest.')
    expected_line=source_sha.read_text().strip()
    matched=re.fullmatch(r'([0-9a-fA-F]{64}) [ *](.+)',expected_line)
    if not matched or matched.group(2) not in (original.name,'./'+original.name):
        raise RuntimeError('Original checksum manifest did not identify original encrypted archive.')
    expected=matched.group(1).lower()
    if downloaded_sha.read_bytes()!=source_sha.read_bytes():
        raise RuntimeError('Downloaded Drive checksum manifest differs from original.')
    if original.stat().st_size!=archive.stat().st_size:
        raise RuntimeError('Downloaded encrypted backup size mismatch.')
    def sha(path:Path)->str:
        h=hashlib.sha256()
        with path.open('rb') as fp:
            for data in iter(lambda:fp.read(4*1024*1024),b''):
                h.update(data)
        return h.hexdigest()
    if sha(original)!=expected or sha(archive)!=expected:
        raise RuntimeError('Original/downloaded Google Drive encrypted archive SHA-256 mismatch.')
    print('Encrypted backup: original SHA-256 and Google Drive re-download SHA-256 MATCH.')
    print('Downloaded .sha256 manifest: byte-for-byte MATCH.')
    print('Cloud copy retained in private Google Drive: USER CONFIRMED (not API-audited).')
    print('Encryption passphrase must be stored separately; no Finance production operations.')


class CallbackHandler(BaseHTTPRequestHandler):
    server: 'BrowserServer'
    def log_message(self,*args) -> None:
        # IMPORTANT: callback URI contains authorization code and state.
        return
    def _html(self,body:str,status:int=200) -> None:
        raw=('<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">'
             '<title>ILUMA Restore Lab</title></head><body><main style="font:16px system-ui;max-width:42rem;margin:4rem auto">'
             '<h1>ILUMA Finance — OFFLINE Keycloak Restore Lab</h1>'+body+'</main></body></html>').encode()
        self.send_response(status)
        self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Content-Length',str(len(raw)))
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'")
        self.end_headers(); self.wfile.write(raw)
    def do_GET(self) -> None:
        if self.headers.get('Host')!=f'127.0.0.1:{PORT_PAGE}':
            self._html('<p>Only the loopback browser lab host is allowed.</p>',400);return
        uri=urlsplit(self.path)
        if uri.path=='/':
            self._html('<p>Keycloak authentication and PKCE only. This is <strong>not</strong> the Finance frontend.</p>'
                       '<p>No remote identity providers or password-reset links should be used in this lab.</p>'
                       '<p><a href="/start">Start local Keycloak login test</a></p>')
        elif uri.path=='/start':
            verifier=secrets.token_urlsafe(48)
            challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
            state=secrets.token_urlsafe(32)
            self.server.flow={state:(verifier,time.monotonic())}
            args={
                'response_type':'code','scope':'openid','client_id':self.server.client,
                'redirect_uri':CALLBACK,'state':state,'code_challenge':challenge,
                'code_challenge_method':'S256'
            }
            loc=(PUBLIC_KC+'/realms/'+quote(self.server.realm,safe='')+
                 '/protocol/openid-connect/auth?'+urlencode(args))
            self.send_response(302)
            self.send_header('Location',loc)
            self.send_header('Cache-Control','no-store')
            self.end_headers()
        elif uri.path=='/callback':
            param=parse_qs(uri.query)
            if 'error' in param:
                self._html('<p>Local Keycloak login did not complete. Check the browser screen; no codes logged.</p>',400)
                return
            state=param.get('state',[''])[0]
            code=param.get('code',[''])[0]
            claim=self.server.flow.pop(state,None)
            if not claim or not code or time.monotonic()-claim[1]>300:
                self._html('<p>Invalid or expired login state.</p>',400);return
            verifier=claim[0]
            target=PUBLIC_KC+'/realms/'+quote(self.server.realm,safe='')+'/protocol/openid-connect/token'
            form=urlencode({
                'grant_type':'authorization_code','code':code,'redirect_uri':CALLBACK,
                'client_id':self.server.client,'code_verifier':verifier
            }).encode()
            req=Request(target,data=form,method='POST',headers={
                'Content-Type':'application/x-www-form-urlencoded','Cache-Control':'no-store'
            })
            try:
                with OPENER.open(req,timeout=12) as res:
                    data=json.load(res)
                if not (data.get('access_token') and data.get('id_token')):
                    raise ValueError('Tokens not found')
                claims=data['id_token'].split('.')[1]
                padded=claims+'='*(-len(claims)%4)
                payload=json.loads(base64.urlsafe_b64decode(padded))
                issuer=PUBLIC_KC+'/realms/'+self.server.realm
                audience=payload.get('aud')
                audience_ok=(audience==self.server.client or
                             (isinstance(audience,list) and self.server.client in audience))
                if payload.get('iss')!=issuer or not audience_ok:
                    raise ValueError('Unexpected OIDC issuer or client')
                if int(payload.get('exp',0))<=time.time():
                    raise ValueError('ID token expired')
                # Deliberately no token/claims/signature printed or stored.
                # Token exchange proves issuance, not independent JWT signature validation.
                self.server.authenticated=True
                print('LOCAL KEYCLOAK BROWSER AUTH + PKCE CODE EXCHANGE: PASS')
                print('No tokens, usernames, passwords or authorization codes were logged.')
                self._html('<p><strong>PASS:</strong> Local Keycloak browser authentication and PKCE authorization-code exchange completed.</p>'
                           '<p>No token is displayed or stored. Close this browser page, then press Ctrl+C in the terminal to clean up.</p>')
            except Exception:
                self._html('<p>The Keycloak token exchange failed or its issuer/client was unexpected. Raw error withheld.</p>',400)
                print('LOCAL KEYCLOAK BROWSER TOKEN EXCHANGE: NOT VERIFIED (details withheld).')
        else:
            self._html('<p>Not found.</p>',404)


class BrowserServer(ThreadingHTTPServer):
    allow_reuse_address=False
    def __init__(self, realm:str,client:str):
        super().__init__(('127.0.0.1',PORT_PAGE),CallbackHandler)
        self.realm=realm
        self.client=client
        self.flow={}
        self.authenticated=False


def main() -> int:
    p=argparse.ArgumentParser(description='Local Keycloak browser PKCE acceptance lab')
    p.add_argument('--preflight',action='store_true')
    p.add_argument('--run',action='store_true')
    p.add_argument('--second-backup',type=Path,
                   help='Verified copy of encrypted .gpg on a DIFFERENT filesystem')
    p.add_argument('--drive-download-directory',type=Path,
                   help='Folder containing independently downloaded Google Drive .gpg and .sha256 files')
    p.add_argument('--confirm-drive-stored',action='store_true',
                   help='Confirm encrypted archive is still privately stored in Google Drive')
    opts=p.parse_args()
    if opts.second_backup and opts.drive_download_directory:
        raise RuntimeError('Choose either independent storage or verified Google Drive download, not both.')
    if opts.confirm_drive_stored and not opts.drive_download_directory:
        raise RuntimeError('--confirm-drive-stored requires --drive-download-directory.')
    if opts.preflight==opts.run:
        raise RuntimeError('Choose exactly one of --preflight or --run.')
    lab=LAB.resolve(strict=True)
    if not (lab/'.ILUMA_CITY_RESTORE_LAB').is_file():
        raise RuntimeError('Verified local recovery lab marker missing.')
    check_local_docker(); check_ports()
    sv,realm,client=source_config(lab)
    ids=image_ids(lab)
    if not (lab/'sql'/'keycloak-postgres-keycloak_db.dump').is_file():
        raise RuntimeError('Recovered Keycloak PostgreSQL dump missing.')
    if not (lab/'opt'/'iluma-finance'/'keycloak'/'themes').is_dir():
        raise RuntimeError('Archived Keycloak themes missing.')
    print('Local workstation Docker context, backup inventory, localhost ports: verified.')
    print('Test plan: two temporary containers on internal-only bridge, ZERO Docker-published ports, fixed loopback Keycloak TCP forwarder.')
    print('Browser page: http://127.0.0.1:18780 (stdlib, no Finance frontend or Node dependencies).')
    print('Keycloak test issuer is local port 18781; no production URLs provided by this harness.')
    print('Only restored DB client redirects/origins are replaced; source archive untouched.')
    if opts.preflight:
        if opts.second_backup:
            verify_backup(opts.second_backup,lab)
        elif opts.drive_download_directory:
            verify_drive_download(opts.drive_download_directory,lab,opts.confirm_drive_stored)
        else:
            print('Second independent encrypted backup: NOT VERIFIED')
        print('PREFLIGHT 15 PASS — no Docker resources changed.')
        return 0
    if opts.second_backup:
        verify_backup(opts.second_backup,lab)
    elif opts.drive_download_directory:
        verify_drive_download(opts.drive_download_directory,lab,opts.confirm_drive_stored)
    else:
        raise RuntimeError('For --run supply verified --second-backup OR user-confirmed --drive-download-directory.')

    runid=secrets.token_hex(6)
    net='iluma-city-browser-kc-'+runid
    pg='iluma-city-browser-pg-'+runid
    kc='iluma-city-browser-kc-'+runid
    vol='iluma_city_browser_kc_'+runid
    tags={name:'localhost/iluma-city-browser-'+runid+'/'+name+':snapshot' for name in SERVICES}
    created=[]; created_net=False; created_vol=False; created_tags=[]
    for name in (pg,kc):
        if run(['docker','container','inspect',name],allowed_fail=True).returncode==0:
            raise RuntimeError('Refusing preexisting local container name collision.')
    if run(['docker','volume','inspect',vol],allowed_fail=True).returncode==0:
        raise RuntimeError('Refusing preexisting local Docker volume collision.')
    if run(['docker','network','inspect',net],allowed_fail=True).returncode==0:
        raise RuntimeError('Refusing preexisting local Docker network collision.')
    with tempfile.TemporaryDirectory(prefix='.iluma-city-browser-',dir=str(lab.parent)) as tmp:
        folder=Path(tmp);os.chmod(folder,0o700)
        archive=folder/'private-tagged.tar'
        envfile=folder/'keycloak.env'
        db_env=folder/'pg.env'
        try:
            print('[1/5] Import temporary local image tags from original encrypted-backup-derived TAR...')
            expected=make_local_tagged_archive(lab/'images'/'finance-and-keycloak-images.tar',archive,ids,tags)
            for tag in tags.values():
                if run(['docker','image','inspect',tag],allowed_fail=True).returncode==0:
                    raise RuntimeError('Refusing existing local Docker image tag collision.')
            created_tags=list(tags.values())
            run(['docker','image','load','--input',str(archive)],timeout=900)
            for name in ('keycloak','keycloak-postgres'):
                info=json.loads(run(['docker','image','inspect',tags[name]]).stdout)[0]
                actual=(info.get('Os'),info.get('Architecture'),
                        tuple((info.get('RootFS') or {}).get('Layers') or []))
                if actual!=expected[name]:
                    raise RuntimeError('Imported image fingerprint does not match archived image.')
            print('Keycloak + Postgres image configs and ordered RootFS layers: verified.')
            # Short-lived randomly generated test DB credentials, not production credentials.
            local_db_password=secrets.token_urlsafe(28)
            with db_env.open('x') as f:
                os.chmod(db_env,0o600)
                f.write('POSTGRES_USER=postgres\nPOSTGRES_PASSWORD='+local_db_password+'\nPOSTGRES_DB=keycloak_db\n')
            with envfile.open('x') as f:
                os.chmod(envfile,0o600)
                for key,value in {
                    'KC_DB':'postgres',
                    'KC_DB_URL':'jdbc:postgresql://'+pg+':5432/keycloak_db',
                    'KC_DB_USERNAME':'postgres',
                    'KC_DB_PASSWORD':local_db_password,
                    'KC_HTTP_ENABLED':'true',
                    'KC_HOSTNAME':PUBLIC_KC,
                    'KC_HOSTNAME_STRICT':'true',
                    'KC_HEALTH_ENABLED':'true',
                    'JAVA_OPTS_KC_HEAP':'-XX:MaxRAMPercentage=65',
                }.items(): f.write(key+'='+value+'\n')
            print('[2/5] Create isolated Docker network and disposable Keycloak PG volume...')
            run(['docker','network','create','--internal','--driver','bridge',
                 '--label',MARKER,net]);created_net=True
            run(['docker','volume','create','--label',MARKER,vol]);created_vol=True
            created.append(pg)
            run(['docker','run','--detach','--pull=never','--name',pg,'--network',net,
                 '--network-alias',pg,'--label',MARKER,'--memory','512m',
                 '--env-file',str(db_env),'--mount',
                 'type=volume,source='+vol+',target=/var/lib/postgresql/data',
                 tags['keycloak-postgres']],timeout=90)
            for _ in range(60):
                q=run(['docker','exec',pg,'pg_isready','-U','postgres','-d','keycloak_db'],
                      timeout=10,allowed_fail=True)
                if q.returncode==0:break
                time.sleep(1)
            else:raise RuntimeError('Temporary local PostgreSQL did not become ready.')
            with (lab/'sql'/'keycloak-postgres-keycloak_db.dump').open('rb') as fd:
                try:
                    restored=subprocess.run(
                        ['docker','exec','-i',pg,'pg_restore','-U','postgres',
                         '-d','keycloak_db','--no-owner','--no-acl',
                         '--exit-on-error','--single-transaction'],
                        stdin=fd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                        timeout=240,check=False)
                except (OSError,subprocess.TimeoutExpired):
                    raise RuntimeError('Keycloak DB restore timed out (details withheld).') from None
            if restored.returncode:
                raise RuntimeError('Keycloak DB restore failed (raw SQL/logs withheld).')
            print('[3/5] Replace OIDC client redirect/origin ONLY in temporary restored DB...')
            psql(pg,client_policy_sql(realm,client),timeout=40)
            verify_client_policy(pg,realm,client)
            print('[4/5] Start Keycloak with ZERO published ports on internal-only bridge...')
            created.append(kc)
            run(['docker','run','--detach','--pull=never','--name',kc,
                 '--network',net,'--label',MARKER,'--memory','1400m',
                 '--env-file',str(envfile),
                 '--mount','type=bind,source='+
                 str(lab/'opt'/'iluma-finance'/'keycloak'/'themes')+
                 ',target=/opt/keycloak/themes,readonly',
                 tags['keycloak'],'start-dev'],timeout=90)
            ip=inspect_private_keycloak_ip(kc,net)
            print('Starting fixed-target 127.0.0.1 Keycloak TCP forwarder (no Docker port publishing)...')
            with LocalKeycloakForwarder(ip) as forwarder:
                thread=threading.Thread(target=forwarder.serve_forever,
                                        kwargs={'poll_interval':0.25},daemon=True)
                thread.start()
                try:
                    check_discovery(realm,kc)
                    print('[5/5] Start protected local browser callback (Ctrl+C for safe cleanup)...')
                    print('Open in local browser: '+PUBLIC_PAGE)
                    print('DO NOT use external IdP links or password-reset/email links in the lab.')
                    with BrowserServer(realm,client) as browser:
                        try:browser.serve_forever(poll_interval=0.5)
                        except KeyboardInterrupt:pass
                        print('Browser test completed:', 'PASS' if browser.authenticated else 'NOT CONFIRMED')
                finally:
                    forwarder.shutdown()
                    thread.join(timeout=5)
        finally:
            print('Cleaning ONLY ephemeral browser-lab containers, volume, network and temporary image tags...')
            for name in reversed(created):
                run(['docker','rm','--force',name],timeout=40,allowed_fail=True)
            if created_vol:
                run(['docker','volume','rm',vol],timeout=40,allowed_fail=True)
            if created_net:
                run(['docker','network','rm',net],timeout=40,allowed_fail=True)
            for tag in reversed(created_tags):
                run(['docker','image','rm',tag],timeout=30,allowed_fail=True)
            print('No Hetzner production containers, volumes or DNS were changed.')
            print('Temporary Docker resources removal requested; verify separately if needed.')
    return 0


if __name__=='__main__':
    try:sys.exit(main())
    except Exception as exc:
        print('LOCAL BROWSER KEYCLOAK LAB STOPPED: '+str(exc),file=sys.stderr)
        sys.exit(1)
