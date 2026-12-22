"""Release guard for the dedicated CITY HTTPS site. No secret values in argv or output."""
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time

HOST = 'city.iluma.gr'
PRIVATE = Path('/opt/iluma-city-private')
SITE_KEY = '0x4AAAAAADiD6SNdoOTmBf5Z'


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def write_atomic(path, data):
    info = path.stat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not path.is_symlink(),
            'Expected a root-owned regular file')
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        temp = Path(out.name)
        try:
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
            os.fchown(out.fileno(), info.st_uid, info.st_gid)
            os.fchmod(out.fileno(), stat.S_IMODE(info.st_mode))
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def provision(bulker=False):
    path = PRIVATE / '.env.city-settings'
    require(not path.is_symlink() and path.stat().st_uid == 0 and
            stat.S_IMODE(path.stat().st_mode) == 0o600, 'Invalid CITY settings permissions')
    secret = sys.stdin.buffer.read(257).strip()
    name = b'CITY_BULKER_AUTH_KEY' if bulker else b'CITY_TURNSTILE_SECRET'
    rule = rb'[0-9a-zA-Z_-]{20,128}' if bulker else rb'0x[0-9a-zA-Z_-]{20,128}'
    require(re.fullmatch(rule, secret), 'Missing or invalid production credential')
    existing = path.read_bytes()
    cleaned = re.sub(rb'(?m)^' + name + rb'=.*\n?', b'', existing)
    updated = cleaned.rstrip(b'\n') + b'\n' + name + b'=' + secret + b'\n'
    if updated != existing:
        write_atomic(path, updated)


def scopes(text):
    """Match complete directives and braces. Ignore quoted values, comments and variable braces."""
    token = re.compile(r'''#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\$\{[^}]*\}|\\.|[{};]''')
    stack = []
    servers = []
    start = 0
    for match in token.finditer(text):
        value = match[0]
        if value[0] == '#':
            if not text[start:match.start()].strip():
                start = match.end()
            continue
        if value not in ('{', '}', ';'):
            continue
        item = text[start:match.start()].strip()
        pos = start + len(text[start:match.start()]) - len(text[start:match.start()].lstrip())
        if value == '{':
            if item == 'server':
                servers.append([])
            stack.append(item)
        elif value == '}':
            require(stack, 'Unsupported nginx configuration')
            stack.pop()
        elif 'server' in stack:
            servers[-1].append((stack[stack.index('server')+1:], item, pos, match.end()))
        start = match.end()
    require(not stack, 'Incomplete nginx configuration')
    return servers


def patch(text):
    # Only the single-name CITY TLS virtual host and its front door.
    changes = []
    for entries in scopes(text):
        top = [line.split() for parents,line,_,_ in entries if not parents and line]
        names = [name.strip('"\'').lower() for d in top if d[0] == 'server_name' for name in d[1:]]
        if HOST not in names or not any(d[0]=='listen' and any(v=='443' or v.endswith(':443') for v in d[1:]) for d in top):
            continue
        require(names == [HOST], 'Refusing a shared CITY virtual host')
        for parents,line,start,end in entries:
            if parents and not (len(parents)==1 and re.fullmatch(r'location\s+(?:\^~\s+)?/',parents[0])):
                continue
            if re.fullmatch(r'auth_basic\s+(?!"?off"?$).+',line):
                changes.append((start,end))
    for start,end in reversed(changes):
        text = text[:start] + 'auth_basic off;' + text[end:]
    return text


def run(*args):
    return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=30).stdout


