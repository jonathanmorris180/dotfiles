source_if_exists () {
    if test -r "$1"; then
        source "$1"
    fi
}

BREW_PREFIX="$(brew --prefix)"

# Anthropic default model
export ANTHROPIC_MODEL="claude-opus-5-5"
export CLAUDE_CODE_DISABLE_AUTO_MEMORY=1
alias cc='claude --effort high --permission-mode auto' # default to high effort
# Codex alias
alias cx='codex'
alias oc='opencode'

# Stores DoorDash secrets
source_if_exists $HOME/.bash_profile

# This needs to be before p10k-instant-prompt or everything crashes (disabling for now as it breaks tmux plugins)
# Iris Autocomplete 
# eval "$(iris init zsh)" 

source_if_exists $HOME/.env.sh # Adds environment variables like DOTFILES generated from install.sh
# Enable Powerlevel10k instant prompt. Should stay close to the top of ~/.zshrc.
# Initialization code that may require console input (password prompts, [y/n]
# confirmations, etc.) must go above this block; everything else may go below.
source_if_exists "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh"

source_if_exists "$BREW_PREFIX/Caskroom/google-cloud-sdk/latest/google-cloud-sdk/completion.zsh.inc"
source_if_exists "$BREW_PREFIX/Caskroom/google-cloud-sdk/latest/google-cloud-sdk/path.zsh.inc"

# Path to your oh-my-zsh installation.
export ZSH="$HOME/.oh-my-zsh"
export ZSH_CUSTOM="$HOME/.oh-my-zsh/custom" # default

export PYENV_ROOT="$HOME/.pyenv"
[[ -d "$PYENV_ROOT/bin" ]] && export PATH="$PYENV_ROOT/bin:$PATH"
[[ -d "$PYENV_ROOT/shims" ]] && export PATH="$PYENV_ROOT/shims:$PATH"

pyenv() {
  unfunction pyenv
  eval "$(command pyenv init -)"
  pyenv "$@"
}

export MANPAGER="NVIM_DISABLE_AUTOSESSION=1 nvim +Man!"

if [ -d "$ZSH_CUSTOM/themes/powerlevel10k" ]; then
  ZSH_THEME="powerlevel10k/powerlevel10k" # if installed manually
fi
source_if_exists $BREW_PREFIX/share/powerlevel10k/powerlevel10k.zsh-theme # installed with brew

# Uncomment the following line if you want to disable marking untracked files
# under VCS as dirty. This makes repository status check for large repositories
# much, much faster.
# DISABLE_UNTRACKED_FILES_DIRTY="true"

# Which plugins would you like to load?
# Standard plugins can be found in $ZSH/plugins/
# Custom plugins may be added to $ZSH_CUSTOM/plugins/
# Example format: plugins=(rails git textmate ruby lighthouse)
# Add wisely, as too many plugins slow down shell startup.
if [ ! -d "${ZSH_CUSTOM:-$HOME/.oh-my-zsh/custom}/plugins/fzf-tab" ]; then
  # Install fzf-tab if not installed
  git clone "https://github.com/Aloxaf/fzf-tab" "${ZSH_CUSTOM:-$HOME/.oh-my-zsh/custom}/plugins/fzf-tab"
fi

plugins=(
    git
    web-search
    fzf-tab # Requires fzf to be installed - see https://github.com/Aloxaf/fzf-tab
)
if [ -d "$ZSH_CUSTOM/plugins/zsh-autosuggestions" ]; then
    plugins+=(zsh-autosuggestions) # For manual installation
fi
source_if_exists $BREW_PREFIX/share/zsh-autosuggestions/zsh-autosuggestions.zsh # brew installation

# Ensure Homebrew completions are in fpath before compinit
[[ -d "$BREW_PREFIX/share/zsh/site-functions" ]] && FPATH="$BREW_PREFIX/share/zsh/site-functions:${FPATH}"

