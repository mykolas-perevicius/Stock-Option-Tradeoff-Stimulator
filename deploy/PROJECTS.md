# Where to host the seven projects

**Start with free static hosting.** All seven browser versions run without an application server. Keep the simulator on its existing services if those meet your needs. A VPS makes sense if you want to run the simulator's Python and AI services yourself, need private server-side features or want control over operations. It also makes you responsible for outages, patches and recovery.

| Project | Tested source | Folder to publish | Free hosting fit |
|---|---|---|---|
| Education_Playground | gh-pages · 43cc170 | Branch root on GitHub Pages, staged exports/education on a dedicated host | GitHub Pages preserves the expected project path |
| HyperLogLog | codex/interactive-demo · 0f4ed23 | hll-web/docs | Either Pages service |
| EQ-Script | codex/eq-lab · 82da5ee | EQ-Script/docs | Either, DSP runs in the browser |
| mnist_project | codex/draw-a-digit · 00fe4c2 | mnist_project/docs | Either, includes trained weights |
| Browser-Hand-Tracking-Example-Game-of-Life- | Browser-Hand-Tracking-Experiments, codex/playable-demo · fcfae08 | exports/life | Cloudflare Pages for explicit camera policy, GitHub Pages also works over HTTPS |
| dialog-editor | master · da5b2de | exports/dialog | Either after a Rust build in CI or on a development machine |
| estate-studio-playbook | main · 4926ad8 | estate-studio-playbook/docs | Either for the web edition, subject to usage terms |

GitHub Pages can publish a branch root or its docs folder. For other output directories publish the staged files using a Pages workflow. Cloudflare Pages can use each output folder or a direct upload. GitHub Pages has limited header control and usage restrictions including commercial hosting. Check the providers' current terms and quotas for your use.

## Run the same local commands

Start with the simulator gateway running. From the kit repository root, create a separate working directory. The examples use local TLS names so no public DNS changes are needed. For public use substitute your own DNS names pointing at the gateway. Keep the shell variables for all sections. Use fresh directories on each build.

```sh
kit="$PWD/deploy"
mkdir -p "$HOME/site-builds"
cd "$HOME/site-builds"
base=https://github.com/mykolas-perevicius
```

**Headers for every project.** Caddy serves HTTPS, sends `Cache-Control: no-cache` so browsers can revalidate stable filenames, and sets `X-Content-Type-Options: nosniff`. It serves JavaScript modules as JavaScript and .wasm as `application/wasm`. The default static policy disables camera and microphone. Only the Life command enables same-origin camera access. There is no need for cross-origin isolation for these builds. Keep HTML and mutable file names revalidating, including model weights, Wasm and matching JS glue. Long immutable caching is safe only for content-hashed assets. When using a Pages provider, keep its defaults where appropriate or set custom headers with Cloudflare Pages' _headers file.

### Education Playground

The published Next.js and book export expects /Education_Playground/ in asset and course URLs. Preserve the prefix and add a root entry point. Some links still point to the original public GitHub Pages address. No Python, notebook execution or Next.js build is needed for this published snapshot. In a fresh clone the favicon request and two provider analytics paths lack matching files. Stage the bundled icon and empty local analytics scripts to keep tracking off and avoid failed requests.

```sh
git clone --depth 1 -b gh-pages "$base/Education_Playground.git" edu-pages
mkdir -p exports/education/Education_Playground
git -C edu-pages archive HEAD | tar xf - -C exports/education/Education_Playground
cp exports/education/Education_Playground/_next/static/media/favicon.*.ico exports/education/Education_Playground/favicon.ico
for feature in insights speed-insights; do
  mkdir -p "exports/education/_vercel/$feature"
  printf '// Analytics disabled on this host.\n' >"exports/education/_vercel/$feature/script.js"
done
printf '%s\n' '<!doctype html><meta charset=utf-8><meta http-equiv="refresh" content="0;url=/Education_Playground/"><a href="/Education_Playground/">Open lessons</a>' >exports/education/index.html
"$kit/add-site" learn.localhost --static exports/education
```

### HyperLogLog

Main contains C demonstrations. The browser version is on the interactive branch. It serves regular JavaScript without compiling C or Wasm.

```sh
git clone --depth 1 -b codex/interactive-demo "$base/HyperLogLog.git" hll-web
"$kit/add-site" count.localhost --static hll-web/docs
```

### EQ Lab

No build. Files are selected locally. Web Audio playback may require a click. No microphone permission or server-side Python is needed.

```sh
git clone --depth 1 -b codex/eq-lab "$base/EQ-Script.git"
"$kit/add-site" eq.localhost --static EQ-Script/docs
```

### Draw a Digit

No build or training step. Serve the whole folder including weights.js (about 4 MB before compression). Drawing uses pointer input.

```sh
git clone --depth 1 -b codex/draw-a-digit "$base/mnist_project.git"
"$kit/add-site" digits.localhost --static mnist_project/docs
```

### Game of Life

The requested repository URL returned 404. The matching project is now under Browser-Hand-Tracking-Experiments. Use the playable branch for a board that also works without a camera. No bundler is needed. Stage just the HTML, CSS and modules so the Git directory stays private.

```sh
git clone --depth 1 -b codex/playable-demo "$base/Browser-Hand-Tracking-Experiments.git" hand-demo
mkdir -p exports/life
cp hand-demo/index.html hand-demo/style.css hand-demo/*.js hand-demo/*.mjs exports/life/
"$kit/add-site" life.localhost --static exports/life --camera
```

Use HTTPS and `Permissions-Policy: camera=(self), microphone=()`. The user must still grant permission. Optional tracking downloads MediaPipe Tasks Vision JS and Wasm from cdn.jsdelivr.net and model data from storage.googleapis.com. A restrictive CSP must permit those dependencies, worker creation and Wasm compilation. Avoid adding COEP without testing third-party resources.

### Dialog Editor

Build the Rust application before uploading. The supplied public/index.html is only a loader. Use the wasm-bindgen CLI version matching Cargo.lock. Rust 1.91 and wasm-bindgen 0.2.105 were used here. Keep the generated snippets directory beside the glue and Wasm files. A strict script CSP would also need to allow the inline loader and Wasm compilation.

```sh
git clone --depth 1 -b master "$base/dialog-editor.git"
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.105 --locked
(cd dialog-editor && cargo build --locked --release --target wasm32-unknown-unknown)
mkdir -p exports/dialog/wasm
cp dialog-editor/public/index.html exports/dialog/
wasm-bindgen --target web --out-dir exports/dialog/wasm --out-name dialog-editor dialog-editor/target/wasm32-unknown-unknown/release/dialog-editor.wasm
"$kit/add-site" dialog.localhost --static exports/dialog
```

### Estate Studio

The web export is checked in. No Node server, desktop wrapper or special permission is needed. To regenerate after source changes use Node 20+ and run `npm ci && npm run build` in the clone.

```sh
git clone --depth 1 -b main "$base/estate-studio-playbook.git"
"$kit/add-site" estate.localhost --static estate-studio-playbook/docs
```

## Optional public directory

```sh
"$kit/site-index" projects.localhost
"$kit/site-index" --refresh
"$kit/status"
```

This publishes the primary and managed project hostnames and their last observed reachability. Leave it disabled if any names should stay private. It excludes manual snippets, directory pages, disk, memory and backup information. Use `"$kit/remove-site" projects.localhost` to undo it.
