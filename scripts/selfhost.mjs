#!/usr/bin/env node
// Installs, updates and checks a self-hosted OpenSES in your own AWS account.
//
//   pnpm selfhost setup     answer a few questions, then deploy (run it again to change an answer)
//   pnpm selfhost deploy    build and deploy with the saved answers
//   pnpm selfhost update    git pull, install, deploy
//   pnpm selfhost doctor    check the machine, the AWS account and the running instance
//   pnpm selfhost remove    take an instance down
//   pnpm selfhost dev       run it on this machine (Docker for Postgres)
//
// Answers live in `.env.<stage>` (not committed); secrets live in SST's secret store in your AWS
// account. Flags: --stage <name> (default production), and for an unattended setup --yes with
// --region, --host, --dns route53|cloudflare|none, --cert <arn>, --database rds|<postgres url>.
// No dependencies of its own: it borrows the AWS SDK and the Postgres driver from the workspace.

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    stage: { type: "string", default: "production" },
    yes: { type: "boolean", default: false },
    region: { type: "string" },
    host: { type: "string" },
    dns: { type: "string" },
    cert: { type: "string" },
    database: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});
const command = positionals[0] ?? "help";
const stage = flags.stage;
if (!/^[a-z][a-z0-9-]{0,30}$/.test(stage)) fail(`"${stage}" is not a usable stage name: lowercase letters, digits and dashes.`);
const configFile = path.join(root, `.env.${stage}`);
const docs = "docs/self-hosting.md";

// ── output ────────────────────────────────────────────────────────────────────────────────────
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = paint(1), dim = paint(2), green = paint(32), red = paint(31), yellow = paint(33), cyan = paint(36);
const say = (text = "") => console.log(text);
const step = (text) => say(`\n${bold(text)}`);
const ok = (text) => say(`  ${green("✓")} ${text}`);
const warn = (text) => say(`  ${yellow("!")} ${text}`);
const bad = (text) => say(`  ${red("✗")} ${text}`);
function fail(text) {
  console.error(`\n${red("✗")} ${text}\n`);
  process.exit(1);
}

// ── questions ─────────────────────────────────────────────────────────────────────────────────
// Lines are queued as they arrive, so answers can also be piped in (a terminal and a script behave the same).
let rl;
const lines = [], waiting = [];
let ended = false;
function readLine(prompt) {
  if (!rl) {
    rl = readline.createInterface({ input: process.stdin });
    rl.on("line", (line) => (waiting.length ? waiting.shift()(line) : lines.push(line)));
    rl.on("close", () => { ended = true; waiting.splice(0).forEach((w) => w(null)); });
  }
  process.stdout.write(prompt);
  if (lines.length) return Promise.resolve(lines.shift());
  if (ended) return Promise.resolve(null);
  return new Promise((resolve) => waiting.push(resolve));
}
async function ask(question, fallback = "") {
  if (flags.yes) return fallback;
  const line = await readLine(`  ${question}${fallback ? dim(` (${fallback})`) : ""}: `);
  if (line === null) fail("No answer was given (the input ended). Run it in a terminal, or pass --yes with flags: see docs/configuration.md.");
  if (!process.stdin.isTTY) say(line);
  return line.trim() || fallback;
}
async function choose(question, options, fallback) {
  if (flags.yes) return fallback;
  say(`  ${question}`);
  options.forEach((o, i) => say(`    ${bold(String(i + 1))}. ${o.label}${o.note ? dim(`  ${o.note}`) : ""}`));
  const preset = String(Math.max(1, options.findIndex((o) => o.value === fallback) + 1));
  for (;;) {
    const n = Number(await ask("Choose", preset));
    if (Number.isInteger(n) && options[n - 1]) return options[n - 1].value;
    say(`    Type a number from 1 to ${options.length}.`);
  }
}
async function confirm(question, fallback = true) {
  if (flags.yes) return true;
  const answer = (await ask(`${question} ${fallback ? "[Y/n]" : "[y/N]"}`)).toLowerCase();
  return answer ? answer.startsWith("y") : fallback;
}

