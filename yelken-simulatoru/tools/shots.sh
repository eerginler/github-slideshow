#!/bin/bash
# tools/shots.sh outdir name1 "query1" name2 "query2" ... : takes up to 3 screenshots at a time
export NODE_PATH=$(npm root -g); d=$1; shift
while [ $# -gt 0 ]; do for i in 1 2 3; do [ $# -gt 0 ] && { node "$(dirname "$0")/shot.mjs" "$d/$1.png" "$2" ${W:-1280} ${H:-720} > "$d/$1.log" 2>&1 & shift 2; }; done; wait; done
for f in "$d"/*.log; do echo "$(basename $f): $(grep -v 'GPU stall' $f | head -4 | cut -c1-600)"; done
