#!/bin/sh
# Stand-in for Google Chrome in tests: records its arguments, then stays open
# until it is quit, like a Chrome window would.
printf '%s\n' "$@" >> "${JSD_FAKE_CHROME_LOG:-/dev/null}"
trap 'exit 0' TERM INT
while true; do sleep 1; done
