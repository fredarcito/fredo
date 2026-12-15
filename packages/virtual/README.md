Fredo's virtual robot: the face in a browser tab, driven by the hub over WebSocket. Behaves like the board. Experimental: views and the dial of saved apps (`src/ui/`, provisional styles). The mailbox: a count on the head, puppy reactions to call your attention, and a list opened by tapping the head (`i` on the keyboard).

## App menu preview

Run `npm run dev -w @fredo/virtual` from the workspace root and open
[the 20-app demo](http://localhost:5174/?apps=20&lang=es). This preview uses
local sample data and skips the hub. Drag vertically or use the wheel, tap an
icon to open it, then swipe down or press Escape to return to the same rows.
Arrow keys move the selection and Enter opens it.

Without `?apps=20`, swipe up on the resting face to browse your saved apps.

## Simulator performance

Open [the benchmark](http://localhost:5174/?apps=20&lang=es&perf=1) and leave
the tab visible and untouched for about 20 seconds. Reload to repeat. The run
covers idle, morphing in both directions, four synthetic wheel sweeps, opening an
app, paging through all 20 samples and returning to the grid. Switching tabs
invalidates the run. Reduced motion skips the benchmark.

N counts consecutive requestAnimationFrame intervals within each phase. FPS is
callbacks per second over those intervals. The remaining columns show the
95th percentile, maximum and count above 33.5 ms. These numbers describe the
browser scheduler, not presented frames, input latency or board performance.