def response(path, direct=False, sign_in=False, position=None, proof=None):
    args = ['curl','-sS','--noproxy','*','--max-time','8','-w','\n%{http_code}']
    if sign_in or position:
        data = position or {'email':'city-release@example.invalid', 'password':'uncredentialed-probe'}
        args += ['-H','Content-Type: application/json','-H','Origin: https://'+HOST,
                 '--data',json.dumps(data)]
    if position:
        args += ['--include']
    if direct:
        args += ['-H','Host: '+HOST,'http://127.0.0.1:3006'+path]
    else:
        args += ['--resolve',HOST+':443:127.0.0.1','https://'+HOST+path]
    if proof:
        # Keep the short-lived probe cookie out of argv and logs on the host.
        config = b'cookie = "__Host-city-location=' + proof + b'"\n'
        raw = subprocess.run([*args,'--config','-'], input=config, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, check=True, timeout=30).stdout
    else:
        raw = run(*args)
    body,code = raw.rsplit(b'\n',1)
    return int(code),body


def validate(direct):
    code,body = response('/login',direct)
    require(code==200 and b'data-city-location' in body and SITE_KEY.encode() not in body
            and b'type="password"' not in body, 'Missing location check on login page')
    if direct:
        code,body = response('/api/auth/sign-in/email',direct,True)
        require(code==403 and json.loads(body).get('code')=='CITY_LOCATION_REQUIRED',
                'Missing sign-in location check')
    path = '/api/city/login-location'
    code,_ = response(path,direct,False,{'latitude':37.0344,'longitude':27.4305,'accuracy':25})
    require(code==403, 'Location outside Greece accepted')
    code,body = response(path,direct,False,{'latitude':37.9838,'longitude':23.7275,'accuracy':25})
    match = re.search(rb'(?im)^set-cookie:\s*__Host-city-location=([\w.-]+);([^\r\n]+)',body)
    require(code==200 and match and b'secure' in match[2].lower() and b'httponly' in match[2].lower(),
            'Missing secure location cookie')
    code,body = response('/login',direct,False,None,match[1])
    require(code==200 and SITE_KEY.encode() in body and b'type="password"' in body,
            'Missing Turnstile on approved login page')
    code,body = response('/api/auth/sign-in/email',direct,True,None,match[1])
    require(code==403 and json.loads(body).get('code')=='CITY_CHALLENGE_REQUIRED',
            'Incomplete sign-in verification')
    require(response('/api/city/financial',direct)[0]==401, 'Private API session guard missing')
    for path in ['/', '/home','/two-factor','/api/auth/get-session','/manifest.webmanifest','/city-sw.js','/favicon.ico','/city-icon/180?v=3','/city-icon/192?v=3']:
        require(response(path,direct)[0]==200,'CITY route unavailable: '+path)


def reload_nginx():
    run('nginx','-t')
    run('nginx','-s','reload')
    time.sleep(1)


def release():
    validate(True)
    status,_ = response('/')
    if status == 200:
        validate(False)
        return
    require(status==401, 'Unexpected CITY frontend response')
    config = run('nginx','-T')
    candidates = {}
    for raw in re.findall(rb'(?m)^# configuration file (/.+):$',config):
        path = Path(os.fsdecode(raw)).resolve()
        if Path('/etc/nginx') not in path.parents or path in candidates:
            continue
        old = path.read_bytes()
        if HOST.encode() not in old.lower():
            continue
        new = patch(old.decode()).encode()
        if new != old:
            candidates[path] = (old,new)
    require(len(candidates)==1,'Expected a unique enabled CITY TLS configuration with Basic Auth')
    path,(old,new) = next(iter(candidates.items()))
    with tempfile.NamedTemporaryFile(dir=PRIVATE,prefix='nginx-before-city-access-',delete=False) as f:
        f.write(old)
        print('CITY nginx backup:',f.name)
    require(path.read_bytes()==old,'Concurrent nginx edit')
    write_atomic(path,new)
    try:
        reload_nginx()
        validate(False)
    except BaseException:
        write_atomic(path,old)
        reload_nginx()
        raise


if __name__ == '__main__':
    os.umask(0o077)
    if sys.argv[1:] == ['provision']:
        provision()
    elif sys.argv[1:] == ['provision-bulker']:
        provision(bulker=True)
    elif sys.argv[1:] == ['release']:
        release()
        print('CITY gate, Turnstile, private API and PWA routes verified')
    else:
        raise SystemExit('Expected provision, provision-bulker or release')
