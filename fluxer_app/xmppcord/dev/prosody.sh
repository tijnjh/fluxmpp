#!/usr/bin/env bash
# a throwaway prosody on localhost for debugging, with alice@localhost and bob@localhost (password
# "password") as contacts of each other. needs prosody installed (apt install prosody), and runs as
# you, not as the system service. state lives in fluxer_app/xmppcord/dev/.prosody; delete it to
# start over. sign in to the fork with alice@localhost: discovery maps localhost to this server
set -euo pipefail

dev="$(cd "$(dirname "$0")" && pwd)"
state="$dev/.prosody"
config="$state/prosody.cfg.lua"
# prosodyctl talks to the server over a unix socket, whose path has to stay short
socket="/tmp/xmppcord-prosody-$(id -u).sock"
mkdir -p "$state/data" "$state/certs"

sed -e "s|@STATE@|$state|g" -e "s|@SOCKET@|$socket|g" "$dev/prosody.cfg.lua" >"$config"

if ! prosodyctl --config "$config" shell 'server:version()' >/dev/null 2>&1; then
	prosody --config "$config" >"$state/console.log" 2>&1 &
	echo "prosody started (pid $!), logs in $state"
	for _ in $(seq 50); do
		prosodyctl --config "$config" shell 'server:version()' >/dev/null 2>&1 && break
		sleep 0.2
	done
fi

for user in alice bob; do
	prosodyctl --config "$config" register "$user" localhost password
done
node "$dev/befriend.mjs"
echo "ready: ws://localhost:5280/xmpp-websocket, alice@localhost and bob@localhost, password \"password\""
echo "stop it with: kill \$(cat $state/prosody.pid)"