# One compinit, once per day. The glob qualifier (#qN.mh+24) matches the
# dump file only if it is older than 24 hours. Fresh dump -> compinit -C
# (trust the cache, skip fpath scan + security audit). Stale/missing -> full compinit.
autoload -Uz compinit
if [[ -n ${HOME}/.zcompdump(#qN.mh+24) ]]; then
  compinit -i
else
  compinit -C
fi

skip_global_compinit=1
zstyle ':omz:update' mode disabled # run `omz update` to update manually
source_if_exists $ZSH/oh-my-zsh.sh

# Remote sessions - if someone connects to this machine (whatever machine hosts this file) via SSH then SSH_CONNECTION will be set automatically
if [[ -n $SSH_CONNECTION ]]; then
  export EDITOR='vim'
else
  export EDITOR='nvim'
fi

source_if_exists $BREW_PREFIX/opt/zsh-vi-mode/share/zsh-vi-mode/zsh-vi-mode.plugin.zsh
source_if_exists ${ZSH_CUSTOM:-$HOME/.oh-my-zsh/custom}/plugins/zsh-vi-man/zsh-vi-man.plugin.zsh # https://github.com/TunaCuma/zsh-vi-man

# see issue: https://github.com/jeffreytse/zsh-vi-mode/issues/4
function after_init() {
    # Set up fzf key bindings and fuzzy completion (new installation method - see https://github.com/junegunn/fzf?tab=readme-ov-file#setting-up-shell-integration)
    source_if_exists <(fzf --zsh)
    # created with $(brew --prefix)/opt/fzf/install after installing fzf (old installation method)
    source_if_exists ~/.fzf.zsh
    source_if_exists $ZSH_CUSTOM/plugins/zsh-fzf-history-search/zsh-fzf-history-search.plugin.zsh
}
zvm_after_init_commands+=(after_init)

ZVM_VI_INSERT_ESCAPE_BINDKEY=jk
ZVM_CURSOR_STYLE_ENABLED=false
ZVM_LINE_INIT_MODE=$ZVM_MODE_INSERT

autoload -Uz edit-command-line
bindkey -M vicmd "^v" edit-command-line # use Neovim for editing the current line

# Set personal aliases, overriding those provided by oh-my-zsh libs,
# plugins, and themes. Aliases can be placed here, though oh-my-zsh
# users are encouraged to define aliases within the ZSH_CUSTOM folder.
# For a full list of active aliases, run `alias`.
#
# Example aliases
# alias zshconfig="mate ~/.zshrc"
# alias ohmyzsh="mate ~/.oh-my-zsh"

# Maybe pull git aliases into own file at some point if needed
# Format: <commit-hash> <date-in-local-timezone>  <ref-names> <message> [<author>]
# g=git

# Useful aliases from oh-my-zsh
# ga='git add'
# gaa='git add --all'
# gb='git branch'
# gbD='git branch -D'
# gba='git branch -a'
# gbd='git branch -d'
# gc='git commit -v'
# gcb='git checkout -b'
# gco='git checkout'
# gd='git diff'
# gf='git fetch'
# gfa='git fetch --all --prune --jobs=10'
# gl='git pull'
# glods='git log --graph --pretty='\''%Cred%h%Creset -%C(auto)%d%Creset %s %Cgreen(%ad) %C(bold blue)<%an>%Creset'\'' --date=short'
# glol='git log --graph --pretty='\''%Cred%h%Creset -%C(auto)%d%Creset %s %Cgreen(%ar) %C(bold blue)<%an>%Creset'\'
# glola='git log --graph --pretty='\''%Cred%h%Creset -%C(auto)%d%Creset %s %Cgreen(%ar) %C(bold blue)<%an>%Creset'\'' --all'
# glols='git log --graph --pretty='\''%Cred%h%Creset -%C(auto)%d%Creset %s %Cgreen(%ar) %C(bold blue)<%an>%Creset'\'' --stat'
# glp='git log --pretty=format:"%C(yellow)%h %C(blue)%ad %C(red)%d %C(reset)%s %C(green)[%an]" --decorate --date=format-local:"%Y-%m-%d %H:%M:%S"'
# gm='git merge'
# gp='git push'
# 'gpf!'='git push --force'
# gpsup='git push --set-upstream origin $(git_current_branch)'
# grhh='git reset --hard'

git_checkout_history() {
  local count=0
  local i=1
  local seen=()
  local limit=${1:-5} # Default to 5

  while (( count < limit )); do
    local b=$(git name-rev --name-only --exclude='refs/tags/*' --exclude='refs/remotes/*' "@{-${i}}" 2>/dev/null)
    if [[ -z "$b" ]]; then
      ((i++))
      continue
    fi
    if (( ${seen[(Ie)$b]} )); then # Zsh subscript expression - I returns the index of the matching element, e is for pattern matching (wildcard)
      ((i++))
      continue
    fi
    echo "$b"
    seen+=("$b")
    ((count++))
    ((i++))
  done
}

function git_log_file() {
  echo "Enter the file path:"
  read file_path
  git log --follow --patch -- "$file_path"
}

function github_browse_file() {
  file=""
  vared -p "File name: " file # Uses zsh editor, which has its own vi mode (see `man zshzle`)
  local ref="$(git rev-parse --git-common-dir)/refs/remotes/origin/main"
  local default_branch=$([ -f "$ref" ] && echo -n main || echo -n master) # Only works if the default branch is main or master
  gh browse -c="$(git rev-parse origin/$default_branch)" "$file" # This way, we find a commit that's actually been pushed to the remote
}

function worktrunk_checkout_clone() {
  local current="$(git rev-parse --abbrev-ref HEAD)"
  branch="${current}-clone"
  vared -p "New branch name (creating from $current): " branch # Uses zsh editor, which has its own vi mode (see `man zshzle`)
  wt switch --create "$branch" --base=@
}

function git_checkout_clone() {
  local current="$(git rev-parse --abbrev-ref HEAD)"
  branch="${current}-clone"
  vared -p "New branch name (creating from $current): " branch # Uses zsh editor, which has its own vi mode (see `man zshzle`)
  git checkout -b "$branch"
}

function git_log_with_diff() {
  echo -n "Single day? (Y/n - defaults to y): "
  read -k 1 single
  [[ $single == $'\n' ]] && single='y' # read -k means that if the user hits enter, $single will be $'\n'
  if [[ "$single" == [Yy] ]]; then
    day=""
    vared -p "Date (YYYY-MM-DD) (local time): " day # Uses zsh editor, which has its own vi mode (see `man zshzle`)
    if ! [[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
      echo "Invalid date format. Expected YYYY-MM-DD."
      return 1
    fi
    next=$(date -j -v+1d -f "%Y-%m-%d" "$day" "+%Y-%m-%d")
    from="$day 00:00"
    to="$next 00:00"
  else
    from=""
    vared -p "From (YYYY-MM-DD HH:MM) (local time): " from
    to=""
    vared -p "To (YYYY-MM-DD HH:MM) (local time): " to
  fi
  git log --reverse --since="$from" --until="$to" --pretty=format:"%H" --date=human | xargs -I {} git show {}
}

function checkout_fzf() {
  git branch | fzf | xargs git checkout
}

worktrunk_switch_fzf() {
  local branch
  branch=$(git branch --format='%(refname:short)' | fzf) || return
  [ -n "$branch" ] && wt switch "$branch"
}

function merge_fzf() {
  git branch | fzf | xargs git merge
}

# Gets the latest author for every file in a dir
function get_authors() {
  local p

  if [[ -z "$1" ]]; then
    echo -n "Directory path: "
    read p
  else
    p="$1"
  fi

  git ls-files "$p" | while IFS= read -r f; do
    git log -1 --pretty=format:'%an <%ae>%n' -- "$f"
  done | sort -u
}

# Worktrunk aliases
alias ws='wt list'
alias wco='wt switch'
alias wcof='worktrunk_switch_fzf'
alias wcoc='worktrunk_checkout_clone'
alias wr='wt remove'
alias wm='wt merge --no-squash' # Note that this merges the current branch into the target, not the target into the current like `git merge`

alias glp='git log --pretty=format:"%C(yellow)%h %C(blue)%ad %C(red)%d %C(reset)%s %C(green)[%an]" --decorate --date=format-local:"%Y-%m-%d %H:%M:%S"'
alias gs='git status'
alias gca='git commit --amend --no-edit'
alias gcm='git commit -m'
alias gcof='checkout_fzf'
alias gcoc='git_checkout_clone'
alias gmf='merge_fzf'
alias pwb='git rev-parse --abbrev-ref HEAD'
alias gld='git_log_with_diff'
alias glf='git_log_file'
alias ghb='github_browse_file'
alias ghd='gh dash'

# Allows you to select from the most recent unique Git checkout targets from checkout history
# Instead of an alias, use a function when args are needed
gcoh() {
  local limit=${1:-10}  # default to 10 if no argument
  git_checkout_history "$limit" | fzf | xargs git checkout
}


# Size of all files and dirs in current dir (files are listed by the find command since du -ha doesn't seem to work well on Mac)
alias fs='du -h -d 1 2> /dev/null | sort -hr && find . -type f -maxdepth 1 -exec du -ah {} +'

# Get the locally installed SDKMAN! versions 
alias sdkls='ls ~/.sdkman/candidates/* | grep -v "current"'

# List all the tldr options
alias tldrf='tldr --list | fzf --preview "tldr {1} --color=always" --preview-window=right,70% | xargs tldr'

source_if_exists $BREW_PREFIX/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh

# fnm
eval "$(fnm env --use-on-cd --shell zsh)"

[[ ":$PATH:" =~ ":$HOME/.local/bin:/Applications/IntelliJ IDEA.app/Contents/MacOS:" ]] || export PATH="$HOME/.local/bin:/Applications/IntelliJ IDEA.app/Contents/MacOS:$PATH"

[[ ":$PATH:" =~ ":$HOME/bin:" ]] || export PATH="$HOME/bin:$PATH"

# For older versions of Go (1.11 and earlier) that don't support modules
[[ ":$PATH:" =~ ":$HOME/go/bin:" ]] || export PATH="$HOME/go/bin:$PATH"

# To customize prompt, run `p10k configure` or edit ~/.p10k.zsh.
[[ ! -f ~/.p10k.zsh ]] || source_if_exists ~/.p10k.zsh

# pulled from https://github.com/linkarzu/dotfiles-latest/blob/10ea8be847622f712f42b642fd043569d8e062fd/zshrc/zshrc-file.sh
install_xterm_kitty_terminfo() {
  # Attempt to get terminfo for xterm-kitty
  if ! infocmp xterm-kitty &>/dev/null; then
    echo "xterm-kitty terminfo not found. Installing..."
    # Create a temp file
    tempfile=$(mktemp)
    # Download the kitty.terminfo file
    # https://github.com/kovidgoyal/kitty/blob/master/terminfo/kitty.terminfo
    if curl -o "$tempfile" https://raw.githubusercontent.com/kovidgoyal/kitty/master/terminfo/kitty.terminfo; then
      echo "Downloaded kitty.terminfo successfully."
      # Compile and install the terminfo entry for my current user
      if tic -x -o ~/.terminfo "$tempfile"; then
        echo "xterm-kitty terminfo installed successfully."
      else
        echo "Failed to compile and install xterm-kitty terminfo."
      fi
    else
      echo "Failed to download kitty.terminfo."
    fi
    # Remove the temporary file
    rm "$tempfile"
  fi
}
install_wezterm_terminfo() {
  # Attempt to get terminfo for xterm-kitty
  if ! infocmp wezterm &>/dev/null; then
    echo "wezterm terminfo not found. Installing..."
    # Create a temp file
    tempfile=$(mktemp)
    # https://wezfurlong.org/wezterm/config/lua/config/term.html
    if curl -o "$tempfile" https://raw.githubusercontent.com/wez/wezterm/main/termwiz/data/wezterm.terminfo; then
      echo "Downloaded wezterm.terminfo successfully."
      # Compile and install the terminfo entry for my current user
      if tic -x -o ~/.terminfo "$tempfile"; then
        echo "wezterm terminfo installed successfully."
      else
        echo "Failed to compile and install wezterm terminfo."
      fi
    else
      echo "Failed to download wezterm.terminfo."
    fi
    # Remove the temporary file
    rm "$tempfile"
  fi
}
# Only check terminfo on first run; delete the flag file to re-trigger
if [[ ! -f "$HOME/.cache/zsh/.terminfo-installed" ]]; then
  install_xterm_kitty_terminfo
  install_wezterm_terminfo
  mkdir -p "$HOME/.cache/zsh"
  touch "$HOME/.cache/zsh/.terminfo-installed"
fi

# To support image.nvim
export DYLD_FALLBACK_LIBRARY_PATH="$BREW_PREFIX/lib:$DYLD_FALLBACK_LIBRARY_PATH"

# To get to zsh help pages
unalias run-help 2>/dev/null
autoload run-help
export HELPDIR=/usr/share/zsh/5.9/help
alias help=run-help # Bash-style help for builtins

nvim() {
  if [ -z "${TMUX:-}" ]; then
    command nvim "$@"
    return
  fi

  local session_id window_id runtime_dir socket_dir socket

  session_id="$(tmux display-message -p '#{session_id}' 2>/dev/null || true)"
  window_id="$(tmux display-message -p '#{window_id}' 2>/dev/null || true)"

  if [ -z "$session_id" ] || [ -z "$window_id" ]; then
    command nvim "$@"
    return
  fi

  runtime_dir="${XDG_RUNTIME_DIR:-${TMPDIR:-/tmp}}"
  socket_dir="${runtime_dir%/}/nvim-${USER}"
  mkdir -p "$socket_dir" # Use a stable dir, not mktemp, because we want a predictable socket path per tmux window.

  socket="${socket_dir}/${session_id}-${window_id}.sock"

  # If a socket file exists here but Neovim is not answering on it,
  # it is probably stale (for example after a crash), so remove it.
  if [ -S "$socket" ] && ! command nvim --server "$socket" --remote-expr '1' >/dev/null 2>&1; then
    rm -f "$socket"
  fi

  # If the socket already exists and is live, do not try to reuse it for a second Neovim in the same window
  if [ -S "$socket" ] && command nvim --server "$socket" --remote-expr '1' >/dev/null 2>&1; then
    command nvim "$@"
    return
  fi

  command nvim --listen "$socket" "$@"
}

# Set up Go PATH from GVM's default environment (lightweight — just env vars)
[[ -s "$HOME/.gvm/environments/default" ]] && source "$HOME/.gvm/environments/default"

# Lazy-load full GVM on first use
gvm() {
  unfunction gvm
  source "$HOME/.gvm/scripts/gvm"
  gvm "$@"
}

# Added by worktrunk (https://github.com/max-sixty/worktrunk) with `wt config shell install`
if command -v wt >/dev/null 2>&1; then eval "$(command wt config shell init zsh)"; fi

export SDKMAN_DIR="$HOME/.sdkman"
if [[ -d "$SDKMAN_DIR" ]]; then
  # Add installed candidate bins to PATH (lightweight glob)
  for dir in "$SDKMAN_DIR"/candidates/*/current/bin(N); do
    [[ ":$PATH:" != *":$dir:"* ]] && export PATH="$dir:$PATH"
  done
  # Lazy-load the full SDK on first `sdk` call
  sdk() {
    unfunction sdk
    source "$SDKMAN_DIR/bin/sdkman-init.sh"
    sdk "$@"
  }
fi


[[ ":$PATH:" =~ ":$HOME/Users/jonathanmorris/.lmstudio/bin:" ]] || export PATH="$HOME/.lmstudio/bin:$PATH" # LM Studio `lms`
[[ ":$PATH:" =~ ":$HOME/.omlx/bin:" ]] || export PATH="$HOME/.omlx/bin:$PATH"

if command -v direnv >/dev/null 2>&1; then eval "$(command direnv hook zsh)"; fi
export DIRENV_LOG_FORMAT="" # To silence the direnv verbose logging

# Load Google OAuth credentials from LastPass for Google Workspace MCP (lmcp = load MCP)
lmcp() {
  if [[ -n "$GOOGLE_OAUTH_CLIENT_ID" && -n "$GOOGLE_OAUTH_CLIENT_SECRET" ]]; then
    echo "GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are already set."
    return 0
  fi

  if [[ -z "$1" ]]; then
    echo "Usage: load_google_oauth_creds <email>"
    return 1
  fi

  if ! command -v lpass >/dev/null 2>&1; then
    echo "Error: lpass (LastPass CLI) is not installed or not in PATH."
    return 1
  fi

  local email="$1"
  local output
  output="$(lpass show "Google Workspace MCP OAuth Creds $email" --notes)" || {
    echo "Error: Failed to retrieve credentials from LastPass."
    return 1
  }

  local client_secret client_id
  client_secret="$(echo "$output" | grep '^Client Secret:' | sed 's/^Client Secret: //')"
  client_id="$(echo "$output" | grep '^Client ID:' | sed 's/^Client ID: //')"

  if [[ -z "$client_secret" || -z "$client_id" ]]; then
    echo "Error: Could not parse Client ID or Client Secret from LastPass output."
    return 1
  fi

  export GOOGLE_OAUTH_CLIENT_ID="$client_id"
  export GOOGLE_OAUTH_CLIENT_SECRET="$client_secret"
  export USER_GOOGLE_EMAIL="$email"
  echo "GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, and USER_GOOGLE_EMAIL exported successfully."
}


export PATH="$HOME/.local/bin:$PATH"
