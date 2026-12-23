#!/bin/sh
# A stand-in for ssh in the tests: no key and no network. Git runs it as "ssh <host>
# <command>" (GIT_SSH_COMMAND), and the command goes to a bare repository on the disk:
# $SSH_STANDIN_DIR/<owner>-<name>.git for git@github.com:owner/name.git.
# Without "tr": a small Git for Windows has none, and that of another one gets the ' wrong.
#   $SSH_STANDIN_DIR/slow    there: a push is on a server of its own, which goes on when the client is ended
for last; do :; done
verb=${last%% *}
name=$(printf '%s' "${last#* }" | sed -e "s/'//g" -e 's#^/##' -e 's#\.git$##' -e 's#/#-#')
at="$SSH_STANDIN_DIR/$name.git"
if [ "$verb" = git-receive-pack ] && [ -e "$SSH_STANDIN_DIR/slow" ]; then exec setsid -w git receive-pack "$at"; fi
exec git "${verb#git-}" "$at"