// ── settings file ─────────────────────────────────────────────────────────────────────────────
function readConfig() {
  if (!existsSync(configFile)) return {};
  const out = {};
  for (const line of readFileSync(configFile, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}
/** Sets or removes (value null) keys, keeping every other line of the file as it is. */
function writeConfig(changes) {
  const lines = existsSync(configFile) ? readFileSync(configFile, "utf8").split("\n") : ["# OpenSES settings for this stage, written by `pnpm selfhost setup`. Not committed.", ""];
  for (const [key, value] of Object.entries(changes)) {
    const at = lines.findIndex((l) => new RegExp(`^\\s*${key}\\s*=`).test(l));
    if (value === null || value === undefined || value === "") {
      if (at >= 0) lines.splice(at, 1);
    } else if (at >= 0) lines[at] = `${key}=${value}`;
    else lines.splice(lines.at(-1) === "" ? lines.length - 1 : lines.length, 0, `${key}=${value}`);
  }
  writeFileSync(configFile, lines.join("\n").replace(/\n*$/, "\n"), { mode: 0o600 });
}

// ── running things ────────────────────────────────────────────────────────────────────────────
const stageEnv = () => ({ ...process.env, ...readConfig() });
function run(cmd, args, { env = process.env, cwd = root } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "inherit", env, cwd });
    child.on("close", (code) => resolve(code ?? 1));
    child.on("error", () => resolve(127));
  });
}
const capture = (cmd, args, env = process.env) => spawnSync(cmd, args, { encoding: "utf8", env, cwd: root });
const sstBin = path.join(root, "node_modules/.bin/sst");
const sst = (args, env = stageEnv()) => run(sstBin, [...args, "--stage", stage], { env });
function borrow(pkg, name) {
  return createRequire(path.join(root, pkg, "package.json"))(name);
}

function secrets() {
  const res = capture(sstBin, ["secret", "list", "--stage", stage], stageEnv());
  const names = new Set();
  for (const line of `${res.stdout ?? ""}`.split("\n")) {
    const m = /^([A-Za-z][A-Za-z0-9]*)=/.exec(line.trim());
    if (m) names.add(m[1]);
  }
  return names;
}
async function setSecret(name, value) {
  const res = capture(sstBin, ["secret", "set", name, value, "--stage", stage], stageEnv());
  if (res.status !== 0) fail(`Could not save the secret ${name}.\n${res.stderr || res.stdout}`);
}

// ── checks ────────────────────────────────────────────────────────────────────────────────────
function checkMachine() {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 22) fail(`OpenSES needs Node 22 or newer; this is ${process.versions.node}. Install it from https://nodejs.org and run this again.`);
  ok(`Node ${process.versions.node}`);
  if (!existsSync(sstBin)) fail("Dependencies are not installed. Run `pnpm install`, then this command again.");
  ok("Dependencies installed");
}

async function awsIdentity(region) {
  try {
    const { STSClient, GetCallerIdentityCommand } = borrow("packages/ses", "@aws-sdk/client-sts");
    const me = await new STSClient({ region }).send(new GetCallerIdentityCommand({}));
    return { account: me.Account, arn: me.Arn };
  } catch (err) {
    return { error: err?.message ?? String(err) };
  }
}
const noAws = (error) =>
  `No working AWS credentials in this shell (${error}).\n\n` +
  `  Give this terminal access to the AWS account OpenSES should live in, one of:\n` +
  `    aws configure                      (access key of an admin user)\n` +
  `    aws sso login && export AWS_PROFILE=<profile>\n` +
  `    export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…\n\n` +
  `  Then run the command again. More: ${docs}#aws-credentials`;

async function sesStatus(region) {
  try {
    const { SESv2Client, GetAccountCommand } = borrow("packages/ses", "@aws-sdk/client-sesv2");
    const account = await new SESv2Client({ region }).send(new GetAccountCommand({}));
    return { sandbox: !account.ProductionAccessEnabled, quota: account.SendQuota?.Max24HourSend };
  } catch (err) {
    return { error: err?.message ?? String(err) };
  }
}

async function testDatabase(url) {
  let sql;
  try {
    const postgres = borrow("packages/db", "postgres");
    sql = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} });
    const [row] = await sql`select current_setting('server_version') as version`;
    return { version: row.version };
  } catch (err) {
    return { error: err?.message ?? String(err) };
  } finally {
    await sql?.end({ timeout: 2 }).catch(() => {});
  }
}

