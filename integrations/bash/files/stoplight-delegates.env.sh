# stoplight-delegates.env.sh — site list of launchers that own the window's light.
#
# Installed by the tmuxtogo `bash` integration and sourced by hooks.sh when
# TTG_STOPLIGHT_DELEGATES is unset in the environment. Empty by default: nothing
# delegates, every command paints. To name launchers on this machine, export the
# list from your own ~/.bashrc (the environment always wins), for example:
#
#     export TTG_STOPLIGHT_DELEGATES='claude:pi:*mylauncher.sh*'
#
# Colon-separated glob patterns, matched against the whole command and the basename
# of its first word. Run `ttg_stoplight_status` to see what took effect. This file
# is replaced when the integration updates; do not edit it.
