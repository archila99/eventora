# Deployment runbook

The exact steps to put Eventora on the server, in order. Every script and file named here is in this repository and was rehearsed in
containers ([`deploy/test/acceptance.sh`](test/acceptance.sh)). The owner has deployed `b3c6ffc` with them.

| What | Where on the server |
|---|---|
| Release (a Git checkout) | `/opt/eventora` |
| Release number, not secret | `/opt/eventora/.env` |
| Secrets, readable only by root | `/etc/eventora/app.env`, `db.env`, `migrate.env` |
| Public key for encrypted backups | `/etc/eventora/backup-recipient.txt` |
| Backups, readable only by root | `/var/backups/eventora` |
| Encrypted copies, waiting to be fetched | `/var/backups/eventora-encrypted` |
| Erasure record, readable only by root | `/var/lib/eventora/erasures.txt` |
| Last week of replaced container logs | `/var/log/eventora` |
| Database | Docker volume `eventora_db-data` |

Run the commands as your normal user with `sudo`. **Never run `docker compose down --volumes`: it deletes the database.**

**Have ready:** the production Resend key, the Turnstile site key and secret key, and an email address for privacy questions that you
read and are willing to publish. The site does not start without all four.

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
  otherwise all visitors share one limit. Turnstile does not need the proxy.

## 2. Get the approved release

Use the commit you approved. It has to be on GitHub first.

```bash
sudo git clone https://github.com/archila99/eventora.git /opt/eventora
cd /opt/eventora
sudo git checkout --detach APPROVED_COMMIT
sudo git log -1 --oneline
echo "EVENTORA_VERSION=$(sudo git rev-parse --short=12 HEAD)" | sudo tee .env
```

## 3. Create the directories

```bash
sudo install -d -m 700 /etc/eventora /var/backups/eventora /var/lib/eventora /var/log/eventora
sudo groupadd --system eventora-backup
sudo install -d -m 2750 -g eventora-backup /var/backups/eventora-encrypted
sudo usermod -aG eventora-backup "$USER"
```

Members of `eventora-backup` can read the encrypted copies and nothing else. The change applies after you log in again.

## 4. Create the database and application secrets

```bash
sudo deploy/create-env.sh
```

The script generates every random secret itself and asks four questions, which are steps 5 to 8. It writes three files with mode 600 and never
overwrites one. Private answers are not shown and don't reach the shell history.

## 5. Resend key

*"Production Resend API key"*: a key named for production, with **Sending access** only and limited to `eventora.alibekkerimov.dev`. Keep click
tracking off for that domain. It becomes `RESEND_API_KEY`.

## 6. Turnstile site key

*"Turnstile site key"*: from the widget for the hostname `eventora.alibekkerimov.dev`, mode Managed. It becomes `TURNSTILE_SITE_KEY`. It is public: the
running application gives it to the page through `/api/config`, so the image is built without it and a new key needs only a restart.

## 7. Turnstile secret key

*"Turnstile secret key"*, hidden. It becomes `TURNSTILE_SECRET_KEY` and stays on the server. Cloudflare's test keys are refused.

## 8. Privacy contact

*"Email address for privacy questions"*: it becomes `PRIVACY_CONTACT_EMAIL` and is **shown to everybody** at `/privacy`. The sender address
`noreply@...` is refused, because nobody reads it.

Then check, and save a copy of the three files in your password manager. A database backup does not contain them.

```bash
sudo ls -l /etc/eventora
```

To change a setting later, run `sudoedit /etc/eventora/app.env`, then `sudo docker compose up -d app`.

## 9. Build and start PostgreSQL

```bash
sudo docker compose build app
sudo docker compose up -d --wait db
sudo docker compose logs db | tail -n 5
```

The first start creates an empty database `eventora` and the roles `eventora_migrator` and `eventora_app`. If it fails here, **before any real
data exists**, correct the cause, run `sudo docker compose down --volumes` this one time, and start again.

## 10. Apply the migrations

