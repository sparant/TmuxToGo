# tmuxtogo stoplight hooks (bash) — HOST side
#
# Sets a per-window tmux variable @ttg_working:
#   1 = a command is running   -> green
#   0 = back at the prompt      -> red
#
# IMPORTANT: this file must be *sourced* from an interactive bash shell,
# not executed. The DEBUG trap / PROMPT_COMMAND / functions have to be
# installed into the live shell environment. In ~/.bashrc add:
#
#     [[ -f /path/to/tmuxtogo/install_stoplight_hooks_bash.sh ]] && \
#         source /path/to/tmuxtogo/install_stoplight_hooks_bash.sh
#
# The code lives in integrations/bash/files/hooks.sh (the same code the launcher's
# `bash` integration installs on a machine); this file only points it at this
# checkout's scripts/stoplight-delegates.env.sh and sources it. Everything it
# documents (TTG_STOPLIGHT_SUPPRESS, TTG_STOPLIGHT_DELEGATES, ttg_stoplight_status)
# is described at the top of that file.

__ttg_root="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
TTG_STOPLIGHT_SITE_FILE="$__ttg_root/scripts/stoplight-delegates.env.sh"
# shellcheck disable=SC1091
source "$__ttg_root/integrations/bash/files/hooks.sh"
unset __ttg_root TTG_STOPLIGHT_SITE_FILE
