# Deployment runbook

The exact steps to put Eventora on the server, in order. Every script and file named here is in this repository and was rehearsed in
containers on a development machine ([`deploy/test/acceptance.sh`](test/acceptance.sh)). **Nothing here has been run on the real server yet.**

| What | Where on the server |
|---|---|
| Release (a Git checkout) | `/opt/eventora` |
| Release number, not secret | `/opt/eventora/.env` |
| Secrets, readable only by root | `/etc/eventora/app.env`, `db.env`, `migrate.env` |
| Backups, readable only by root | `/var/backups/eventora` |
| Database | Docker volume `eventora_db-data` |

Run the commands as your normal user with `sudo`. **Never run `docker compose down --volumes`: it deletes the database.**

## 1. Check the server

```bash
lsb_release -ds; uname -m; nproc; free -h; df -h /
sudo docker version --format '{{.Server.Version}}'; sudo docker compose version --short
nginx -v; sudo ufw status; sudo certbot certificates
sudo ss -ltnp | grep -E ':(80|443|3001)\s'
dig +short eventora.alibekkerimov.dev; curl -4 -s https://ifconfig.me; echo
```

Continue only if:

- The machine is `x86_64`, with at least 5 GB of free disk space.
- Docker is **28 or later**. Older versions can expose ports published on `127.0.0.1` to neighbours on the same network.
- Port 3001 is free. If not, choose another: see [Another port](#another-port).
- Certbot lists a certificate for `eventora.alibekkerimov.dev`, and UFW allows only SSH, 80 and 443.
- The two addresses at the end are the same. If not, Cloudflare's proxy (orange cloud) is on. Switch the record to "DNS only", because
  otherwise all visitors share one limit.

## 2. Get the release

Use the commit you approved. It has to be on GitHub first.

```bash
sudo git clone https://github.com/archila99/eventora.git /opt/eventora
cd /opt/eventora
sudo git checkout --detach APPROVED_COMMIT
sudo git log -1 --oneline
echo "EVENTORA_VERSION=$(sudo git rev-parse --short=12 HEAD)" | sudo tee .env
```

## 3. Create the secrets

In Resend, create a key named for production, with **Sending access** only and limited to `eventora.alibekkerimov.dev`. Keep click
tracking off for that domain. Then:

```bash
sudo deploy/create-env.sh
sudo ls -l /etc/eventora
```

The script asks for the key without showing it, generates every other secret, and writes three files with mode 600. Nothing reaches the
shell history or the screen. Save a copy of the three files in your password manager: a database backup does not contain them.

To change an ordinary setting later, run `sudoedit /etc/eventora/app.env`, then `sudo docker compose up -d app`.

## 4. Build and start PostgreSQL

```bash
sudo docker compose build app
sudo docker compose up -d --wait db
sudo docker compose logs db | tail -n 5
```

The first start creates the database `eventora` and the roles `eventora_migrator` and `eventora_app`. If it fails here, **before any real
data exists**, correct the cause, run `sudo docker compose down --volumes` this one time, and start again.

## 5. Apply the migrations

```bash
sudo docker compose run --rm migrate
```

The last line must be `Migrations applied. Application role "eventora_app" has data access only.`

## 6. Start the application

```bash
sudo docker compose up -d app
sudo docker compose ps
curl -s http://127.0.0.1:3001/api/health/db; echo
```

This repeats the migration step, which finds nothing to do, and starts the application only if that succeeded. Expect
`{"ok":true,"db":"connected"}`. The site is still reachable only from the server itself.

## 7. Create the administrator

```bash
sudo docker compose exec app node dist/cli/createAdmin.js
```

It asks for email, name and a password of at least 15 characters, which stays hidden. It works only once.

## 8. Configure Nginx

Find the file that Certbot already manages, keep a copy outside the folder that Nginx reads, and see which certificate paths it uses:

```bash
sudo grep -rl 'eventora.alibekkerimov.dev' /etc/nginx/sites-available/
SITE=/etc/nginx/sites-available/NAME_FROM_ABOVE
sudo cp "$SITE" /root/eventora-nginx-before.conf
sudo grep -E 'ssl_|letsencrypt' "$SITE"
```

Compare those paths with [`nginx/eventora.conf`](nginx/eventora.conf). If they are the same, install it:

```bash
sudo cp /opt/eventora/deploy/nginx/eventora.conf "$SITE"
ls -l /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

`sites-enabled` must contain a link to that file. If `nginx -t` complains, put the copy back:
`sudo cp /root/eventora-nginx-before.conf "$SITE"`.

**To launch before sign-up has bot protection,** close sign-up now. Everything else works, and visitors who try to register read that it is not open yet:

```bash
sudo cp /opt/eventora/deploy/nginx/eventora-signup-closed.conf /etc/nginx/snippets/
sudo nginx -t && sudo systemctl reload nginx
```

## 9. Check HTTPS

```bash
curl -sI http://eventora.alibekkerimov.dev/ | head -n 3
curl -sI https://eventora.alibekkerimov.dev/ | grep -iE '^HTTP|strict-transport|content-security'
curl -s https://eventora.alibekkerimov.dev/api/health/db; echo
sudo certbot renew --dry-run
```

From **another computer**, `curl -m 5 http://SERVER_ADDRESS:3001/` and `curl -m 5 http://SERVER_ADDRESS:5432/` must both fail.

In a browser, sign in as the administrator, reload `/admin`, then add the real venues and time slots. Nothing is inserted automatically.

## 10. Test real email

```bash
sudo docker compose exec app node dist/cli/testEmail.js
```

It asks for an address and sends one example code, `000000`, that belongs to no account. Check that it arrives, not in spam, from
`noreply@eventora.alibekkerimov.dev`. If sign-up is open, register once with a real address too.

## 11. Set up backups

Make the first backup by hand and prove that it can be restored:

```bash
sudo deploy/backup.sh
sudo deploy/restore-check.sh
```

`restore-check.sh` restores it in a temporary container without network access and must end with `This backup can be restored.` Then
switch on the nightly backup:

```bash
sudo cp deploy/systemd/eventora-backup.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now eventora-backup.timer
systemctl list-timers eventora-backup.timer
```

- **Retention:** 30 days, which is a proposal until the owner decides. To change it, run `sudo systemctl edit eventora-backup.service` and add
  `[Service]` and `Environment=EVENTORA_BACKUP_DAYS=14`.
- **A copy somewhere else:** these files are on the same disk as the database, so losing the server loses both. Copy them to another place
  regularly, for example from your own computer: `rsync -a --rsync-path='sudo rsync' SERVER:/var/backups/eventora/ ~/eventora-backups/`. That needs
  `sudo` without a password. They contain personal data and password hashes, so keep them encrypted and delete them after the same period.
- **OVHcloud's own backups** are pictures of the whole disk, kept by OVHcloud. They help after losing the server, but they are not taken with
  the database in mind, can't bring back a single moment of it, and don't replace these files.
- Run `sudo deploy/restore-check.sh` every month and after each PostgreSQL update.

## 12. Set up the health check

```bash
sudo deploy/check.sh
sudo cp deploy/systemd/eventora-check.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now eventora-check.timer
```

It checks the application, database, public address, containers, restarts, errors in the log, disk, memory and the age of the last backup
every 15 minutes. **It notifies nobody.** To see problems:

```bash
systemctl --failed
sudo journalctl -u eventora-check.service -n 30 --no-pager
sudo docker compose logs --since 1h app | grep '"level":"error"'
```

To be told when the whole server is down, let an outside service open `https://eventora.alibekkerimov.dev/api/health` regularly.

Finally, restart the server once with `sudo reboot` and run `sudo deploy/check.sh` again. Everything has to come back by itself.

## Updating

```bash
cd /opt/eventora
sudo deploy/backup.sh
cat .env                                  # note the current version for a rollback
sudo git fetch origin
sudo git checkout --detach APPROVED_COMMIT
echo "EVENTORA_VERSION=$(sudo git rev-parse --short=12 HEAD)" | sudo tee .env
sudo docker compose build app
sudo docker compose up -d app
sudo deploy/check.sh
```

The site is away for a few seconds. If a migration fails, the new version does not start and the site stays down: roll back.

## Going back

**The new version is faulty and added no migration** (`git diff --stat OLD NEW -- backend/prisma/migrations` prints nothing). The old image is still on the server:

```bash
sudo git checkout --detach OLD_VERSION
echo "EVENTORA_VERSION=OLD_VERSION" | sudo tee .env
sudo docker compose up -d app
```

**It added a migration, or data was damaged.** Do the same, but before the last command restore the backup made before the update:

```bash
sudo ls -l /var/backups/eventora
sudo deploy/restore.sh /var/backups/eventora/eventora-DATE.dump
```

The script asks for confirmation, restores into a new database, and only then swaps the two and starts the application. **Everything saved since that
backup is missing afterwards**, and everyone has to sign in again. The previous database stays on the server under the name the script prints.
Delete it when you no longer need it, because it counts as personal data: `sudo docker compose exec db dropdb -U postgres NAME`.

**The server is lost.** Follow steps 1 to 5 on a new one, but put your saved copies of the three settings files in `/etc/eventora` instead of running
`create-env.sh`. Then copy the backup and its `.sha256` file over and run `deploy/restore.sh`, and continue at step 8.

**Take the site offline** without losing anything: `sudo docker compose stop app`. Visitors see Nginx's error page.

## Other tasks

### Changing a password

For `eventora_app` or `eventora_migrator`, type the new password at the hidden prompt, then put the same one in the address in `app.env` or `migrate.env`:

```bash
sudo docker compose exec db psql -U postgres -c '\password eventora_app'
sudoedit /etc/eventora/app.env
sudo docker compose up -d app
```

Use only letters and digits, at least 32. For a new Resend key, change `RESEND_API_KEY` in the same way and then revoke the old key.

### Another port

Add `EVENTORA_PORT=3002` to `/opt/eventora/.env`, and change `127.0.0.1:3001` in both Nginx files. For `check.sh`, run
`sudo systemctl edit eventora-check.service` and add `[Service]` and `Environment=EVENTORA_PORT=3002`.

### Updating Node.js and PostgreSQL

Both versions are fixed in `Dockerfile` and `compose.yaml`, so security updates arrive only with a new release. Look for them every month. Stay on
PostgreSQL 16: a later main version can't read this volume and needs a dump and restore.
