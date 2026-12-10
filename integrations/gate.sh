# Run by the runner (and testlib) in front of every detect.sh, in the same shell. It
# turns the manifest's `requires:` and `applies:` into the `not-applicable` answer so
# no integration has to handle either itself. Not a part of any one integration.
for t in $TTG_INT_REQUIRES; do
  command -v "$t" >/dev/null 2>&1 || { echo not-applicable; echo "requires: $t is not installed"; exit 0; }
done
if [ -n "$TTG_INT_APPLIES" ]; then
  ( eval "$TTG_INT_APPLIES" ) >/dev/null 2>&1 || { echo not-applicable; echo "applies: $TTG_INT_APPLIES is false here"; exit 0; }
fi
