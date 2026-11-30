#!/usr/bin/env bash
# STAGED - run on the droplet only after Bob's yes. Backs up before touching nginx. Idempotent.
set -euo pipefail
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p /root/nginx-backups && tar czf /root/nginx-backups/nginx-before-porch-light-$STAMP.tgz /etc/nginx
install -d -o deploy -g www-data -m 750 /srv/porch-light-files /srv/porch-light-files/v1
install -d -o root -g www-data -m 750 /etc/porch-light
# 1) put origin-cert.pem / origin-key.pem (Cloudflare Origin CA) in /etc/porch-light (key 0640 root:www-data)
# 2) write /etc/porch-light/secure-link-secret.conf from the .example (0640 root:www-data)
install -m 644 porch-light-rate-limit.conf /etc/nginx/conf.d/porch-light-rate-limit.conf
install -m 644 files.digitalgrandpa.org.conf /etc/nginx/sites-available/files.digitalgrandpa.org
ln -sf /etc/nginx/sites-available/files.digitalgrandpa.org /etc/nginx/sites-enabled/files.digitalgrandpa.org
nginx -t && systemctl reload nginx
# Rollback: rm /etc/nginx/sites-enabled/files.digitalgrandpa.org /etc/nginx/conf.d/porch-light-rate-limit.conf && nginx -t && systemctl reload nginx
