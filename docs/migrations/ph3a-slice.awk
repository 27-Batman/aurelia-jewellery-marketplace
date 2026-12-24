# ph3a-slice.awk — cut PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql at its
# section banners so the pre-flight, the transactional migration and the
# post-flight can be run as three separate psql sessions.
#
# The artifact's own TRANSACTION BOUNDARIES block documents the exact commands:
#
#   awk -f ph3a-slice.awk -v a="SECTION A" -v b="SECTION D" <artifact.sql>
#
# `a` = section the slice STARTS at (its banner is printed, together with the
# `/*` line that opens its comment block), `b` = section the slice STOPS before
# (that section's opener is the last line withheld), so every slice is a
# complete, syntactically valid script.
#
#   a="SECTION 0" b="SECTION A"  -> Section 0   (pre-flight,  read-only)
#   a="SECTION A" b="SECTION D"  -> Sections A+B+C (BEGIN ... COMMIT)
#   a="SECTION D" b="SECTION E"  -> Section D   (post-flight, read-only)
#
# Section E (rollback) is deliberately not sliceable into a runnable command:
# it is commented out and inert.

hold != "" {
  if (index($0, " * SECTION ") == 1) {
    if (index($0, a)) { print "/*"; print; f = 1; hold = ""; next }
    if (f && index($0, b)) { exit }
    if (f) { print hold; print }
    hold = ""; next
  }
  if (f) print hold
  hold = ""
}
index($0, "/*") == 1 { hold = $0; next }
f { print }
