#!/bin/sh
set -eu
cd "$(dirname "$0")"
blood build game.main --release --opt 3 --lto thin -o ./game
