#!/bin/sh
# Container entry point.
#   (default)  run the sample evaluation, then serve the API + dashboard on $PORT
#   serve      serve only
#   demo       run the sample evaluation only and exit with its status
#   price-file run the file pricer, e.g.  docker run -v $PWD:/data IMAGE price-file --input /data/req.json
set -e

case "${1:-all}" in
  all)
    node dist/cli/demo.js
    exec node dist/server.js
    ;;
  serve) exec node dist/server.js ;;
  demo) exec node dist/cli/demo.js ;;
  price-file) shift; exec node dist/cli/price-file.js "$@" ;;
  *) exec "$@" ;;
esac
