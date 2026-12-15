-- throwaway xmpp server for debugging xmppcord, filled in by prosody.sh. plain text and no tls:
-- it only listens on localhost
pidfile = "@STATE@/prosody.pid"
data_path = "@STATE@/data"
log = { debug = "@STATE@/prosody.log", info = "*console" }
admin_socket = "@SOCKET@"
daemonize = false
admins = {}

modules_enabled = {
  "roster"; "saslauth"; "tls"; "disco"; "carbons"; "pep"; "private"; "vcard4"; "vcard_legacy";
  "version"; "uptime"; "time"; "ping"; "register"; "mam"; "csi_simple"; "smacks"; "bookmarks";
  "blocklist"; "http"; "websocket"; "posix"; "admin_shell";
}
modules_disabled = { "s2s" }

c2s_require_encryption = false
allow_unencrypted_plain_auth = true
authentication = "internal_hashed"
storage = "internal"
archive_expires_after = "never"
default_archive_policy = true

c2s_ports = { 5222 }
http_ports = { 5280 }
http_interfaces = { "127.0.0.1" }
https_ports = {}
consider_websocket_secure = true
cross_domain_websocket = true
http_cors_override = { websocket = { enabled = true; origins = { "*" } } }

VirtualHost "localhost"

-- group chats, with their own archive so history loads when a room is opened
Component "conference.localhost" "muc"
  modules_enabled = { "muc_mam" }
  muc_log_by_default = true
  muc_log_expires_after = "never"

-- file uploads (xep-0363), served at http://upload.localhost:5280/file_share/
Component "upload.localhost" "http_file_share"
  http_file_share_size_limit = 50 * 1024 * 1024
  http_file_share_expires_after = -1
