#!/usr/bin/env bash
# Size budgets for the agents' instructions (make lint). CLAUDE.md loads in every session, a rule in
# .claude/rules/ only for the paths its frontmatter lists, a skill when its step comes up. Fails loud, naming the file.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

fail=0
err() {
	echo "claude-budget: $*" >&2
	fail=1
}

# budget <file> <max bytes> <what to do instead>
budget() {
	local size
	size=$(wc -c <"$1")
	if [ "$size" -gt "$2" ]; then
		err "$1 is $size bytes, over its budget of $2: $3"
	fi
}

if [ -f CLAUDE.md ]; then
	budget CLAUDE.md 12288 'move area rules to .claude/rules/ (CLAUDE.md, "Area rules")'
else
	err "CLAUDE.md is missing"
fi

shopt -s nullglob
rules=(.claude/rules/*.md)
[ ${#rules[@]} -gt 0 ] || err ".claude/rules/ has no rule files"
for f in "${rules[@]}"; do
	budget "$f" 6144 "split it into narrower rules, each with its own paths:"
	# the paths: list of the frontmatter, one "  - "<glob>"" per line
	globs=$(awk 'NR == 1 && $0 != "---" { exit } NR > 1 && $0 == "---" { exit }
		/^paths:/ { p = 1; next } p && /^ *- / { sub(/^ *- */, ""); gsub(/"/, ""); print; next } { p = 0 }' "$f")
	if [ -z "$globs" ]; then
		err "$f has no paths: frontmatter, so it would load in every session"
		continue
	fi
	while IFS= read -r g; do
		if [ -z "$(git ls-files -- ":(glob)$g" | head -n 1)" ]; then
			err "$f: paths entry \"$g\" matches no tracked file, so the rule never loads"
		fi
	done <<<"$globs"
done

for f in .claude/skills/*/SKILL.md; do
	budget "$f" 12288 "move trigger-specific sections to the skill's references/"
done

exit "$fail"
