#!/usr/bin/env bash
# README lint for the GitHub landing page (item 351). Checks README.md and every docs/*.md:
#   anchors  a markdown link to #heading (same file or file.md#heading) that does not resolve,
#            GitHub's slug rules, duplicates get -1, -2 ...
#   links    a relative link, image or <img src> whose file does not exist
#   items    "item NNN" work item numbers (internal; a reader cannot follow them)
#   paths    host-specific paths of the machine this was written on (/workspace, ~/Projects, nathan)
#   length   README.md longer than README_MAX_LINES (default 400): the top page stays short
#   orphans  a docs/*.md page that README.md does not link to (directly)
# Advisory only (printed, never fails): "the page" wording count.
# Usage: scripts/readme-check.sh [-v]     README_CHECK_ROOT=<dir> README_MAX_LINES=<n> to override.
# Exit 0 only when every failing category is zero. Proof it fires and stays quiet:
# scripts/readme-check-selftest.sh.
set -uo pipefail
ROOT="${README_CHECK_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
MAX="${README_MAX_LINES:-400}"
VERBOSE=0; [ "${1:-}" = "-v" ] && VERBOSE=1
cd "$ROOT" || exit 2
[ -f README.md ] || { echo "readme-check: no README.md in $ROOT" >&2; exit 2; }

perl -CSDA -Mutf8 -e '
use strict; use warnings; use File::Basename; use File::Spec;
my ($max, $verbose) = @ARGV;
my @files = ("README.md", sort(glob("docs/*.md"), glob("docs/*/*.md")));
my (%anchors, %lines, %bad);
sub slug { my $t = shift;
  $t =~ s/!?\[([^\]]*)\]\([^)]*\)/$1/g; $t =~ s/<[^>]+>//g; $t =~ s/[`*~]//g;
  $t = lc $t; $t =~ s/[^\p{L}\p{N}_\- ]//g; $t =~ s/ /-/g; return $t; }
my %body;
for my $f (@files) {
  open my $h, "<:encoding(UTF-8)", $f or next; my @l = <$h>; close $h; $body{$f} = \@l; $lines{$f} = scalar @l;
  my ($fence, %seen) = (0);
  for (@l) {
    if (/^\s*(```|~~~)/) { $fence = !$fence; next } next if $fence;
    if (/^#{1,6}\s+(.*?)\s*#*\s*$/) { my $s = slug($1); my $n = $seen{$s}++; $anchors{$f}{$n ? "$s-$n" : $s} = 1; }
    while (/<a\s+(?:name|id)="([^"]+)"/g) { $anchors{$f}{$1} = 1 }
  }
}
sub bad { my ($k, $msg) = @_; push @{$bad{$k}}, $msg }
my %linked;
for my $f (@files) {
  my ($fence, $n) = (0, 0);
  for my $l (@{$body{$f}}) {
    $n++;
    if ($l =~ /^\s*(```|~~~)/) { $fence = !$fence; next } next if $fence;
    (my $nocode = $l) =~ s/`[^`]*`//g;
    my @targets;
    push @targets, $1 while $nocode =~ /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    push @targets, $1 while $nocode =~ /<(?:img|a)\b[^>]*?\b(?:src|href)="([^"]+)"/g;
    for my $t (@targets) {
      next if $t =~ m{^(?:https?:|mailto:|data:|//)};
      my ($path, $frag) = split /#/, $t, 2; $path //= "";
      if ($path eq "") { bad("anchors", "$f:$n  #$frag") unless defined $frag && $anchors{$f}{$frag}; next }
      my @seg; for my $s (split m{/}, (dirname($f) eq "." ? $path : dirname($f) . "/$path")) { next if $s eq "" || $s eq "."; if ($s eq ".." && @seg) { pop @seg } else { push @seg, $s } }
      my $dest = join "/", @seg;
      $linked{$dest} = 1 if $f eq "README.md";
      if (!-e $dest) { bad("links", "$f:$n  $t"); next }
      if (defined $frag && $dest =~ /\.md$/) {
        bad("anchors", "$f:$n  $t") unless $anchors{$dest}{$frag};
      }
    }
    bad("items", "$f:$n  $1") while $l =~ /\b(items? \d{2,3}[a-z]?)\b/gi;
    bad("paths", "$f:$n  $1") while $l =~ m{(/workspace\b|~/Projects|/Users/\w+|\bnathan\b)}gi;
  }
}
bad("length", "README.md has $lines{q{README.md}} lines, limit $max") if $lines{"README.md"} > $max;
for my $f (grep { m{^docs/} } @files) { bad("orphans", "$f is not linked from README.md") unless $linked{$f} }
my $thepage = 0;
for my $f (@files) { for (@{$body{$f}}) { $thepage++ while /\bthe page\b/gi } }
my $fail = 0;
printf "readme-check: %d file(s), README.md %d lines (limit %d)\n", scalar(@files), $lines{"README.md"}, $max;
for my $k (qw(anchors links items paths length orphans)) {
  my @b = @{$bad{$k} // []}; my $c = scalar @b; $fail = 1 if $c;
  printf "  %-8s %d\n", $k, $c;
  if ($verbose || $c <= 5) { print "      $_\n" for @b } else { print "      $_\n" for @b[0..4]; print "      ... (-v for all)\n" }
}
print "  advisory: \"the page\" wording x$thepage (not a failure)\n";
print $fail ? "readme-check: FAIL\n" : "readme-check: ok\n";
exit $fail;
' "$MAX" "$VERBOSE"