function outputs() {
  try {
    return JSON.parse(readFileSync(path.join(root, ".sst/outputs.json"), "utf8"));
  } catch {
    return {};
  }
}
async function healthy(url, seconds) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(8000) });
      if (res.ok && (await res.json()).ok) return true;
    } catch {}
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 5000));
  }
}

// ── commands ──────────────────────────────────────────────────────────────────────────────────
async function setup() {
  say(`\n${bold("OpenSES setup")}  ${dim(`stage: ${stage}`)}`);
  say(dim("  Installs OpenSES in your AWS account. Run it again any time to change an answer."));
  const saved = readConfig();

  step("1. This machine");
  checkMachine();
  let region = flags.region ?? saved.OPENSES_AWS_REGION ?? process.env.AWS_REGION ?? "us-east-1";
  const me = await awsIdentity(region);
  if (me.error) fail(noAws(me.error));
  ok(`AWS account ${bold(me.account)}  ${dim(me.arn)}`);
  if (!(await confirm("Install OpenSES in this AWS account?"))) fail("Stopped. Switch AWS credentials (AWS_PROFILE) and run it again.");

  step("2. Region");
  say(dim("  Where OpenSES itself runs. The SES regions you send from are chosen later, in the dashboard."));
  region = await ask("AWS region", region);
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) fail(`"${region}" does not look like an AWS region (for example us-east-1 or eu-west-1).`);

  step("3. Address");
  const hadHost = flags.host ?? saved.OPENSES_HOST;
  let dns = flags.dns ?? (hadHost ? saved.OPENSES_DNS ?? "route53" : "aws");
  if (flags.host && !flags.dns) dns = "route53";
  dns = await choose(
    "Where should people open OpenSES?",
    [
      { value: "aws", label: "An address from AWS", note: "https://….cloudfront.net, nothing to set up; add your own later" },
      { value: "route53", label: "My own domain, DNS on Route 53 in this account", note: "certificate and record are created for you" },
      { value: "cloudflare", label: "My own domain, DNS on Cloudflare", note: "needs a Cloudflare API token" },
      { value: "none", label: "My own domain, DNS somewhere else", note: `needs a certificate first: ${docs}#dns-elsewhere` },
    ],
    dns,
  );
  let host = "", cert = "";
  const extra = {};
  if (dns !== "aws") {
    host = (await ask("Address, without https://", hadHost ?? "")).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host)) fail(`"${host}" is not a host name. Use something like mail.example.com.`);
    if (dns === "cloudflare") {
      if (!(process.env.CLOUDFLARE_API_TOKEN ?? saved.CLOUDFLARE_API_TOKEN)) {
        say(dim("  Create a token at https://dash.cloudflare.com/profile/api-tokens with the “Edit zone DNS” template for this domain."));
        const token = await ask("Cloudflare API token");
        if (!token) fail("A Cloudflare API token is needed for DNS on Cloudflare.");
        extra.CLOUDFLARE_API_TOKEN = token;
      }
      if (!(process.env.CLOUDFLARE_DEFAULT_ACCOUNT_ID ?? saved.CLOUDFLARE_DEFAULT_ACCOUNT_ID)) {
        const id = await ask("Cloudflare account id (right column of the domain's overview page)");
        if (id) extra.CLOUDFLARE_DEFAULT_ACCOUNT_ID = id;
      }
    }
    if (dns === "none") {
      cert = await ask("ARN of the validated ACM certificate in us-east-1", flags.cert ?? saved.OPENSES_CERT_ARN ?? "");
      if (!/^arn:aws:acm:us-east-1:\d{12}:certificate\//.test(cert)) fail(`That is not a certificate ARN from us-east-1. The steps are in ${docs}#dns-elsewhere`);
    }
  }

  step("4. Database");
  const names = secrets();
  let database = flags.database ? (flags.database === "rds" ? "rds" : "url") : saved.OPENSES_DATABASE ?? (names.has("DatabaseUrl") ? "url" : "rds");
  database = await choose(
    "OpenSES keeps its data in PostgreSQL.",
    [
      { value: "rds", label: "Create one in this AWS account", note: "Amazon RDS, smallest size, about $15 a month, daily backups" },
      { value: "url", label: "Use a PostgreSQL I already have", note: "Neon, Supabase, RDS, your own server: anything reachable over TLS" },
    ],
    database,
  );
  let databaseUrl = "";
  if (database === "url") {
    const given = flags.database && flags.database !== "rds" ? flags.database : "";
    if (names.has("DatabaseUrl") && !given && (await confirm("Keep the database address that is already saved?"))) {
      ok("Keeping the saved database");
    } else {
      databaseUrl = given || (await ask("Connection string (postgres://user:password@host/database?sslmode=require)"));
      if (!/^postgres(ql)?:\/\//.test(databaseUrl)) fail("A connection string starts with postgres://");
      if (/@(localhost|127\.0\.0\.1|\[?::1\]?)[:/]/.test(databaseUrl)) fail("That database is on this machine; AWS cannot reach it. Use a hosted one, or let setup create one.");
      const test = await testDatabase(databaseUrl);
      if (test.error) fail(`Could not connect to that database: ${test.error}\n  Check the address, the password, and that it accepts connections from the internet over TLS.`);
      ok(`Connected: PostgreSQL ${test.version}`);
    }
  }

  step("5. Ready");
  say(`  AWS account   ${me.account}`);
  say(`  Region        ${region}`);
  say(`  Address       ${host ? `https://${host}` : "an AWS address, shown at the end"}`);
  say(`  Database      ${database === "rds" ? "a new Amazon RDS PostgreSQL (db.t4g.micro)" : "your own PostgreSQL"}`);
  say(dim(`  The first deploy takes ${database === "rds" ? "about 15 minutes (the database is the slow part)" : "about 5 minutes"}.`));
  if (!(await confirm("Deploy now?"))) {
    rl?.close();
    return say("\n  Nothing was changed. Run `pnpm selfhost setup` when you are ready.\n");
  }
  rl?.close();

  writeConfig({ OPENSES_AWS_REGION: region, OPENSES_HOST: host || null, OPENSES_DNS: host ? dns : null, OPENSES_CERT_ARN: cert || null, OPENSES_DATABASE: database, ...extra });
  ok(`Settings saved to .env.${stage}`);
  // The key that seals DKIM keys and AWS secrets at rest is made once and never replaced: a new one
  // could not open what the old one sealed.
  if (!names.has("EncryptionKey")) {
    await setSecret("EncryptionKey", randomBytes(32).toString("base64"));
    ok("Encryption key created");
  } else ok("Encryption key already there, kept");
  if (database === "rds" && !names.has("DatabasePassword")) {
    await setSecret("DatabasePassword", randomBytes(24).toString("hex"));
    ok("Database password created");
  }
  if (databaseUrl) {
    await setSecret("DatabaseUrl", databaseUrl);
    ok("Database address saved");
  }
  await deploy();
}

async function deploy() {
  const config = readConfig();
  if (!existsSync(configFile)) fail(`No settings for the stage "${stage}" yet. Run \`pnpm selfhost setup${stage === "production" ? "" : ` --stage ${stage}`}\` first.`);
  if (!existsSync(sstBin)) fail("Dependencies are not installed. Run `pnpm install`, then this command again.");

  step("Building the dashboard");
  // Built without an API address: it talks to the address it is served from.
  const buildEnv = { ...process.env, ...config };
  delete buildEnv.VITE_API_URL;
  if ((await run("pnpm", ["--filter", "@openses/web", "exec", "vite", "build", "--logLevel", "error"], { env: buildEnv })) !== 0) fail("The dashboard did not build. The error is above.");
  ok("Dashboard built");

  step("Deploying to AWS");
  if ((await sst(["deploy"])) !== 0) fail(`The deploy stopped. The reason is above; common ones are explained in docs/troubleshooting.md. It is safe to run \`pnpm selfhost deploy\` again.`);

  const url = outputs().url;
  if (!url) return say("\n  Deployed. The address is in the output above.\n");
  writeConfig({ OPENSES_URL: url });
  step("Checking that it answers");
  if (await healthy(url, 240)) ok(`${url} is up`);
  else warn(`${url} did not answer yet. A new address can take a few minutes; try \`pnpm selfhost doctor\` shortly.`);

  const ses = await sesStatus(config.OPENSES_AWS_REGION ?? "us-east-1");
  say(`\n${green(bold("OpenSES is installed."))}\n`);
  say(`  Open  ${cyan(bold(url))}`);
  say("  The first person to open it creates the owner's login. Then the setup wizard connects");
  say("  AWS (choose “This server's role”), turns on your SES regions and adds your first domain.\n");
  if (ses.sandbox) {
    say(`  ${yellow("!")} Amazon SES in ${config.OPENSES_AWS_REGION} is still in the sandbox: it only sends to addresses you`);
    say("    verified. Ask AWS for production access (a day or so): docs/self-hosting.md#ses-sandbox\n");
  }
  if (config.OPENSES_DNS === "none" && outputs().cdn) {
    say(`  ${yellow("!")} Point your address at it: a CNAME record  ${config.OPENSES_HOST}  →  ${bold(outputs().cdn)}\n`);
  }
  say(dim(`  Keep a copy of your secrets somewhere safe:  npx sst secret list --stage ${stage}`));
  say(dim("  Update later with:  pnpm selfhost update\n"));
}

async function update() {
  step("Getting the latest version");
  if ((await run("git", ["pull", "--ff-only"])) !== 0) fail("`git pull` did not go through. Resolve that (local changes?), then run `pnpm selfhost update` again.");
  if ((await run("pnpm", ["install"])) !== 0) fail("`pnpm install` failed.");
  await deploy();
}

async function doctor() {
  say(`\n${bold("OpenSES doctor")}  ${dim(`stage: ${stage}`)}`);
  let problems = 0;
  const no = (text) => (problems++, bad(text));

  step("This machine");
  const major = Number(process.versions.node.split(".")[0]);
  major >= 22 ? ok(`Node ${process.versions.node}`) : no(`Node ${process.versions.node}: OpenSES needs 22 or newer`);
  const pnpm = capture("pnpm", ["--version"]);
  pnpm.status === 0 ? ok(`pnpm ${pnpm.stdout.trim()}`) : no("pnpm is not installed: `npm install -g pnpm`");
  const installed = existsSync(sstBin);
  installed ? ok("Dependencies installed") : no("Dependencies are missing: run `pnpm install`");

  step("Settings");
  const config = readConfig();
  if (!existsSync(configFile)) {
    no(`No .env.${stage} yet: run \`pnpm selfhost setup\``);
  } else {
    ok(`.env.${stage}: region ${config.OPENSES_AWS_REGION ?? "us-east-1"}, ${config.OPENSES_HOST ? `address ${config.OPENSES_HOST}` : "an AWS address"}, database ${config.OPENSES_DATABASE === "rds" ? "created here" : "your own"}`);
  }
  const region = config.OPENSES_AWS_REGION ?? "us-east-1";

  step("AWS");
  const me = installed ? await awsIdentity(region) : { error: "dependencies are missing" };
  if (me.error) no(`No working AWS credentials (${me.error})`);
  else {
    ok(`Account ${me.account}  ${dim(me.arn)}`);
    const names = secrets();
    names.has("EncryptionKey") ? ok("Secret EncryptionKey is set") : no("Secret EncryptionKey is missing: run `pnpm selfhost setup`");
    const need = config.OPENSES_DATABASE === "rds" ? "DatabasePassword" : "DatabaseUrl";
    names.has(need) ? ok(`Secret ${need} is set`) : no(`Secret ${need} is missing: run \`pnpm selfhost setup\``);
    const ses = await sesStatus(region);
    if (ses.error) warn(`Could not read the SES account in ${region}: ${ses.error}`);
    else if (ses.sandbox) warn(`SES in ${region} is in the sandbox (sends only to verified addresses): ${docs}#ses-sandbox`);
    else ok(`SES in ${region} has production access (${ses.quota} emails a day)`);
  }

  step("The running instance");
  const url = config.OPENSES_URL;
  if (!url) warn("Not deployed from this folder yet (no address recorded).");
  else if (await healthy(url, 0)) ok(`${url} answers`);
  else no(`${url} does not answer. Look at the logs: npx sst logs --stage ${stage}  (or CloudWatch, function “Api”)`);

  say(problems ? `\n${red(`${problems} thing${problems === 1 ? "" : "s"} to fix.`)} docs/troubleshooting.md has the usual causes.\n` : `\n${green("Everything looks right.")}\n`);
  process.exitCode = problems ? 1 : 0;
}

async function remove() {
  const config = readConfig();
  if (!existsSync(configFile)) fail(`There is no stage "${stage}" set up from this folder.`);
  const production = stage === "production";
  say(`\n${bold("Remove OpenSES")}  ${dim(`stage: ${stage}`)}\n`);
  say("  This deletes the API, the address and the scheduled jobs" + (config.OPENSES_DATABASE === "rds" ? `, and the database${production ? " (one final snapshot is kept in RDS)" : ""}.` : ". Your own database is left as it is."));
  say("  It does not touch what OpenSES set up in Amazon SES: identities, DKIM, topics and the inbound");
  say(`  mail buckets stay, so your domains keep working with other tools. See ${docs}#removing-openses\n`);
  const phrase = production ? "delete production" : stage;
  if (!flags.yes || production) {
    const typed = ((await readLine(`  Type “${phrase}” to go on: `)) ?? "").trim();
    rl?.close();
    if (typed !== phrase) return say("\n  Nothing was removed.\n");
  }
  const env = { ...stageEnv(), OPENSES_ALLOW_REMOVE: "true" };
  if (production) {
    // One deploy first: it lifts the protection on the stack and on the database, which a removal alone cannot.
    step("Lifting the protection");
    if ((await sst(["deploy"], env)) !== 0) fail("That deploy stopped; nothing was removed. The reason is above.");
  }
  step("Removing");
  if ((await sst(["remove"], env)) !== 0) fail("The removal stopped. The reason is above; it is safe to run it again.");
  writeConfig({ OPENSES_URL: null });
  if (production) {
    // The encryption key is what reads the sealed values in the final snapshot, so it stays.
    return ok(`Production is gone. Its secrets are still in the secret store (npx sst secret list --stage production): keep the encryption key if you may restore the snapshot.`);
  }
  for (const name of secrets()) capture(sstBin, ["secret", "remove", name, "--stage", stage], stageEnv());
  ok(`Stage ${stage} and its secrets are gone.`);
}

async function dev() {
  step("Local development");
  checkMachine();
  const envFile = path.join(root, ".env");
  if (!existsSync(envFile)) {
    writeFileSync(envFile, readFileSync(path.join(root, ".env.example"), "utf8").replace(/^ENCRYPTION_KEY=.*$/m, `ENCRYPTION_KEY=${randomBytes(32).toString("base64")}`), { mode: 0o600 });
    ok("Created .env with a new encryption key");
  } else ok(".env is there");
  if ((await run("docker", ["compose", "up", "-d", "--wait"])) !== 0) fail("Could not start Postgres. Is Docker running? (`docker compose up -d` is what was tried.)");
  ok("Postgres is running on port 6833");
  const env = { ...process.env };
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2];
  }
  if ((await run("pnpm", ["db:migrate"], { env })) !== 0) fail("The tables could not be created. The error is above.");
  say(`\n  Dashboard: ${cyan("http://localhost:6804")}   API: http://localhost:6805   ${dim("Ctrl+C stops both")}\n`);
  process.exitCode = await run("pnpm", ["dev"], { env });
}

function help() {
  say(`
${bold("OpenSES self-hosting")}

  pnpm selfhost setup     Install in your AWS account: a few questions, then it deploys
  pnpm selfhost deploy    Build and deploy again with the saved answers
  pnpm selfhost update    Get the latest version and deploy it
  pnpm selfhost doctor    Check this machine, the AWS account and the running instance
  pnpm selfhost remove    Take an instance down
  pnpm selfhost dev       Run it on this machine

  --stage <name>          Which copy to work on (default: production)

  Guide: ${docs}
`);
}

const commands = { setup, deploy, update, doctor, remove, dev, help };
if (flags.help || !commands[command]) {
  help();
  if (!flags.help && command !== "help") process.exitCode = 1;
} else {
  await commands[command]();
  rl?.close();
}
