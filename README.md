# demo-tf-flatten-loops: Terraform `flatten()` & `for` loop visualizer

A small static page that steps through Terraform expressions like a debugger:
current line highlighted, loop variables and scope shown, and the data animating
from input → nested list → flattened list → `for_each` map.

Scenarios:

1. **Nested for + flatten + for_each**: the common "one resource per subnet" pattern.
2. **Simple for loop (with if)**: list and map `for` expressions, including filtering.
3. **How flatten() recurses**: deeply nested and empty lists.

Controls: `←` / `→` step, `Space` play/pause, `Home` / `End` jump, or drag the timeline.

## Run locally

Open `index.html` in a browser. There's no build step and no dependencies.

## GitHub Pages

Settings → Pages → Source: *Deploy from a branch* → `main` / `(root)`.
