#!/usr/bin/env node
/**
 * One-touch publish of the delivery-partner (rider) app to the download link
 * at marktcommerce.com/rider-app.
 *
 *   node scripts/publish-rider-app.mjs [options]
 *
 * It does, end to end:
 *   1. Builds the app on EAS (Android `preview` profile by default) and waits
 *      for it to finish.
 *   2. Reads the finished build's EAS artifact URL (the APK hosted on EAS).
 *   3. Writes that URL into the website repo at
 *      site/rider-app/download-url.txt, so /rider-app redirects straight to
 *      EAS instead of hosting a copy of the APK on Firebase.
 *   4. Rebuilds the site (npm run build:static) so dist/rider-app/ points at it.
 *   5. Deploys the site to Firebase Hosting.
 *
 * Nothing large is downloaded or uploaded: the ~140 MB APK stays on EAS and the
 * site just forwards to it. Each publish re-points the redirect at the newest
 * build's URL (EAS artifact URLs are per build, not a stable "latest" link).
 *
 * Options:
 *   --platform <android|ios>  Default android. iOS is not supported for a
 *                             download link (an .ipa can't be installed from a
 *                             URL -- use TestFlight); the script explains and
 *                             stops.
 *   --profile <name>          EAS build profile. Default "preview" (internal
 *                             APK, production API -- see eas.json).
 *   --web-repo <path>         Path to the markt-web checkout. Default
 *                             ../markt-web next to this repo.
 *   --skip-build              Don't build; publish the latest finished Android
 *                             build already on EAS.
 *   --yes                     Don't prompt for confirmation (CI/automation).
 *   --dry-run                 Do everything except the Firebase deploy.
 *
 * Prerequisites: logged in to EAS (`eas whoami`) and Firebase
 * (`firebase login`). Both CLIs are invoked through npx, so nothing to install.
 * Interactive: it confirms before the build and before the deploy unless
 * --yes is given.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIREBASE_PROJECT_ID = "marktcommerce-8c2b3";
const POLL_SECONDS = 20;

// --- args ------------------------------------------------------------------
function parseArgs(argv) {
  const opts = {
    platform: "android",
    profile: "preview",
    webRepo: resolve(ROOT, "..", "markt-web"),
    skipBuild: false,
    yes: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--platform") opts.platform = argv[++i];
    else if (a === "--profile") opts.profile = argv[++i];
    else if (a === "--web-repo") opts.webRepo = resolve(argv[++i]);
    else if (a === "--skip-build") opts.skipBuild = true;
    else if (a === "--yes" || a === "-y") opts.yes = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

function die(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

async function confirm(question, skip) {
  if (skip) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((res) => rl.question(`${question} [y/N] `, res));
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

// Run a command, inheriting stdio (interactive). shell:true so npx resolves to
// npx.cmd on Windows.
function run(cmd, args, cwd = ROOT) {
  console.log(`\n$ ${cmd} ${args.join(" ")}  (in ${cwd})`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: true });
  if (r.status !== 0) die(`\`${cmd} ${args.join(" ")}\` exited with ${r.status}`);
}

// Run a command and capture stdout (for JSON). stderr still streams so EAS
// warnings/spinners are visible.
function capture(cmd, args, cwd = ROOT) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", shell: true, stdio: ["ignore", "pipe", "inherit"] });
  if (r.status !== 0) die(`\`${cmd} ${args.join(" ")}\` exited with ${r.status}`);
  return r.stdout;
}

function parseJsonLoose(stdout, what) {
  // EAS sometimes prints a line or two before the JSON; find the first [ or {.
  const start = stdout.search(/[[{]/);
  if (start === -1) die(`Could not find JSON in ${what} output.`);
  try {
    return JSON.parse(stdout.slice(start));
  } catch (e) {
    die(`Could not parse ${what} JSON: ${e.message}`);
  }
}

const EAS = ["--yes", "eas-cli@latest"];
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function startBuild(opts) {
  console.log(`\n▸ Starting EAS build (${opts.platform}, profile "${opts.profile}")…`);
  const out = capture("npx", [
    ...EAS, "build",
    "--platform", opts.platform,
    "--profile", opts.profile,
    "--non-interactive", "--no-wait", "--json",
  ]);
  const data = parseJsonLoose(out, "eas build");
  const build = Array.isArray(data) ? data[0] : data;
  if (!build?.id) die("EAS build did not return a build id.");
  console.log(`  queued build ${build.id}`);
  return build.id;
}

async function waitForBuild(id) {
  console.log(`\n▸ Waiting for build ${id} to finish (polling every ${POLL_SECONDS}s)…`);
  for (;;) {
    const out = capture("npx", [...EAS, "build:view", id, "--json"]);
    const b = parseJsonLoose(out, "eas build:view");
    const status = String(b.status || "").toUpperCase();
    console.log(`  status: ${status}`);
    if (status === "FINISHED") return b;
    if (["ERRORED", "CANCELED"].includes(status)) {
      die(`Build ${status}. See https://expo.dev (build ${id}).`);
    }
    await sleep(POLL_SECONDS);
  }
}

function latestFinishedBuild(platform) {
  const out = capture("npx", [
    ...EAS, "build:list",
    "--platform", platform,
    "--status", "finished",
    "--limit", "1",
    "--json", "--non-interactive",
  ]);
  const list = parseJsonLoose(out, "eas build:list");
  if (!Array.isArray(list) || list.length === 0) die("No finished build found on EAS.");
  return list[0];
}

// Point the website at the EAS-hosted APK by writing the artifact URL into the
// site. The site build reads this file and redirects /rider-app to it, so no
// APK is ever downloaded here or served from Firebase.
function writeDownloadUrl(url, dest) {
  console.log(`\n▸ Pointing /rider-app at the EAS build…\n  ${url}\n  -> ${dest}`);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, `${url}\n`, "utf8");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.platform === "ios") {
    die(
      "iOS can't be published as a download link -- an .ipa can't be installed from a URL. " +
        "Distribute the iOS build through TestFlight (`eas submit --platform ios`) instead."
    );
  }
  if (opts.platform !== "android") die(`Unsupported platform: ${opts.platform}`);
  if (!existsSync(opts.webRepo)) die(`Website repo not found at ${opts.webRepo} (use --web-repo).`);
  if (!existsSync(join(opts.webRepo, "firebase.json"))) {
    die(`${opts.webRepo} doesn't look like the markt-web repo (no firebase.json).`);
  }

  console.log("Publish rider app → marktcommerce.com/rider-app");
  console.log(`  platform:  ${opts.platform}`);
  console.log(`  profile:   ${opts.profile}`);
  console.log(`  web repo:  ${opts.webRepo}`);
  console.log(`  mode:      ${opts.skipBuild ? "use latest finished build" : "new build"}${opts.dryRun ? " (dry run, no deploy)" : ""}`);

  // 1 + 2. Build (or reuse) and locate the APK.
  let build;
  if (opts.skipBuild) {
    build = latestFinishedBuild(opts.platform);
    console.log(`\n▸ Using latest finished build ${build.id}.`);
  } else {
    if (!(await confirm("Start a new EAS build now?", opts.yes))) die("Aborted before build.");
    const id = await startBuild(opts);
    build = await waitForBuild(id);
  }
  const apkUrl = build?.artifacts?.applicationArchiveUrl;
  if (!apkUrl) die("Finished build has no application archive URL.");

  // 3. Point the website's /rider-app redirect at the EAS artifact URL.
  const dest = join(opts.webRepo, "site", "rider-app", "download-url.txt");
  writeDownloadUrl(apkUrl, dest);

  // 4. Rebuild the site.
  run("npm", ["run", "build:static"], opts.webRepo);

  // 5. Deploy.
  if (opts.dryRun) {
    console.log("\n✓ Dry run: built the site pointing at the EAS build but skipped deploy.");
    console.log(`  Redirect target: ${apkUrl}`);
    console.log(`  Wrote: ${dest}`);
    return;
  }
  if (!(await confirm(`Deploy to Firebase Hosting (${FIREBASE_PROJECT_ID})?`, opts.yes))) {
    die("Aborted before deploy. The redirect URL is written and the site is built; rerun to deploy.");
  }
  run("npx", ["--yes", "firebase-tools", "deploy", "--only", "hosting", "--project", FIREBASE_PROJECT_ID], opts.webRepo);

  console.log("\n✓ Done. The rider app is live at:");
  console.log("  https://marktcommerce.com/rider-app");
}

main().catch((e) => die(e?.stack || String(e)));
