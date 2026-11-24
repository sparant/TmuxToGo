# webtmux stoplight hooks (bash) — HOST side
#
# Sets a per-window tmux variable @wt_working:
#   1 = a command is running   -> green
#   0 = back at the prompt      -> red
#
# IMPORTANT: this file must be *sourced* from an interactive bash shell,
# not executed. The DEBUG trap / PROMPT_COMMAND / functions have to be
# installed into the live shell environment. In ~/.bashrc add:
#
#     [[ -f /path/to/webtmux/install_stoplight_hooks_bash.sh ]] && \
#         source /path/to/webtmux/install_stoplight_hooks_bash.sh
#
# The code lives in integrations/bash/files/hooks.sh (the same code the launcher's
# `bash` integration installs on a machine); this file only points it at this
# checkout's scripts/stoplight-delegates.env.sh and sources it. Everything it
# documents (WT_STOPLIGHT_SUPPRESS, WT_STOPLIGHT_DELEGATES, wt_stoplight_status)
# is described at the top of that file.

__wt_root="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
WT_STOPLIGHT_SITE_FILE="$__wt_root/scripts/stoplight-delegates.env.sh"
# shellcheck disable=SC1091
source "$__wt_root/integrations/bash/files/hooks.sh"
unset __wt_root WT_STOPLIGHT_SITE_FILE
