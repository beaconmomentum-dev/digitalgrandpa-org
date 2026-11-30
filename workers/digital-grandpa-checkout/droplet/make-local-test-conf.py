# Builds a local nginx.conf from the STAGED production server block, changing only paths/ports.
import re,sys,os
src=os.path.dirname(os.path.abspath(__file__))
here=os.environ['NGINX_LOCAL_DIR']  # rig dir: pkg/root/usr/sbin/nginx, srv/v1/<12 files>, conf/, logs/, tmp/
prod=open(os.path.join(src,'files.digitalgrandpa.org.conf')).read()
rate=open(os.path.join(src,'porch-light-rate-limit.conf')).read()
blocks=re.findall(r'server \{.*?\n\}\n', prod, re.S)
tls=blocks[1]
tls=re.sub(r'\s*listen 443 ssl http2;[^\n]*\n\s*listen \[::\]:443 ssl http2;\n','\n    listen 127.0.0.1:8797;\n',tls)
tls=re.sub(r'\s*ssl_certificate[^\n]*\n','\n',tls)
tls=tls.replace('/var/log/nginx/',here+'/logs/').replace('/srv/porch-light-files/',here+'/srv/').replace('/etc/porch-light/secure-link-secret.conf',here+'/conf/secure-link-secret.conf')
conf=f"""pid {here}/tmp/nginx.pid;
error_log {here}/logs/error.log warn;
events {{ worker_connections 64; }}
http {{
  client_body_temp_path {here}/tmp/body; proxy_temp_path {here}/tmp/proxy; fastcgi_temp_path {here}/tmp/fcgi; uwsgi_temp_path {here}/tmp/uwsgi; scgi_temp_path {here}/tmp/scgi;
  access_log {here}/logs/access.log;
  sendfile on;
{rate}
{tls}
}}
"""
open(os.path.join(here,'conf','nginx.conf'),'w').write(conf)
secret=sys.argv[1]
open(os.path.join(here,'conf','secure-link-secret.conf'),'w').write(f'secure_link_md5 "$secure_link_expires$uri {secret}";\n')
