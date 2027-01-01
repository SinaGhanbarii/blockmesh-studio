#!/bin/bash
# BlockMesh Studio test kit. Run from this folder in an OpenFOAM terminal:  bash Allrun.sh
cd "$(dirname "$0")" || exit 1
command -v blockMesh >/dev/null || { echo "blockMesh not found: open your OpenFOAM terminal first."; exit 1; }
here=$(pwd); res="$here/results.txt"; pass=0; fail=0
echo "OpenFOAM ${WM_PROJECT_VERSION:-unknown}  $(date)" > "$res"
note() { echo "$*" | tee -a "$res"; }

# the cell values of a field in the last time folder, one per line
cells() {
  t=$(ls -d [1-9]* 2>/dev/null | sort -g | tail -1)
  [ -n "$t" ] && tr -d '\r' < "$t/$1" | awk '/^internalField/ {f=1; next} f && $0=="(" {v=1; next} v && /^\)/ {exit} v'
}

# volumes reported by checkMesh: a change in grading or geometry shows up here
volumes() { grep -E "Min volume|Total volume" log.all | sed -E 's/\.( |$)/ /g' | grep -oE "(Min|Max|Total) volume = [0-9.eE+-]+" | awk '{print $NF}'; }

for d in cases/*/; do
  name=$(basename "$d"); cd "$here/$d" || continue
  rm -rf log.all postProcessing [1-9]* volumes.txt
  why=""
  while read -r step; do
    echo "=== $step" >> log.all
    $step >> log.all 2>&1 < /dev/null || { why="'$step' failed"; break; }
  done < steps
  if [ -z "$why" ] && grep -qE "Failed [0-9]+ mesh checks" log.all; then why="checkMesh reported a failed check"; fi
  volumes > volumes.txt
  if [ -z "$why" ] && [ -f reference.txt ]; then
    paste reference.txt volumes.txt | awk 'NF!=2 {bad=1; next} {d=$2-$1; if (d<0) d=-d; s=$1<0?-$1:$1; if (d>1e-3*s) bad=1} END {exit bad}' || why="cell volumes differ from the reference mesh"
  fi
  info=""
  if [ -z "$why" ] && [ -f checks ]; then
    while IFS='|' read -r label kind want tol field a b; do
      if [ "$kind" = drop ]; then got=$(cells "$field" | awk -v a="$a" -v b="$b" 'NR==a+1 {x=$1} NR==b+1 {y=$1} END {if (x!="" && y!="") print x-y}')
      elif [ "$kind" = faces ]; then got=$(tr -d '\r' < constant/polyMesh/boundary | awk -v p="$field" '$1==p {f=1} f && $1=="nFaces" {sub(";","",$2); print $2; exit}')
      else got=$(cells "$field" | awk 'NR==1 || $1>m {m=$1} END {if (NR) print m-300}'); fi
      info="$info $label: got $got, expected $want."
      awk -v g="$got" -v w="$want" -v t="$tol" 'BEGIN {d=g/w-1; if (d<0) d=-d; exit !(g != "" && d<=t)}' || why="$label outside tolerance"
    done < checks
  fi
  if [ -z "$why" ]; then pass=$((pass+1)); note "PASS  $name$info"
  else fail=$((fail+1)); note "FAIL  $name: $why.$info"; grep -m3 -A12 "FOAM FATAL" log.all >> "$res"; fi
  cd "$here" || exit 1
done
note "$pass passed, $fail failed"
