/**
 * webpack.config.js
 * location: form-rep/frontend/webpack.config.js
 * ─────────────────────────────────────────────────────────────────────────────
 * This config lives inside the `frontend` Django app.
 * It reads from  ./src/index.js
 * and writes to  ./static/frontend/main.js   ← Django collectstatic picks this up
 *
 * Your existing scripts stay exactly as-is:
 *   npm run dev    →  webpack --mode development --watch
 *   npm run build  →  webpack --mode production
 *
 * No webpack-dev-server is used here — Django itself serves the HTML shell
 * (frontend/templates/frontend/index.html) and the compiled bundle.
 * API calls to /api/* hit Django directly (same origin, no proxy needed).
 *
 * MediaPipe WASM strategy
 * ───────────────────────
 * MediaPipe fetches its own .wasm / .bin model files at runtime via a
 * locateFile() URL factory.  We point that factory at the jsDelivr CDN so
 * Webpack never has to bundle the binary assets.
 * If you want fully offline / self-hosted assets, see the CopyWebpackPlugin
 * block at the bottom and update locateFile() in RepTracker.jsx accordingly.
 *
 * The `asyncWebAssembly` experiment is enabled so Webpack 5 can handle any
 * static `import` of a .wasm module that MediaPipe may emit internally.
 */

const path = require("path");
const CopyWebpackPlugin = require("copy-webpack-plugin");

const isDev = process.env.NODE_ENV !== "production";

module.exports = {
  // ── Mode ────────────────────────────────────────────────────────────────
  // Passed in via --mode flag in your npm scripts; this is the fallback.
  mode: isDev ? "development" : "production",

  // ── Entry ────────────────────────────────────────────────────────────────
  // Matches your existing src/index.js (note: .js not .jsx — keep as-is)
  entry: "./src/index.js",

  // ── Output ───────────────────────────────────────────────────────────────
  // Django's staticfiles system expects the bundle at:
  //   frontend/static/frontend/main.js
  // We write a single named chunk so the filename never changes — your
  // index.html <script> tag can hardcode "{% static 'frontend/main.js' %}".
  output: {
    path:       path.resolve(__dirname, "static", "frontend"),
    filename:   "main.js",            // fixed name — Django template references this
    publicPath: "/static/frontend/",  // tells Webpack where chunks are served from
    clean: {
      // Only wipe .js files; leave main.js.LICENSE.txt etc. alone until replaced
      keep: /\.(?!js$)/,
    },
  },

  // ── Experiments ──────────────────────────────────────────────────────────
  experiments: {
    asyncWebAssembly: true,  // Webpack 5 native WASM module support
  },

  // ── Resolve ──────────────────────────────────────────────────────────────
  resolve: {
    // Support both .js and .jsx imports without specifying the extension
    extensions: [".js", ".jsx"],
    fallback: {
      // MediaPipe manages its own WASM — no Node built-in polyfills needed
      fs:     false,
      path:   false,
      crypto: false,
    },
  },

  // ── Module rules ─────────────────────────────────────────────────────────
  module: {
    rules: [
      // ── JS / JSX ─────────────────────────────────────────────────────────
      // Matches your existing babel.config.json automatically (babel-loader
      // will find and merge it), plus the inline plugin list below.
      {
        test:    /\.(js|jsx)$/,
        exclude: /node_modules/,
        use: {
          loader: "babel-loader",
          options: {
            cacheDirectory: true,   // faster incremental --watch rebuilds
            presets: [
              [
                "@babel/preset-env",
                {
                  targets:  "defaults",
                  modules:  false,   // keep ESM so Webpack can tree-shake
                  // NOTE: remove useBuiltIns / corejs if you don't have
                  // core-js installed — add it with: npm i core-js@3
                },
              ],
              // React 17 classic runtime (matches your react@17 install)
              ["@babel/preset-react", { runtime: "classic" }],
            ],
            plugins: [
              // Matches your existing devDependency
              "@babel/plugin-proposal-class-properties",
            ],
          },
        },
      },

      // ── CSS ──────────────────────────────────────────────────────────────
      // Handles `import "./RepTracker.css"` inside JSX components.
      // Styles are injected into the page via a <style> tag at runtime.
      {
        test: /\.css$/,
        use: [
          "style-loader",
          {
            loader:  "css-loader",
            options: { sourceMap: isDev },
          },
        ],
      },

      // ── WASM binaries ────────────────────────────────────────────────────
      // Emitted as static assets so MediaPipe can fetch() them by URL.
      // Only fires if a .wasm is statically imported; CDN strategy skips this.
      {
        test: /\.wasm$/,
        type: "asset/resource",
        generator: {
          filename: "wasm/[name][ext]",   // → static/frontend/wasm/*.wasm
        },
      },

      // ── MediaPipe .bin model files ───────────────────────────────────────
      {
        test: /\.bin$/,
        type: "asset/resource",
        generator: {
          filename: "models/[name][ext]", // → static/frontend/models/*.bin
        },
      },

      // ── Images / fonts ───────────────────────────────────────────────────
      {
        test: /\.(png|svg|jpg|jpeg|gif|ico|woff2?)$/,
        type: "asset/resource",
      },
    ],
  },

  // ── Plugins ──────────────────────────────────────────────────────────────
  plugins: [
    // NOTE: HtmlWebpackPlugin is intentionally omitted.
    // Your HTML is managed by Django's template engine:
    //   frontend/templates/frontend/index.html
    // Django injects the bundle via {% load static %} / {% static %} tags,
    // so Webpack must NOT regenerate or overwrite the HTML file.

    // ── Optional: self-host MediaPipe WASM instead of using CDN ─────────
    // Uncomment this block and update locateFile() in RepTracker.jsx to:
    //   locateFile: (file) => `/static/frontend/mediapipe/pose/${file}`
    //
    // new CopyWebpackPlugin({
    //   patterns: [
    //     {
    //       from: path.resolve(__dirname, "node_modules/@mediapipe/pose"),
    //       to:   path.resolve(__dirname, "static/frontend/mediapipe/pose"),
    //       globOptions: {
    //         ignore: ["**/*.js", "**/package.json", "**/README*"],
    //       },
    //       noErrorOnMissing: true,
    //     },
    //   ],
    // }),
  ],

  // ── Optimisation ─────────────────────────────────────────────────────────
  optimization: {
    // With a single output file (main.js) and no webpack-dev-server,
    // aggressive chunk splitting would produce multiple files that your
    // Django template would need to explicitly list.
    // Keep it simple: one bundle, no runtime chunk splitting.
    //
    // If you later add multiple entry points or want long-term caching,
    // re-enable runtimeChunk + splitChunks and update index.html accordingly.
    splitChunks: false,
    runtimeChunk: false,
  },

  // ── Source maps ───────────────────────────────────────────────────────────
  // eval-source-map gives fast, accurate in-browser stack traces in dev.
  // source-map writes a separate .map file in production (safe to gitignore).
  devtool: isDev ? "eval-source-map" : "source-map",

  // ── Performance hints ─────────────────────────────────────────────────────
  performance: {
    // MediaPipe legitimately inflates the bundle; silence false-alarm warnings.
    hints:             isDev ? false : "warning",
    maxAssetSize:      6 * 1024 * 1024,   // 6 MB
    maxEntrypointSize: 6 * 1024 * 1024,   // 6 MB
  },
};
