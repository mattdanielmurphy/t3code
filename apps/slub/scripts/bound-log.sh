# Call while holding the writer's lock, before opening the log for append.
slub_bound_log() {
  local log="$1" bytes retained
  [[ -f "$log" && ! -L "$log" ]] || return 0
  bytes=$(/usr/bin/stat -f %z "$log") || return 1
  (( bytes > 4 * 1024 * 1024 )) || return 0
  retained=$(/usr/bin/mktemp "${log}.retained.XXXXXXXX") || return 1
  if /usr/bin/tail -c 2097152 "$log" | /usr/bin/tail -n +2 > "$retained"; then
    /bin/mv -f -- "$retained" "$log"
  else
    return 1
  fi
}
