#!/bin/sh
# Fix the ownership of the writable data directory before dropping privileges.
#
# Why this exists: the image runs as the unprivileged `reader` user, and the
# build-time `chown /data` is useless the moment `/data` is *mounted*. A bind
# mount (`./data:/data`) exposes the host directory's own uid/gid, which on Linux
# is almost always root:root — the chown baked into the image never applies to a
# mount, only to the image layer underneath it. Docker creates a *missing* bind
# source as root:root too, so the very common
#
#   docker compose up -d          # ./data does not exist yet
#
# lands on a root-owned `/data`, and the server then dies at boot with
#
#   EACCES: permission denied, open '/data/token.secret'
#
# because `loadOrCreateSecret` cannot write the signing key.
#
# Named volumes inherit the image's chown, so they were never affected — this
# only repairs bind mounts, and only the directory itself (not the whole tree),
# so a big library cache is not re-chowned on every restart.
#
# The entrypoint therefore stays root just long enough to take ownership of the
# single directory the server writes to, then `exec`s the server as `reader` so
# the long-running process keeps the unprivileged uid.
set -e

DATA_DIR="${DATA_DIR:-/data}"

validate_id() {
  case "$1" in
    ''|*[!0-9]*)
      echo "docker-entrypoint: $2 must be a non-negative integer, got '$1'" >&2
      exit 1
      ;;
  esac
}

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"

  if [ -n "${PUID:-}" ]; then
    validate_id "$PUID" "PUID"
    TARGET_UID="$PUID"
  else
    TARGET_UID="$(id -u reader)"
  fi

  if [ -n "${PGID:-}" ]; then
    validate_id "$PGID" "PGID"
    TARGET_GID="$PGID"
  else
    TARGET_GID="$(id -g reader)"
  fi

  if [ "$TARGET_UID" = "0" ] && [ "$TARGET_GID" = "0" ]; then
    exec "$@"
  fi

  TARGET_OWNER="${TARGET_UID}:${TARGET_GID}"
  CURRENT_OWNER="$(stat -c '%u:%g' "$DATA_DIR" 2>/dev/null || true)"
  DB_OWNER=""
  if [ -e "$DATA_DIR/reader.db" ]; then
    DB_OWNER="$(stat -c '%u:%g' "$DATA_DIR/reader.db" 2>/dev/null || true)"
  fi

  # Re-chown recursively only when the directory (or an existing database) belongs
  # to a different uid:gid (first boot on a bind mount, or switching PUID/PGID),
  # so a large cover cache is not walked on every restart. Failures are tolerated
  # (e.g. a read-only data mount or NFS/SMB) so the server can still report its own error.
  if [ "$CURRENT_OWNER" != "$TARGET_OWNER" ] || { [ -n "$DB_OWNER" ] && [ "$DB_OWNER" != "$TARGET_OWNER" ]; }; then
    chown -R "$TARGET_OWNER" "$DATA_DIR" 2>/dev/null || chown "$TARGET_OWNER" "$DATA_DIR" 2>/dev/null || true
  fi

  # Drop to the target uid:gid for the long-running process. `su-exec` is the
  # alpine-native equivalent of gosu; it sets uid/gid and exec's, so the server
  # keeps pid 1 and still receives SIGTERM (see main.ts shutdown handling).
  exec su-exec "$TARGET_OWNER" "$@"
fi

# Already non-root (e.g. `docker run --user`): just run the command.
exec "$@"
