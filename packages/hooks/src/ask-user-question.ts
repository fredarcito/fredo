#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Says nothing. It used to answer AskUserQuestion before the terminal showed it, so the
// terminal had to wait; permission-request.ts now asks on Fredo at the same time. Kept
// because settings written by an earlier version still call it.
