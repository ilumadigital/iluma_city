from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch as mock

access = runpy.run_path(str(Path(__file__).parent.parent / 'deploy' / 'city-access.py'))
patch = access['patch']
config = '''
server {
    listen 443 ssl;
    server_name city.iluma.gr;
    auth_basic "CITY gate"; # only this directive changes
    auth_basic_user_file /etc/nginx/citygate;
    location / { proxy_pass http://127.0.0.1:3006; }
    location /events { auth_basic off; }
    location /private { auth_basic "separate"; }
}
'''


class CityGateTest(unittest.TestCase):
    def test_scoped(self):
        other = config.replace('city.iluma.gr','finance.iluma.gr')
        data = other + config + 'server { listen 80; server_name city.iluma.gr; return 301 https://$host$request_uri; }'
        expected = other + data[len(other):].replace('auth_basic "CITY gate";','auth_basic off;')
        self.assertEqual(patch(data), expected)
        self.assertEqual(patch(expected), expected)
        self.assertEqual(patch(other), other)
        self.assertEqual(patch(config.replace('443','80')),config.replace('443','80'))

    def test_front_door(self):
        data = '''server { listen [::]:443 ssl; server_name city.iluma.gr;
          # auth_basic "ignored";
          location ^~ / { add_header Test "foo } ; #"; auth_basic "Access"; }
          location /hidden { auth_basic "Other"; }
        }'''
        self.assertEqual(patch(data),data.replace('auth_basic "Access";','auth_basic off;'))
        with self.assertRaises(RuntimeError):
            patch(config.replace('city.iluma.gr','city.iluma.gr another.example'))
        with self.assertRaises(RuntimeError):
            patch(config[:-2])

    def test_rollback(self):
        # A failed post-reload probe must restore the exact original bytes before image rollback.
        with tempfile.TemporaryDirectory() as d:
            config_file = Path(d)/'city.conf'
            config_file.write_text(config)
            events = []
            def validate(direct):
                if not direct:
                    raise RuntimeError('Test failure')
            def reload_config():
                events.append(config_file.read_text())
            release=access['release']
            with mock.dict(release.__globals__, {
                'PRIVATE':Path(d), 'validate':validate,
                'run':lambda *args: b'# configuration file /etc/nginx/city.conf:\n',
                'response':lambda path:(401,b''), 'reload_nginx':reload_config,
                'write_atomic':lambda p,data:config_file.write_bytes(data)
            }), mock.object(Path,'read_bytes',lambda self:config_file.read_text().encode()):
                with self.assertRaisesRegex(RuntimeError,'Test failure'):
                    release()
            self.assertEqual(events,[patch(config),config])
            self.assertEqual(config_file.read_text(),config)


if __name__ == '__main__':
    unittest.main()
