# Host operations scripts

These run on the Coolify host, not inside the app image. They are kept here so
they are reviewable and recoverable; the app never calls them.

## zainbot-log-collect.sh

Docker's `json-file` log is deleted with its container, and the app container is
replaced on every deploy, so runtime evidence disappears several times a day.
This copies only the ZainBot container's output into a rotating, hard-capped
directory on the host. It changes no Docker daemon setting and reads no other
team's container.

Install:

```
install -m 755 scripts/ops/zainbot-log-collect.sh /usr/local/bin/zainbot-log-collect.sh
( crontab -l | grep -v zainbot-log-collect.sh; \
  echo '*/5 * * * * /usr/local/bin/zainbot-log-collect.sh >/dev/null 2>&1' ) | crontab -
```

Budget and failure behaviour:

- Files live in `/var/log/zainbot/app-YYYY-MM-DD.log`.
- A file rotates at 25 MB; the whole directory is capped at 200 MB (today's file
  included). Typical traffic is about 1 MB an hour, so a week fits with room.
- At the cap the oldest file is deleted. If the only file left is today's, the
  run appends one `log_retention_cap_hit` line to `collector.log` and writes
  nothing. Losing old logs is the intended failure; filling the disk is not.
- Zero matching containers (the deploy window) is a silent skip that changes
  nothing. More than one match is a skip with a marker rather than a guess.
- The newest file's last line is the resume boundary, so a run that dies after
  appending cannot double-write the next time.