```bash
sudo docker compose run --rm migrate
```

The last line must be `Migrations applied. Application role "eventora_app" has data access only.`

## 11. Start the application

```bash
sudo docker compose up -d app
sudo docker compose ps
curl -s http://127.0.0.1:3001/api/health/db; echo
```

Expect `{"ok":true,"db":"connected"}`. If the container restarts again and again, `sudo docker compose logs app` names the setting that is missing.
The site is still reachable only from the server itself.

## 12. Create the administrator

```bash
sudo docker compose exec app node dist/cli/createAdmin.js
```

It asks for email, name and a password of at least 15 characters, which stays hidden. It works only once.

## 13. Configure Nginx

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

**Keep sign-up closed.** Eventora is a restricted demonstration until the [open points](../DEPLOYMENT.md#required-before-registration-opens-to-the-public) are settled. Everything else works, and visitors who try to register read that it is not open yet:

```bash
sudo mkdir -p /etc/nginx/snippets
sudo cp /opt/eventora/deploy/nginx/eventora-signup-closed.conf /etc/nginx/snippets/
sudo nginx -t && sudo systemctl reload nginx
```

**Access and error logs** contain IP addresses. Ubuntu keeps them for 14 days, which the privacy notice names. Check that this server does too: `daily` and `rotate 14`.

```bash
grep -E 'daily|weekly|rotate|maxage' /etc/logrotate.d/nginx
```

## 14. Check HTTPS and the secure session

```bash
curl -sI http://eventora.alibekkerimov.dev/ | head -n 3
curl -sI https://eventora.alibekkerimov.dev/ | grep -iE '^HTTP|strict-transport|content-security'
curl -s https://eventora.alibekkerimov.dev/api/health/db; echo
curl -s https://eventora.alibekkerimov.dev/api/config; echo
sudo certbot renew --dry-run
```

The policy must name `https://challenges.cloudflare.com` twice, and `/api/config` must show your site key and privacy contact, and nothing else.
From **another computer**, `curl -m 5 http://SERVER_ADDRESS:3001/` and `curl -m 5 http://SERVER_ADDRESS:5432/` must both fail.

In a browser, sign in as the administrator. The developer tools must show one cookie, `__Host-session`, marked Secure and HttpOnly. Reload `/admin`,
read `/privacy`, then add the real venues and time slots. Nothing is inserted automatically.

## 15. Test real email

```bash
sudo docker compose exec app node dist/cli/testEmail.js
```

It asks for an address and sends one example code, `000000`, that belongs to no account. Check that it arrives, not in spam, from
`noreply@eventora.alibekkerimov.dev`.

## 16. Test real Turnstile

Without a solved challenge nothing may be sent. This must answer `BOT_CHECK` and `400`:

```bash
curl -s -w ' %{http_code}\n' -H 'Origin: https://eventora.alibekkerimov.dev' -H 'Content-Type: application/json' \
  -d '{"email":"nobody@example.com"}' https://eventora.alibekkerimov.dev/api/auth/password/forgot
```

In a browser, open `/forgot-password`, wait for the check, and send the form for an address without an account: it must say "Check your email".

To test registration, or to let somebody you know sign up, open sign-up **for as long as that takes**:

```bash
sudo mv /etc/nginx/snippets/eventora-signup-closed.conf /root/
sudo nginx -t && sudo systemctl reload nginx
```

Register once with a real address, on a computer and on a phone. If it is refused, look for the reason, which is never a token:

```bash
sudo docker compose logs --since 10m app | grep bot_check
```

Then close it again, and check that this answers `503`:

```bash
sudo mv /root/eventora-signup-closed.conf /etc/nginx/snippets/
sudo nginx -t && sudo systemctl reload nginx
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://eventora.alibekkerimov.dev/api/auth/register
```

`wrong hostname` means that the widget or `TURNSTILE_HOSTNAME` names another site. `invalid-input-secret` means a wrong secret key.

## 17. Set up the nightly retention

```bash
sudo deploy/retention.sh
sudo cp deploy/systemd/eventora-retention.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now eventora-retention.timer
```

The first run must report four zeros. Every night at 02:30 it erases accounts that were closed 30 days ago, empties comments that were withdrawn or hidden 90 days ago, and
deletes audit records older than 12 months. It also replaces a container whose log is 28 days old, which takes the site away for a few seconds about once a month.

## 18. Set up nightly backups

Make the first backup by hand and prove that it can be restored:

```bash
sudo deploy/backup.sh
sudo deploy/restore-check.sh
```

`restore-check.sh` restores it in a temporary container without network access and must end with `This backup can be restored.` Then
switch on the nightly backup, at 03:15:

```bash
sudo cp deploy/systemd/eventora-backup.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now eventora-backup.timer
systemctl list-timers 'eventora-*'
```

Backups are compressed, checked and deleted after 30 days. The privacy notice names that period. Run `sudo deploy/restore-check.sh` every month and after each PostgreSQL update.

## 19. Set up encrypted copies on your Mac

Losing the server loses the backups on it too. There are three kinds, and none replaces another:

| Copy | Protects against | Limits |
|---|---|---|
| `/var/backups/eventora` on the server | Mistakes and damaged data | Same disk as the database |
| Encrypted copies on your Mac | Losing the server or the OVHcloud account | Only as new as your last fetch |
| OVHcloud's own backup of the whole disk | Losing the server | Kept by OVHcloud, taken without regard to the database, not checked from here |

**On your Mac,** turn on FileVault, then create the key. It is protected by a passphrase, and the server only ever gets the public half:

```bash
brew install age
mkdir -p -m 700 ~/Eventora-backups
age-keygen 2>/dev/null | age --encrypt --passphrase > ~/Eventora-backups/eventora-backup.agekey
age --decrypt ~/Eventora-backups/eventora-backup.agekey | age-keygen -y
```

**Save the key file and its passphrase in your password manager as well. Without them every copy is worthless.** The last command prints the public key, which begins with `age1`.

**On the server:**

```bash
sudo apt install age rsync
echo 'age1YOUR_PUBLIC_KEY' | sudo tee /etc/eventora/backup-recipient.txt
sudo deploy/backup.sh
```

**On your Mac,** in a checkout of this repository, fetch the copies and open the newest one:

```bash
deploy/fetch-backups.sh SSH_USER@SERVER:/var/backups/eventora-encrypted
cd ~/Eventora-backups
age --decrypt --identity eventora-backup.agekey --output eventora-DATE.dump eventora-DATE.dump.age
shasum -a 256 --check eventora-DATE.dump.sha256
rm eventora-DATE.dump
```

**Only when that says `OK` do you have an off-server backup.** Repeat the fetch every day, by hand or with `crontab -e`. It deletes copies after 30 days, and
complains if the newest is older than 26 hours.

## 20. Set up monitoring

```bash
sudo cp deploy/systemd/eventora-check.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now eventora-check.timer
```

It runs the health check every 15 minutes. **It notifies nobody.** To see problems:

```bash
systemctl --failed
sudo journalctl -u eventora-check.service -n 30 --no-pager
sudo docker compose logs --since 1h app | grep '"level":"error"'
```

To be told when the whole server is down, let an outside service open `https://eventora.alibekkerimov.dev/api/health` regularly.

## 21. Health check

```bash
sudo deploy/check.sh
```

It covers the application, database, public address, containers, restarts, errors in the log, disk, memory, both kinds of backup, and whether the retention periods are applied.
Then restart the server once with `sudo reboot` and run it again. Everything has to come back by itself.

## 22. Recovery and rollback

**The new version is faulty and added no migration** (`git diff --stat OLD NEW -- backend/prisma/migrations` prints nothing). The old image is still on the server:

```bash
sudo git checkout --detach OLD_VERSION
echo "EVENTORA_VERSION=OLD_VERSION" | sudo tee .env
sudo docker compose up -d app
```

Never go back to a version before the first deployment: it has no bot check and no erasure.

**Going back to `b3c6ffc`:** it doesn't ask for age and terms, so close sign-up first. It also doesn't know the record of withdrawn comments and would refuse it. If you need a restore too, run `deploy/restore.sh` with the newer version **before** you change the version. No migration lies between them.

**It added a migration, or data was damaged.** Do the same, but before the last command restore the backup made before the update:

```bash
sudo ls -l /var/backups/eventora
sudo deploy/restore.sh /var/backups/eventora/eventora-DATE.dump
```

The script asks for confirmation, restores into a new database and swaps the two while the site is closed. Before it opens the site, it **repeats every erasure** in
`/var/lib/eventora/erasures.txt` and applies the retention periods. It also withdraws again every comment that its author
withdrew. **Everything else saved since that backup is missing afterwards**, everyone has to sign in anew, and comments and events that an administrator hid since then are visible again: hide them once more.

The record is written every night, before each backup and at the start of a restore. If the database is lost completely, what was withdrawn since the last night is not in it.

If an erasure can't be repeated, the site stays closed. Solve the problem that the script names, then finish with:

```bash
sudo docker compose run --rm migrate
sudo cat /var/lib/eventora/erasures.txt | sudo docker compose run --rm -T maintenance node dist/cli/maintain.js --after-restore
sudo docker compose up -d app
```

The previous database stays on the server under the name the script prints. It holds personal data, including of people erased later, so delete it within 30 days:
`sudo docker compose exec db dropdb -U postgres NAME`. The health check reminds you.

**The server is lost.** On your Mac, decrypt the newest backup as in step 19, and the erasure record:

```bash
age --decrypt --identity eventora-backup.agekey --output erasures.txt erasures.txt.age
```

Follow steps 1 to 3 on the new server. Put your saved copies of the three settings files in `/etc/eventora` instead of running `create-env.sh`, and **first of all** put the record in place:
`sudo install -m 600 erasures.txt /var/lib/eventora/erasures.txt`. Continue with steps 9 and 10, copy the `.dump` and its `.sha256` file over, run `deploy/restore.sh`, and go on at step 13.
Erasures and withdrawn comments after your last fetch are not in that record. Repeat erasures from your correspondence. Finally delete the decrypted files.

**Restoring OVHcloud's own backup** puts the **whole server** back, including an old database, old secrets and an **old erasure record**. It passes by `restore.sh`, so erased people and withdrawn comments come back, and the
containers start by themselves. Prefer Eventora's backups. If there is no other way:

1. Before it, save the current record if the server can still be read: copy `/var/lib/eventora/erasures.txt` to your Mac. Otherwise decrypt the newest fetched `erasures.txt.age` as above.
2. As soon as the server is back: `cd /opt/eventora && sudo docker compose stop app`. Until then, the old data is on the site.
3. Put the newer record in place: `sudo install -m 600 erasures.txt /var/lib/eventora/erasures.txt`.
4. Check that `/opt/eventora/.env`, the Git checkout, the settings in `/etc/eventora` and the closed sign-up are the current ones.
5. Run `sudo deploy/backup.sh`, then `sudo deploy/restore.sh` with the file it saved. That repeats the erasures and withdrawals, ends old sessions and opens the site.
6. Repeat pending closures by hand with `close`: they are the lines in your copy that begin with `closing`, and are not taken over in this case. Also repeat corrections made since.
7. Delete the copy of the record on your Mac.

The record reaches back only 45 days. **Never restore an OVHcloud backup older than that:** nobody could tell any more who was erased since.

**Take the site offline** without losing anything: `sudo docker compose stop app`. Visitors see Nginx's error page.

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

`check.sh` must end without `FAIL`. An update doesn't touch Nginx, so sign-up stays as it was: check that it is still closed, as at the end of step 16.

The site is away for a few seconds. If a migration fails, the new version does not start and the site stays down: roll back.

The version with photo uploads also needs its Nginx block. Copy `location = /api/events/photos { … }` from `deploy/nginx/eventora.conf` into the
installed file, then run `sudo nginx -t && sudo systemctl reload nginx`.

## Demonstration events

```bash
sudo docker compose exec app node dist/cli/seedDemo.js --confirm demo
```

Adds fictional venues, artists and upcoming events, and changes nothing that exists. Run it again when the events are over. Nobody can sign in
as these artists. To remove an event, cancel or hide it as the administrator.

## Requests about personal data

`sudo deploy/account.sh` handles them. You sign in with your administrator account, then choose:

| Action | Effect |
|---|---|
| `review` | Shows what an account wrote, or every comment and event that contains a phrase |
| `close` | Nobody can sign in from now on. The personal data is erased after 30 days. Until then **Reactivate** on the Users page calls it off |
| `erase` | Erases the personal data now |
| `redact` | Removes the text of one comment or event for good |
| `export` | Saves a copy of what the database holds about a person in `/var/lib/eventora/exports`, which only root can read |
| `correct` | Changes a name or an email address. A new address signs out every device |

Deactivating on the Users page is something else: it can be undone and never leads to an erasure. Administrator accounts can't be handled here.
Answer without undue delay. UK law normally allows one month; check the ICO's guidance if you need longer.

### 1. Check who is asking

A sender's name and address can be forged, so a request alone proves nothing. Do this for **every** request:

1. Make a code: `openssl rand -hex 4`.
2. Send it to the address **stored in the account**, in a new message, not as a reply. Say what was asked for, and ask the person to send the code back if it was them.
3. Go on only when the code comes back from that address.

If the person no longer has that mailbox, ask for facts that only the owner is likely to know, such as the month they signed up and events they booked. Don't tell them which answers were right, don't confirm that an account exists,
and never ask for a password or an identity document. If you are not sure, refuse. Handing data to the wrong person is worse than a delay.

### 2. A copy of the data

```bash
sudo deploy/account.sh                      # export
sudo ls /var/lib/eventora/exports
sudo less /var/lib/eventora/exports/account-ID-TIME.json
```

The file holds the account, sessions, reservations, tickets, comments, events, own actions, and decisions about the account. It has no password hash, token, administrator's name or text by others. Still **read all of it**: a title, a comment or
a moderator's reason can name somebody else. Remove that before you send it.

Not in the file, so look yourself: emails in Resend, your correspondence, and web server logs, which can be searched only if the person tells you their IP address and the time.

Deliver it like this:

1. Copy it to your Mac over SSH: `ssh -t SSH_USER@SERVER 'sudo cat /var/lib/eventora/exports/FILE' > ~/Eventora-backups/FILE`, then `chmod 600` it. Check that it begins with `{`; delete a password prompt that `sudo` may have added.
2. Send it only to the address that returned the code. If the person can give you a second way to reach them, encrypt it with `age --passphrase` and send the passphrase that way. A passphrase in the same mailbox protects nothing.
3. Delete both files: `sudo rm /var/lib/eventora/exports/FILE` and the one on your Mac. The nightly maintenance deletes forgotten ones on the server after a week, but not on your Mac.

### 3. A correction

Use `correct`. For a new email address, first send a second code to the **new** address and wait for it to come back, because Eventora will treat it as verified. Afterwards write to the old address that it was changed.
The audit log records that a name or address was corrected, not the values. Comments and event texts are corrected by their authors, or removed with `redact`.

### 4. Closing or erasing

1. Use `review` with their address, then with their name in quotes. Text by others may name them too. Note the IDs of what has to go.
2. Use `close` or `erase`. It says how many events and tickets are affected and asks you to type the address again. An artist's upcoming events are cancelled, with simulated refunds.
3. Use `redact` for each text you noted.
4. Resend keeps its own record of sent emails. Look there too.
5. Answer the person. Mention that backups keep the old data for up to 30 days.

**After restoring a backup,** repeat corrections made since it was saved. Erasures, closures, removed texts and withdrawn comments repeat themselves.

## Reviewing unused and suspended accounts

An account is due for a review after **six months without use**, or six months after it was suspended. You do this by hand, for example every three months. Nothing is closed, deleted or emailed automatically. This only reads:

```bash
sudo docker compose exec -T db psql -U postgres -d eventora -c "
SELECT u.id, u.role, u.\"createdAt\"::date AS created, u.\"deletedAt\"::date AS suspended,
  (SELECT max(a.\"createdAt\")::date FROM \"AuditLog\" a WHERE a.\"userId\" = u.id AND a.action NOT IN ('LOGIN_FAILED', 'LOGIN_BLOCKED')) AS last_action
FROM \"User\" u WHERE u.role <> 'ADMIN' AND u.\"anonymisedAt\" IS NULL AND u.\"closureDueAt\" IS NULL
  AND (u.\"deletedAt\" < now() - interval '6 months' OR u.\"createdAt\" < now() - interval '6 months'
    AND NOT EXISTS (SELECT 1 FROM \"AuditLog\" a WHERE a.\"userId\" = u.id AND a.\"createdAt\" > now() - interval '6 months'
      AND a.action NOT IN ('LOGIN_FAILED', 'LOGIN_BLOCKED'))) ORDER BY u.\"createdAt\";"
```

An empty `last_action` means more than 12 months, because older records are deleted. Failed sign-ins don't count, because anybody can cause them. For each account:

1. **Decide whether it is still needed,** for example because of an upcoming event or tickets for one. If so, keep it. For a suspended account, decide whether the reason still holds: reactivate it, keep it, or go on.
2. **Write to the holder first,** by hand, from the privacy address to the address stored in the account. Say that the account hasn't been used, that you intend to close it, from which day, and that signing in or answering before then keeps it. Leave them a fair time, such as two weeks. Never ask for a password.
   A suspended person can't sign in, so ask for an answer.
3. **Look again on that day.** If they signed in or want to keep the account, keep it.
4. **Otherwise use `close`** in `deploy/account.sh`. The 30 days begin then, and **Reactivate** on the Users page still calls it off. After them the nightly maintenance erases the account, as for every closed one.

Keep a short note of the date and the decision, and delete the correspondence when it is no longer needed.

## Accounts from before the terms

The administrator and the test accounts were made before Eventora asked for age and terms, and nothing in the database marks them. After the update, before anybody goes on using a test account:

1. Find them on the Users page: every account created before the update.
2. Write to each holder at the stored address. Ask them to read `/terms` and `/privacy`, and to answer that they are 18 or over and accept the terms.
3. Keep the answer, with its date, as long as the account exists.
4. **Deactivate** an account on the Users page until the answer arrives, if its holder might use it before. This can be undone. If somebody is under 18 or declines, use `close`.

## Other tasks

### Changing a password

For `eventora_app` or `eventora_migrator`, type the new password at the hidden prompt, then put the same one in the address in `app.env` or `migrate.env`:

```bash
sudo docker compose exec db psql -U postgres -c '\password eventora_app'
sudoedit /etc/eventora/app.env
sudo docker compose up -d app
```

Use only letters and digits, at least 32. For a new Resend or Turnstile key, change it in `app.env` in the same way and then revoke the old key.

### Another port

Add `EVENTORA_PORT=3002` to `/opt/eventora/.env`, and change `127.0.0.1:3001` in both Nginx files. For `check.sh`, run
`sudo systemctl edit eventora-check.service` and add `[Service]` and `Environment=EVENTORA_PORT=3002`.

### Updating Node.js and PostgreSQL

Both versions are fixed in `Dockerfile` and `compose.yaml`, so security updates arrive only with a new release. Look for them every month. Stay on
PostgreSQL 16: a later main version can't read this volume and needs a dump and restore.
